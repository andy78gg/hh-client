/* Ruian 收纳加速 · Shift + 左键划过去整批进箱子（v2：划快了也不漏格）
 *
 * 原版只有「Shift + 单击」才能一次搬一整叠，按住 Shift 拖过一排格子并不会连着搬。
 * 这里在页面层补：按住 Shift 拖动时，沿鼠标走过的轨迹每隔一小段补一次「Shift + 单击」，
 * 游戏对每一格执行原版的整叠快移 —— 效果就是划过的格子逐格整叠移过去。
 *
 * v2 的改动：原来按时间节流，手快的时候两个鼠标事件之间会跨过好几格，中间的格子被跳过。
 * 现在改成沿轨迹插值：先把整段路按固定间距切成补点排队，再按固定节拍逐个放出去，
 * 手再快也只是排队变长，不会漏格。间距刻意取得比一格窄 —— 同一格被点两次是空点，无害；
 * 漏掉一格就是没搬过去。
 *
 * 只在没有指针锁（也就是开着背包 / 箱子这类界面）时生效，游戏内潜行挖方块不受影响。
 * 纯页面层实现，不碰 wasm。
 */
(function () {
  "use strict";

  var GAP = 26; // 拖动中两次补点的最短间隔（毫秒），约 38 次/秒
  var FLUSH_GAP = 15; // 松手后把排队补点放完的间隔，比拖动中更紧凑
  var STEP = 12; // 沿轨迹补点的间距（像素），比一格窄，宁可重复点空格也不漏格
  var MAX_PENDING = 48; // 排队上限，防止一次超大甩动堆出几百次点击
  var MAX_GAP = 160; // 两个鼠标事件相距超过这么远就当作换了一段（不插值，直接跳过去）

  var armed = false;
  var pending = [];
  var timer = null;
  var anchorX = 0;
  var anchorY = 0;
  var canvas = null;

  function getCanvas() {
    if (canvas && canvas.isConnected) return canvas;
    canvas = document.getElementById("incari-canvas") || document.querySelector("canvas");
    return canvas;
  }

  /** 开着背包 / 箱子时指针是自由的；游戏里被锁定，这时不介入 */
  function inGui() {
    return document.pointerLockElement === null;
  }

  function fire(x, y) {
    var c = getCanvas();
    if (!c) return;
    var o = {
      bubbles: true,
      cancelable: true,
      view: window,
      button: 0,
      buttons: 1,
      detail: 1,
      clientX: x,
      clientY: y,
      shiftKey: true,
    };
    try {
      var d = new MouseEvent("mousedown", o);
      d.isAutoClick = true;
      c.dispatchEvent(d);
      var u = new MouseEvent("mouseup", o);
      u.isAutoClick = true;
      c.dispatchEvent(u);
    } catch (e) {}
  }

  function stop() {
    armed = false;
    pending.length = 0;
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  }

  function drain() {
    timer = null;
    if (pending.length === 0) return;
    var point = pending.shift();
    fire(point.x, point.y);
    if (pending.length > 0) {
      timer = setTimeout(drain, armed ? GAP : FLUSH_GAP);
    }
  }

  function kick(immediate) {
    if (timer !== null || pending.length === 0) return;
    timer = setTimeout(drain, immediate ? 0 : GAP);
  }

  /** 把 anchor → (x, y) 这一段按 STEP 切点排队 */
  function enqueue(x, y) {
    var dx = x - anchorX;
    var dy = y - anchorY;
    var distance = Math.sqrt(dx * dx + dy * dy);
    if (distance < STEP) return;
    if (distance > MAX_GAP) {
      // 一下子跳出老远（切标签、缩放手感突变），不插值，从新位置重新算
      anchorX = x;
      anchorY = y;
      return;
    }
    var steps = Math.floor(distance / STEP);
    for (var i = 1; i <= steps; i++) {
      if (pending.length >= MAX_PENDING) break;
      var t = (i * STEP) / distance;
      pending.push({ x: anchorX + dx * t, y: anchorY + dy * t });
    }
    // 下一次从已排到的位置继续算，避免匀速拖动时反复重排同一段
    var t2 = (steps * STEP) / distance;
    anchorX = anchorX + dx * t2;
    anchorY = anchorY + dy * t2;
    kick(false);
  }

  function onMouseDown(e) {
    if (e.isAutoClick) return;
    if (e.button !== 0 || !e.shiftKey || !inGui()) {
      stop();
      return;
    }
    armed = true;
    pending.length = 0;
    anchorX = e.clientX;
    anchorY = e.clientY;
  }

  function onMouseMove(e) {
    if (e.isAutoClick) return;
    if (!armed) return;
    if (!(e.buttons & 1) || !e.shiftKey || !inGui()) {
      stop();
      return;
    }
    enqueue(e.clientX, e.clientY);
  }

  function onUp(e) {
    if (e.isAutoClick) return;
    if (!armed) return;
    // 松手后把已经排队的补点放完（这些格是玩家确实划过的地方），再停
    armed = false;
    if (pending.length > 0) kick(true);
    else stop();
  }

  function init() {
    document.addEventListener("mousedown", onMouseDown, true);
    document.addEventListener("mousemove", onMouseMove, true);
    document.addEventListener("mouseup", onUp, true);
    document.addEventListener("pointerlockchange", function () {
      stop();
    });
    window.addEventListener("blur", function () {
      stop();
    });
    console.log("[RuianSD] shift-drag bulk move ready v2 (GUI only, " + GAP + "ms, " + STEP + "px steps)");
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
