/* Ruian 连点器 · 固定参数版
 * 思路照 r-client/wasm/autoclicker.js（已实测可用的那套）：
 *   - C 键开关，不弹面板、不调参
 *   - 按住左键 / 右键自动连点：43 CPS，每次间隔 ±30% 随机抖动
 *   - 用 mousemove.buttons 交叉校正按键状态，mouseup 丢了也不会误停
 *   - 指针锁定丢失 / 失焦 / 页面隐藏自动停，重新锁定后再按即恢复
 *   - 自己派发的点击带 isAutoClick 标记，不会被当成真人按键
 *   - 有 ruian-aim.js 时（识别方块）只在它说「可点」时才出点击：瞄天空、瞄太远的方块、
 *     转身或走动中都不点；没开描边的场景它照常点（fail-open）
 *   - 右上角只有一个「连点器」小角标，速率和识别的细节不往画面上摆
 */
(function () {
  "use strict";

  var CPS = 43;
  var JITTER = 0.3;
  var enabled = false;
  var held = { 0: false, 2: false };
  var timer = null;
  var canvas = null;
  var mx = 0;
  var my = 0;

  function getCanvas() {
    if (canvas && canvas.isConnected) return canvas;
    canvas = document.getElementById("incari-canvas") || document.querySelector("canvas");
    return canvas;
  }

  function clamp(v, a, b) {
    return Math.max(a, Math.min(b, v));
  }

  function fireClick(btn) {
    var c = getCanvas();
    if (!c) return;
    var o = {
      bubbles: true,
      cancelable: true,
      view: window,
      button: btn,
      buttons: btn === 0 ? 1 : 2,
      detail: 1,
      clientX: mx,
      clientY: my,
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

  /* 43 CPS + 每次 ±30% 抖动 */
  function nextInterval() {
    var base = 1000 / CPS;
    return base * (1 + (Math.random() * 2 - 1) * JITTER);
  }

  function anyHeld() {
    return held[0] || held[2];
  }
  function stop() {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
  }
  function tick() {
    timer = null;
    if (!enabled || !anyHeld()) {
      stop();
      return;
    }
    // 识别方块开着时，只在准星对着够得着的方块时出点击
    var aim = window.RuianAim;
    var allowed = !aim || aim.gate();
    if (allowed) {
      if (held[0]) fireClick(0);
      if (held[2]) fireClick(2);
    }
    updateChip();
    timer = setTimeout(tick, clamp(nextInterval(), 1, 200));
  }
  function ensureRunning() {
    if (enabled && anyHeld() && !timer) timer = setTimeout(tick, 30);
  }

  /* ---------- 状态角标 ---------- */
  var chip = null;
  function chipText() {
    // 角标只说明「连点器开着」，速率和识别的细节不往画面上摆
    return "连点器";
  }
  function updateChip() {
    if (!chip || !enabled) return;
    var text = chipText();
    if (chip.textContent !== text) chip.textContent = text;
  }
  function paint() {
    if (!chip) {
      chip = document.createElement("div");
      chip.textContent = chipText();
      chip.style.cssText =
        "position:fixed;top:10px;right:10px;padding:3px 9px;border-radius:6px;display:none;" +
        "background:rgba(12,19,27,.72);border:1px solid rgba(169,220,255,.45);color:#a9dcff;" +
        "font:12px/1.4 system-ui,sans-serif;pointer-events:none;z-index:2147483647";
    }
    if (chip.parentNode !== document.body) document.body.appendChild(chip);
    chip.style.display = enabled ? "block" : "none";
    updateChip();
  }

  /* ---------- 真实鼠标 ---------- */
  function releaseAll() {
    held[0] = held[2] = false;
    stop();
  }
  function onMouseDown(e) {
    if (e.isAutoClick) return;
    var b = e.button;
    if (b !== 0 && b !== 2) return;
    held[b] = true;
    ensureRunning();
  }
  function onMouseUp(e) {
    if (e.isAutoClick) return;
    var b = e.button;
    if (b !== 0 && b !== 2) return;
    held[b] = false;
    if (!anyHeld()) stop();
  }
  function onMouseMove(e) {
    if (e.isAutoClick) return;
    mx = e.clientX;
    my = e.clientY;
    if (held[0] && !(e.buttons & 1)) held[0] = false;
    if (held[2] && !(e.buttons & 2)) held[2] = false;
    if (!anyHeld()) stop();
  }

  /* ---------- C 键开关 ---------- */
  function onKey(e) {
    if (e.isAutoClick) return;
    var t = e.target;
    if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable)) return;
    if (!(e.keyCode === 67 || e.code === "KeyC" || e.key === "c" || e.key === "C")) return;
    // 不 preventDefault：C 在本客户端没有绑定，留给游戏也无不影响
    enabled = !enabled;
    if (!enabled) stop();
    paint();
    if (enabled) ensureRunning();
  }

  function init() {
    paint();
    document.addEventListener("mousedown", onMouseDown, true);
    document.addEventListener("mouseup", onMouseUp, true);
    document.addEventListener("mousemove", onMouseMove, true);
    document.addEventListener("keydown", onKey, true);
    document.addEventListener("pointerlockchange", function () {
      if (!document.pointerLockElement) releaseAll();
    });
    window.addEventListener("blur", releaseAll);
    document.addEventListener("visibilitychange", function () {
      if (document.hidden) releaseAll();
    });
    // 识别模块（ruian-aim.js）靠这个知道自己该不该读画面：连点器没开就别读
    window.RuianAC = { on: function () { return enabled; } };
    console.log("[RuianAC] fixed 43 CPS ±30%, C toggles");
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
