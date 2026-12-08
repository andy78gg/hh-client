/* Ruian 连点器 · 方块识别 v3（只看「太远不点」，其余一律放行）
 *
 * v2 的毛病：只要本局曾经出现过一次描边颜色的像素，之后就必须「锁定」才肯点；
 * 而锁定要求连续两帧画面完全不动 —— 正常挖矿时鼠标总有点微小移动，于是永远不满足，
 * 连点器看着就是「用不了」。v3 反过来做：默认放行，只有明确判断出「准星前面的方块太远」时才拦。
 *
 * 判断顺序：
 *   画面里找到一片够像描边的像素（在准星附近、不是铺满屏、不是准星那一点本身）
 *   → 用它在屏幕上的高度估距离（1 格方块在距离 d 处约占屏高 1/(2·tan(FOV/2)·d)）
 *   → 超过 MAX_DISTANCE 才拦，其余情况（没描边、没看清、画面乱）全部放行
 *
 * 游戏里要把「方块描边」打开（默认淡蓝，绿色也认）。按 O 可以临时关掉识别。
 */
(function () {
  "use strict";

  // 认得的描边颜色与各自的容差：绿色好认给宽，淡蓝跟天空/水靠得近给紧
  var COLORS = [
    { rgb: [0, 255, 0], tol: 40 }, // #00FF00
    { rgb: [169, 220, 255], tol: 22 }, // #A9DCFF（方块描边默认色）
  ];
  var MAX_DISTANCE = 4.5; // 距离上限（格），超过就不点
  var SAMPLE_MS = 55; // 取样间隔（毫秒）
  var FOV = 70; // 竖直视野（度）
  var MIN_PIXELS = 5; // 至少这么多像素命中才算看见描边
  var TAN_HALF_FOV = Math.tan((FOV / 2) * Math.PI / 180);

  var game = null;
  var buffer = null;
  var ctx = null;
  var gateOn = true;
  var state = { found: false, far: false, distance: 0, pixels: 0, text: "无描边 · 照常点" };

  function reset() {
    state.found = false;
    state.far = false;
    state.distance = 0;
    state.pixels = 0;
    state.text = gateOn ? "无描边 · 照常点" : "识别 关 · 照常点";
  }

  function prepare() {
    if (!game || !game.isConnected) {
      game = document.getElementById("incari-canvas");
      ctx = null;
    }
    if (!game || !game.width || !game.height) return false;
    if (!buffer) {
      buffer = document.createElement("canvas");
      buffer.width = 240;
      buffer.height = Math.round((240 * game.height) / game.width);
      ctx = buffer.getContext("2d", { willReadFrequently: true });
    }
    return ctx !== null;
  }

  /** 一帧：找描边像素 → 估距离 → 只在「太远」时拦 */
  function sample() {
    if (!gateOn) {
      reset();
      return;
    }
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
    var thin = Math.min(boxW, boxH) <= 16 || density <= 0.45;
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
    setInterval(sample, SAMPLE_MS);
    document.addEventListener("keydown", onKey, true);
    window.RuianAim = {
      locked: locked,
      gate: gate,
      toggle: toggle,
      state: state,
      config: { colors: COLORS, maxDistance: MAX_DISTANCE },
    };
    console.log("[RuianAim] v3 fail-open: only blocks when the outline reads as farther than " + MAX_DISTANCE + " blocks (press O to disable)");
  }

  init();
})();
