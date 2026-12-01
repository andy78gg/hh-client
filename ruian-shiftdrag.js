/* Ruian 收纳加速 · Shift + 左键划过去整批进箱子
 *
 * 原版只有「Shift + 单击」才能一次搬一整叠，按住 Shift 拖过一排格子并不会连着搬。
 * 这里在页面层补：按住 Shift 拖动时，每划过一小段就在光标处补一次「Shift + 单击」，
 * 游戏对每一格执行原版的整叠快移 —— 效果就是划过的格子逐格整叠移过去。
 *
 * 只在没有指针锁（也就是开着背包 / 箱子这类界面）时生效，游戏内潜行挖方块不受影响。
 * 纯页面层实现，不碰 wasm。
 */
(function () {
  "use strict";

  var MIN_GAP = 40; // 两次补点最短间隔（毫秒），太快容易被服务器判频
  var MIN_MOVE = 7; // 位移超过这么多像素才算划到下一格
  var armed = false;
  var lastTime = 0;
  var lastX = 0;
  var lastY = 0;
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

  function onMouseDown(e) {
    if (e.isAutoClick) return;
    if (e.button !== 0 || !e.shiftKey || !inGui()) {
      armed = false;
      return;
    }
    armed = true;
    lastTime = performance.now();
    lastX = e.clientX;
    lastY = e.clientY;
  }

  function onMouseMove(e) {
    if (e.isAutoClick || !armed) return;
    if (!(e.buttons & 1) || !e.shiftKey || !inGui()) {
      armed = false;
      return;
    }
    var now = performance.now();
    if (now - lastTime < MIN_GAP) return;
    var dx = e.clientX - lastX;
    var dy = e.clientY - lastY;
    if (dx * dx + dy * dy < MIN_MOVE * MIN_MOVE) return;
    lastTime = now;
    lastX = e.clientX;
    lastY = e.clientY;
    fire(lastX, lastY);
  }

  function onUp(e) {
    if (e.isAutoClick) return;
    armed = false;
  }

  function init() {
    document.addEventListener("mousedown", onMouseDown, true);
    document.addEventListener("mousemove", onMouseMove, true);
    document.addEventListener("mouseup", onUp, true);
    document.addEventListener("pointerlockchange", function () {
      armed = false;
    });
    window.addEventListener("blur", function () {
      armed = false;
    });
    console.log("[RuianSD] shift-drag bulk move ready (GUI only, " + MIN_GAP + "ms gap)");
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
