/* Ruian 收纳加速 · Shift + 左键划过去整批进箱子（v3：秒到，不再一格一格排队）
 *
 * 原版只有「Shift + 单击」才能一次搬一整叠，按住 Shift 拖过一排格子并不会连着搬。
 * 这里在页面层补：按住 Shift 拖动时，沿鼠标走过的轨迹每隔一小段补一次「Shift + 单击」，
 * 游戏对每一格执行原版的整叠快移 —— 效果就是划过的格子逐格整叠移过去。
 *
 * v2 是沿轨迹插值 + 固定节拍放点：手快不漏格了，但一格 26ms 的节拍让东西一格一格慢慢消失，
 * 看着就是延迟。v3 换成令牌桶：短距离直接连发（一次最多 8 下、一秒最多 150 下），手一划东西
 * 立刻过去；只有一次甩过很多格时才排队，排队也只在超出额度时短暂等。松手时把剩下的立刻放完。
 *
 * 只在没有指针锁（也就是开着背包 / 箱子这类界面）时生效，游戏内潜行挖方块不受影响。
 * 纯页面层实现，不碰 wasm。
 */
(function () {
  "use strict";

  var RATE = 150; // 拖动中每秒最多补几次（嫌被服务器踢就调小）
  var BURST = 8; // 一次可以连着放几下：手一划立刻见效，不用等节拍
  var STEP = 12; // 沿轨迹补点的间距（像素），比一格窄，宁可重复点空格也不漏格
  var MAX_PENDING = 60; // 排队上限，防止一次超大甩动堆出几百次点击
  var MAX_GAP = 160; // 两个鼠标事件相距超过这么远就当作换了一段（不插值，直接跳过去）

  var armed = false;
  var pending = [];
  var timer = null;
  var tokens = BURST;
  var lastRefill = 0;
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

  function refill() {
    var now = performance.now();
    if (lastRefill === 0) lastRefill = now;
    tokens = Math.min(BURST, tokens + ((now - lastRefill) / 1000) * RATE);
    lastRefill = now;
  }

  function stop() {
    armed = false;
    pending.length = 0;
    tokens = BURST;
    lastRefill = 0;
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  }

  /** 把队里的补点按额度放出去：够额度就连发，超了等下一轮 */
  function drain() {
    timer = null;
    refill();
    var fired = 0;
    while (pending.length > 0 && tokens >= 1 && fired < BURST) {
      var point = pending.shift();
      fire(point.x, point.y);
      tokens -= 1;
      fired += 1;
    }
    if (pending.length > 0) timer = setTimeout(drain, 6);
  }

  function kick() {
    if (timer === null && pending.length > 0) timer = setTimeout(drain, 0);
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
    kick();
  }

  function onMouseDown(e) {
    if (e.isAutoClick) return;
    if (e.button !== 0 || !e.shiftKey || !inGui()) {
      stop();
      return;
    }
    armed = true;
    pending.length = 0;
    tokens = BURST;
    lastRefill = performance.now();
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
    // 松手后把已经排队的补点放完（这些格是玩家确实划过的地方），额度也补满，一下就放完
    armed = false;
    tokens = BURST;
    refill();
    if (pending.length > 0) kick();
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
    console.log("[RuianSD] shift-drag bulk move v3 (GUI only, " + RATE + "/s, burst " + BURST + ", " + STEP + "px steps)");
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
