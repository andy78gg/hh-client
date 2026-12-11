/* Ruian · 指针锁看门狗（为什么鼠标会突然「不锁」了）
 *
 * 症状：挖方块或打人的时候，准星突然变回鼠标指针，游戏像被按了 Esc 一样暂停。
 * 这个客户端在丢锁时会自己补一个 Esc（DomEventQueue.lockLostByPlayer），所以只要浏览器
 * 把指针锁收走一次，游戏就会暂停 —— 看上去就是「玩着玩着锁没了」。
 *
 * 浏览器收走锁只有几种可能：按了 Esc、页面失焦（别的窗口/悬浮窗/录屏抢了焦点）、
 * 标签页隐藏、页面自己 exitPointerLock。这个脚本把每一次丢锁都分类，控制台打一条
 * [RuianLock]；如果是「按着鼠标、又没按 Esc」那种，画面上会弹一行小提示。
 *
 * 另外对「说不清原因」的那一种做了补救：没有 Esc、没有失焦、也没人调 exitPointerLock，
 * 那就是浏览器自己收的。这种情况下 2.5 秒内你下一次真实点击/按键会顺手把锁要回来，
 * 不用等游戏那边重新请求。
 */
(function () {
  "use strict";

  var GRACE = 800; // 按 Esc / 失焦之后多久内的丢锁算「有原因」
  var RETRY = 2500; // 无缘无故丢锁后，多久内允许顺手把锁拿回来

  var lastEscape = 0;
  var lastBlur = 0;
  var lastHidden = 0;
  var lastError = "";
  var lastErrorAt = 0;
  var unexplainedAt = 0;
  var drops = 0;
  var buttonDown = false;
  var toast = null;

  function now() {
    return Date.now();
  }

  function canvas() {
    return document.getElementById("incari-canvas") || document.querySelector("canvas");
  }

  function say(text, bad) {
    if (!toast) {
      toast = document.createElement("div");
      toast.style.cssText =
        "position:fixed;left:50%;top:14px;transform:translateX(-50%);z-index:2147483646;" +
        "padding:6px 12px;border-radius:8px;pointer-events:none;display:none;" +
        "font:12.5px/1.5 system-ui,-apple-system,'Segoe UI',sans-serif;background:rgba(12,19,27,.86);" +
        "border:1px solid rgba(169,220,255,.4);color:#dde6ee;max-width:82vw;text-align:center;";
    }
    if (toast.parentNode !== document.body) document.body.appendChild(toast);
    toast.textContent = text;
    toast.style.borderColor = bad ? "rgba(255,155,142,.55)" : "rgba(169,220,255,.4)";
    toast.style.display = "block";
    clearTimeout(toast._hide);
    toast._hide = setTimeout(function () {
      toast.style.display = "none";
    }, 6000);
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
      // 有正当原因（Esc、失焦、切标签页），游戏自己也会 pause，不用提示
      console.log("[RuianLock] lost the lock: " + why);
      return;
    }
    if (!buttonDown) {
      // 没按键还丢锁：多半是游戏自己开了界面（背包、暂停）主动放开的，正常
      console.log("[RuianLock] released while idle (the game opened a screen) · drop #" + drops);
      return;
    }
    // 按着键还丢锁：这就是「挖着挖着锁没了」那种，提示并把锁记下来
    unexplainedAt = now();
    say("鼠标锁被浏览器收走了（按着鼠标、又没按 Esc）· 第 " + drops + " 次 · 点一下能拿回来", true);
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
    ["mousedown", "keydown"].forEach(function (type) {
      document.addEventListener(type, relock, true);
    });
    console.log("[RuianLock] watching pointer lock");
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
