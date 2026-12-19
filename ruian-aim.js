/* Ruian 连点器 · 方块识别 v4（只在连点器真的要用的时候才取样）
 *
 * v3 的毛病：为了给连点器判断「太远不点」，这个脚本每 55 毫秒就把游戏的 WebGL 画面
 * 整张搬到一张 240 宽的 2D canvas 上，再 getImageData 读回 3.2 万像素、再用 JS 逐像素扫一遍。
 * 那个 drawImage 会让浏览器对 GPU 画面做一次回读，getImageData 又要等它落地，JS 还要扫一遍：
 * 在学校那种机器上一次几毫秒到十几毫秒，一秒 18 次，正好卡在游戏出帧的那条线程上 ——
 * 表现就是「鼠标动一下都发涩」，而这时候连点器其实根本没开。这就是「client 检测方块有延迟」。
 *
 * v4 改三件事：
 *   1. 连点器没开（或没锁定指针、标签页不在前台）时一次像素都不读，只留 500ms 的心跳；
 *      连点器开着的时候按 60ms 取样，读完立刻把状态给连点器用。
 *   2. 取样缓冲从 240 宽降到 128 宽：要读的像素少 3.5 倍，扫描也快 3.5 倍，
 *      4.5 格外的方块描边在这个分辨率下仍有十几像素高，够判断。
 *   3. 画面尺寸变了就重建缓冲（v3 只在第一次建，改过窗口后比例会错）。
 *
 * 判断逻辑本身没动：默认放行，只有明确判断出「准星前面的方块太远」时才拦。
 */
(function () {
  "use strict";

  // 认得的描边颜色与各自的容差：绿色好认给宽，淡蓝跟天空/水靠得近给紧
  var COLORS = [
    { rgb: [0, 255, 0], tol: 40 }, // #00FF00
    { rgb: [169, 220, 255], tol: 22 }, // #A9DCFF（方块描边默认色）
  ];
  var MAX_DISTANCE = 4.5; // 距离上限（格），超过就不点
  var SAMPLE_MS = 60; // 连点器开着时的取样间隔（毫秒）
  var IDLE_MS = 500; // 没人要用时的心跳间隔：只看一眼该不该开始取样
  var WIDTH = 128; // 取样缓冲宽度（像素），越小越便宜
  var FOV = 70; // 竖直视野（度）
  var MIN_PIXELS = 3; // 至少这么多像素命中才算看见描边（128 宽下）
  var TAN_HALF_FOV = Math.tan((FOV / 2) * Math.PI / 180);

  var game = null;
  var buffer = null;
  var ctx = null;
  var gateOn = true;
  var timer = null;
  var state = { found: false, far: false, distance: 0, pixels: 0, text: "无描边 · 照常点" };

  function reset() {
    state.found = false;
    state.far = false;
    state.distance = 0;
    state.pixels = 0;
    state.text = gateOn ? "无描边 · 照常点" : "识别 关 · 照常点";
  }

  /** 连点器开着没有：新版本挂 window.RuianAC，老版本没有就当它开着（保持 v3 行为） */
  function clickerOn() {
    var ac = window.RuianAC;
    if (ac && typeof ac.on === "function") return !!ac.on();
    return ac === undefined;
  }

  /** 现在值不值得读画面：连点器要用、指针锁着、标签页在前台 */
  function active() {
    if (!gateOn) return false;
    if (document.hidden || !document.hasFocus()) return false;
    var c = document.getElementById("incari-canvas");
    if (!c || document.pointerLockElement !== c) return false;
    return clickerOn();
  }

  function prepare() {
    if (!game || !game.isConnected) {
      game = document.getElementById("incari-canvas");
      ctx = null;
      buffer = null;
    }
    if (!game || !game.width || !game.height) return false;
    var h = Math.max(1, Math.round((WIDTH * game.height) / game.width));
    if (!buffer) {
      buffer = document.createElement("canvas");
      buffer.width = WIDTH;
      buffer.height = h;
      ctx = buffer.getContext("2d", { willReadFrequently: true });
    } else if (buffer.height !== h) {
      buffer.height = h; // 改了窗口 / 全屏：高度跟着画面比例走
    }
    return ctx !== null;
  }

  /** 一帧：找描边像素 → 估距离 → 只在「太远」时拦 */
  function read() {
    if (!prepare()) {
      reset();
      return;
    }
    try {
      ctx.drawImage(game, 0, 0, buffer.width, buffer.height);
    } catch (e) {
      reset();
      return;
    }
    var data;
    try {
      data = ctx.getImageData(0, 0, buffer.width, buffer.height).data;
    } catch (e) {
      reset();
      return;
    }
    var w = buffer.width;
    var h = buffer.height;
    var minX = w;
    var minY = h;
    var maxX = -1;
    var maxY = -1;
    var count = 0;

    function hit(i) {
      for (var k = 0; k < COLORS.length; k++) {
        var c = COLORS[k].rgb;
        var t = COLORS[k].tol;
        if (
          Math.abs(data[i] - c[0]) <= t &&
          Math.abs(data[i + 1] - c[1]) <= t &&
          Math.abs(data[i + 2] - c[2]) <= t
        ) {
          return true;
        }
      }
      return false;
    }

    for (var y = 0; y < h; y++) {
      var row = y * w * 4;
      for (var x = 0; x < w; x++) {
        var i = row + x * 4;
        if (hit(i)) {
          count++;
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
    }
    state.pixels = count;

    if (count < MIN_PIXELS) {
      state.found = false;
      state.far = false;
      state.distance = 0;
      state.text = "无描边 · 照常点";
      return;
    }

    var cx = (minX + maxX) / 2;
    var cy = (minY + maxY) / 2;
    var boxW = maxX - minX + 1;
    var boxH = maxY - minY + 1;
    var faceHeight = boxH / h;
    var distance = faceHeight > 0.02 ? 1 / (2 * TAN_HALF_FOV * faceHeight) : 99;

    // 只描边不填色：准星那一点该是方块本身，不该是描边色（挡掉整片天空/水）
    var centerIndex = (Math.floor(h / 2) * w + Math.floor(w / 2)) * 4;
    var centerIsOutline = hit(centerIndex);
    // 描边是四条细线：框内命中像素占比低；铺满屏的一大块同色不算。
    // 远处的方块框很小，描边相对框就显得厚，所以小框直接认，只在框够大时才看占比。
    var density = count / (boxW * boxH);
    var thin = Math.min(boxW, boxH) <= 9 || density <= 0.45;
    var notFullScreen = boxW <= w * 0.85 && boxH <= h * 0.85;
    // 框要框着准星（屏幕中心）附近
    var nearCenter = Math.abs(cx - w / 2) <= w * 0.3 && Math.abs(cy - h / 2) <= h * 0.3;

    state.distance = distance;
    state.found = nearCenter && thin && notFullScreen && !centerIsOutline;

    if (state.found && distance > MAX_DISTANCE) {
      state.far = true;
      state.text = "太远 " + distance.toFixed(1) + " 格 · 不点";
      return;
    }
    state.far = false;
    state.text = state.found ? "可点 · 约 " + distance.toFixed(1) + " 格" : "无描边 · 照常点";
  }

  /** 一次取样：不需要就一个像素都不读，直接放行 */
  function sample() {
    if (!active()) {
      reset();
      return IDLE_MS;
    }
    read();
    return SAMPLE_MS;
  }

  function schedule(ms) {
    timer = setTimeout(function () {
      timer = null;
      schedule(sample());
    }, ms);
  }

  function locked() {
    return state.found && !state.far;
  }

  /** 连点器每一下点击前问一次：只有明确「太远」才返回 false */
  function gate() {
    return !(gateOn && state.far);
  }

  /** O 键开/关识别，关了就跟没有识别一样全点 */
  function toggle() {
    gateOn = !gateOn;
    reset();
    console.log("[RuianAim] recognition " + (gateOn ? "on" : "off"));
    return gateOn;
  }

  function onKey(e) {
    if (e.repeat) return;
    if (e.code === "KeyO" || e.keyCode === 79 || e.key === "o" || e.key === "O") {
      // 只在没有输入框聚焦时响应，避免打字时误触
      var el = document.activeElement;
      var tag = el && el.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || (el && el.isContentEditable)) return;
      toggle();
    }
  }

  function init() {
    reset();
    schedule(IDLE_MS);
    document.addEventListener("keydown", onKey, true);
    window.RuianAim = {
      locked: locked,
      gate: gate,
      toggle: toggle,
      state: state,
      active: active,
      config: { colors: COLORS, maxDistance: MAX_DISTANCE, width: WIDTH, sampleMs: SAMPLE_MS },
    };
    console.log(
      "[RuianAim] v4 reads the frame only while the clicker is on and the mouse is locked; " +
        "blocks only when the outline reads farther than " + MAX_DISTANCE + " blocks (O disables)",
    );
  }

  init();
})();
