/* Ruian 连点器 · 方块识别（看画面里的「方块描边」）
 *
 * 游戏内核对准星目标只在 wasm 里，页面层读不到；但游戏会把瞄着的方块画一圈描边
 * （Ruian 的 Block Outline 模块可以自定义颜色和粗细）。这里就盯着那圈描边：
 *   有描边 = 准星对着一个够得着的方块
 *   描边离屏幕中心太远 = 不是准星指的那个，不算
 *   描边在屏幕上占的高度 → 估距离（1 格方块在距离 d 处约占 1/(d·FOV) 的屏高）
 *   描边位置和大小连续几帧几乎不变 = 目标没在动（你没转身、没走、方块没动）
 * 只有同时满足「有描边 + 在准星附近 + 够近 + 稳定」，才允许连点器出点击。
 *
 * 需要游戏里把「方块描边」打开（颜色用默认的淡蓝就行，换成绿色也认得）；
 * 没开描边时识别自动闲置、连点器照旧。
 */
(function () {
  "use strict";

  // 认得的描边颜色：绿色（自己设的）和「方块描边」模块的默认淡蓝。改颜色时在这里加一行。
  var COLORS = [
    [0, 255, 0], // #00FF00
    [169, 220, 255], // #A9DCFF（方块描边默认色）
  ];
  var TOLERANCE = 40; // 每个通道允许的偏差（0-255）
  var MAX_DISTANCE = 4.5; // 距离上限（格），超过就不点
  var STABLE_FRAMES = 2; // 连续几帧不动才认
  var SAMPLE_MS = 55; // 取样间隔（毫秒），约 18 次/秒
  var FOV = 70; // 竖直视野（度），游戏默认 70
  var MIN_PIXELS = 5; // 至少这么多像素命中才算看见描边
  var TAN_HALF_FOV = Math.tan((FOV / 2) * Math.PI / 180); // 1 格方块在距离 d 处约占屏高 1/(2·tan(FOV/2)·d)

  var game = null;
  var buffer = null;
  var ctx = null;
  var prev = null;
  var stable = 0;
  var everSeen = false; // 本局里见过描边颜色的像素没有；没见过就等于识别没启用
  var state = { found: false, locked: false, distance: 0, stable: 0, pixels: 0, text: "未找到描边（识别未启用）" };

  function reset() {
    prev = null;
    stable = 0;
    state.found = false;
    state.locked = false;
    state.text = "未锁定";
  }

  function prepare() {
    if (!game || !game.isConnected) {
      game = document.getElementById("incari-canvas");
      ctx = null;
    }
    if (!game || !game.width || !game.height) return false;
    var height = Math.round(240 * game.height / game.width);
    if (!buffer) {
      buffer = document.createElement("canvas");
      buffer.width = 240;
      buffer.height = height;
      ctx = buffer.getContext("2d", { willReadFrequently: true });
    }
    return ctx !== null;
  }

  /** 一帧：找描边像素 → 估距离 → 判稳定 */
  function sample() {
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
    /** 颜色和任一种描边色在容差内 */
    function hit(i) {
      for (var k = 0; k < COLORS.length; k++) {
        var c = COLORS[k];
        if (
          Math.abs(data[i] - c[0]) <= TOLERANCE &&
          Math.abs(data[i + 1] - c[1]) <= TOLERANCE &&
          Math.abs(data[i + 2] - c[2]) <= TOLERANCE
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
    if (count >= MIN_PIXELS) everSeen = true;

    if (count < MIN_PIXELS) {
      prev = null;
      stable = 0;
      state.found = false;
      state.locked = false;
      state.text = everSeen ? "未锁定" : "未找到描边（识别未启用）";
      return;
    }

    var cx = (minX + maxX) / 2;
    var cy = (minY + maxY) / 2;
    var boxW = maxX - minX + 1;
    var boxH = maxY - minY + 1;
    var faceHeight = boxH / h;
    var distance = faceHeight > 0.02 ? 1 / (2 * TAN_HALF_FOV * faceHeight) : 99;

    // 只描边、不填色：准星那一点应该是方块本身，不该是描边色（挡住天空/水面那种大片同色）
    var centerIndex = ((Math.floor(h / 2) * w) + Math.floor(w / 2)) * 4;
    var centerIsOutline = hit(centerIndex);
    // 描边是四条细线：框内命中像素占比很低；铺满整屏的一整块同色不算
    var density = count / (boxW * boxH);
    var thin = Math.min(boxW, boxH) < 8 || density <= 0.45;
    var notFullScreen = boxW <= w * 0.85 && boxH <= h * 0.85;
    // 框要框着准星（屏幕中心）附近
    var nearCenter = Math.abs(cx - w / 2) <= w * 0.3 && Math.abs(cy - h / 2) <= h * 0.3;
    var shaped = !centerIsOutline && thin && notFullScreen;

    state.found = nearCenter && shaped;
    state.distance = distance;

    if (!state.found) {
      prev = null;
      stable = 0;
      state.locked = false;
      state.text = "未锁定";
      return;
    }

    var still =
      prev !== null &&
      Math.abs(cx - prev.cx) <= w * 0.02 &&
      Math.abs(cy - prev.cy) <= h * 0.02 &&
      Math.abs(faceHeight - prev.height) <= 0.04;
    stable = still ? stable + 1 : 0;
    prev = { cx: cx, cy: cy, height: faceHeight };
    state.stable = stable;

    var locked = stable >= STABLE_FRAMES && distance <= MAX_DISTANCE;
    state.locked = locked;
    state.text = locked
      ? "锁定 · 约 " + distance.toFixed(1) + " 格"
      : distance <= MAX_DISTANCE
        ? "动太快 · 稳住再点"
        : "太远 · " + distance.toFixed(1) + " 格";
  }

  /** 连点器每一下点击前问一次：现在能不能点 */
  function locked() {
    return state.locked;
  }

  /** 没配置描边（本局一次都没见到那个颜色）时放行，连点器照旧全点 */
  function gate() {
    return everSeen ? state.locked : true;
  }

  function init() {
    reset();
    setInterval(sample, SAMPLE_MS);
    window.RuianAim = {
      locked: locked,
      gate: gate,
      state: state,
      config: { colors: COLORS, maxDistance: MAX_DISTANCE, stableFrames: STABLE_FRAMES },
    };
    console.log("[RuianAim] looking for the block outline in " + COLORS.map(function (c) { return c.join(","); }).join(" | ") + ", reach " + MAX_DISTANCE + " blocks");
  }

  // 立即可用：画布还没出现时 prepare() 会一直空转，等游戏画布挂上再开始认
  init();
})();
