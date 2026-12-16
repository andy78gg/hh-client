/* Ruian · 指针锁看门狗（为什么鼠标会突然「不锁」了）
 *
 * 症状：挖方块或打人的时候，准星突然变回鼠标指针，游戏像被按了 Esc 一样暂停。
 * 这个客户端在丢锁时会自己补一个 Esc（DomEventQueue.lockLostByPlayer），所以只要浏览器
 * 把指针锁收走一次，游戏就会暂停 —— 看上去就是「玩着玩着锁没了」。
 *
 * 浏览器收走锁只有几种可能：按了 Esc、页面失焦（别的窗口/悬浮窗/录屏抢了焦点）、
 * 标签页隐藏、页面自己 exitPointerLock。这个脚本把每一次丢锁都分类，只往控制台打一条
 * [RuianLock]，不弹任何画面提示。
 *
 * 顺带做一件事：过滤掉单次位移大到不合理的 mousemove（学校机器、触控板、系统指针加速常见），
 * 否则游戏会把那一下当成一次猛地转身。
 *
 * 另外对「说不清原因」的那一种做了补救：没有 Esc、没有失焦、也没人调 exitPointerLock，
 * 那就是浏览器自己收的。这种情况下 2.5 秒内你下一次真实点击/按键会顺手把锁要回来，
 * 不用等游戏那边重新请求。
 */
(function () {
  "use strict";

  var GRACE = 800; // 按 Esc / 失焦之后多久内的丢锁算「有原因」
  var SPIKE = 700; // 单个 mousemove 里超过这么多像素的位移当作异常尖峰（正常一次最多一两百）
  var RETRY = 2500; // 无缘无故丢锁后，多久内允许顺手把锁拿回来

  var lastEscape = 0;
  var lastBlur = 0;
  var lastHidden = 0;
  var lastError = "";
  var lastErrorAt = 0;
  var unexplainedAt = 0;
  var drops = 0;
  var buttonDown = false;

  function now() {
    return Date.now();
  }

  function canvas() {
    return document.getElementById("incari-canvas") || document.querySelector("canvas");
  }

  function reason() {
    var t = now();
    if (t - lastEscape < GRACE) return "按了 Esc（浏览器把锁收走，游戏因此暂停）";
    if (t - lastHidden < GRACE) return "标签页被切走（隐藏）";
    if (t - lastBlur < GRACE) return "页面失焦：别的窗口/悬浮窗/录屏抢了焦点";
    if (t - lastErrorAt < GRACE && lastError) return "浏览器拒绝了指针锁：" + lastError;
    return "";
  }

  function onLockChange() {
    var c = canvas();
    var locked = c !== null && document.pointerLockElement === c;
    if (locked) {
      drops = 0;
      return;
    }
    drops += 1;
    var why = reason();
    if (why !== "") {
      // 有正当原因（Esc、失焦、切标签页），游戏自己也会 pause，不用补锁
      console.log("[RuianLock] lost the lock: " + why);
      return;
    }
    if (!buttonDown) {
      // 没按键还丢锁：多半是游戏自己开了界面（背包、暂停）主动放开的，正常
      console.log("[RuianLock] released while idle (the game opened a screen) · drop #" + drops);
      return;
    }
    // 按着键还丢锁：记下来，下一次真实操作顺手把锁要回来（不弹提示）
    unexplainedAt = now();
    console.log("[RuianLock] lost the lock while a button was held · drop #" + drops +
      " · focus=" + document.hasFocus() + " hidden=" + document.hidden);
  }

  /* 说不清原因的那次：下一次真实操作顺手把锁要回来 */
  function relock(e) {
    if (!e.isTrusted) return;
    if (unexplainedAt === 0 || now() - unexplainedAt > RETRY) return;
    var c = canvas();
    if (c === null || document.pointerLockElement === c) return;
    if (document.hidden || !document.hasFocus()) return;
    unexplainedAt = 0;
    try {
      var p = c.requestPointerLock({ unadjustedMovement: true });
      if (p && p.catch) {
        p.catch(function (err) {
          if (err && err.name === "NotSupportedError") {
            var q = c.requestPointerLock();
            if (q && q.catch) q.catch(function () {});
          }
        });
      }
    } catch (err) {}
  }

  /* 鼠标尖峰过滤：有的机器（触控板误触、系统指针加速、指针被重新居中）会在一次事件里
   * 甩出几千像素的 displacement，游戏直接当成一次转身，看起来就是「没动视角自己飞了」。
   * 这里只拦明显不合理的单次位移，正常快速甩枪（一次几十到两三百）照常放过去。 */
  var spikes = 0;
  var lastSpike = 0;

  function onMove(e) {
    if (!document.pointerLockElement) return;
    var dx = Math.abs(e.movementX || 0);
    var dy = Math.abs(e.movementY || 0);
    if (dx <= SPIKE && dy <= SPIKE) return;
    spikes += 1;
    var t = now();
    if (t - lastSpike > 1000) {
      console.log("[RuianLock] dropped a spike: movementX=" + e.movementX + " movementY=" + e.movementY +
        " (total " + spikes + ")");
    }
    lastSpike = t;
    e.stopImmediatePropagation();
  }

  /* 记录每一种「有原因」的丢锁之前发生了什么 */
  function onKey(e) {
    if (e.key === "Escape" || e.keyCode === 27) lastEscape = now();
  }

  function init() {
    document.addEventListener("keydown", onKey, true);
    window.addEventListener("blur", function () {
      lastBlur = now();
    });
    document.addEventListener("visibilitychange", function () {
      if (document.hidden) lastHidden = now();
    });
    document.addEventListener("pointerlockchange", onLockChange);
    document.addEventListener("pointerlockerror", function () {
      lastError = "浏览器拒绝（pointerlockerror）";
      lastErrorAt = now();
    });
    document.addEventListener("mousedown", function (e) {
      if (e.isTrusted) buttonDown = true;
    }, true);
    document.addEventListener("mouseup", function () {
      buttonDown = false;
    }, true);
    window.addEventListener("mousemove", onMove, true);
    ["mousedown", "keydown"].forEach(function (type) {
      document.addEventListener(type, relock, true);
    });
    console.log("[RuianLock] watching pointer lock");
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
