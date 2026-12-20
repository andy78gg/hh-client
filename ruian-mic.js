/* Ruian 语音 · 被嵌在别人的 iframe 里时，先替游戏把麦克风要下来
 *
 * 为什么需要这个：外站（比如 game hub）把客户端放在跨域 iframe 里打开。
 *  - iframe 的 allow 里没有 microphone，浏览器会在权限策略那一层直接拒绝，连弹窗都没有，
 *    游戏里就显示「没有麦克风 / No mic」；
 *  - allow 补上之后，Chrome 还要一次真实用户操作里发起的请求，权限才会落到
 *    andy78gg.github.io 这个源上。
 * 所以这里在第一次真实点击 / 按键时申请一次：已经允许过就静默通过，被拒绝也只打一行控制台。
 * 拿到后立刻把轨道停掉（浏览器地址栏的麦克风指示灯不会一直亮），权限本身会留下来给游戏用。
 *
 * 直接打开客户端（顶层页面）时这个脚本什么都不做，不打扰。
 */
(function () {
  "use strict";

  if (window.self === window.top) return; // 顶层打开：不打扰
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    console.warn("[RuianMic] 这个页面没有 mediaDevices：要么不是 https，要么被权限策略挡住了");
    return;
  }

  var asked = false;

  function done() {
    ["mousedown", "keydown", "touchstart"].forEach(function (type) {
      window.removeEventListener(type, ask, true);
    });
  }

  function ask(e) {
    if (asked) return;
    if (e.isTrusted === false) return;
    asked = true;
    done();
    navigator.mediaDevices
      .getUserMedia({ audio: true })
      .then(function (stream) {
        // 只要权限：轨道立刻停掉，麦克风指示灯不常亮，授权状态留着给游戏
        stream.getTracks().forEach(function (t) {
          t.stop();
        });
        console.log("[RuianMic] 麦克风已授权，游戏里的语音可以开麦了");
      })
      .catch(function (err) {
        var hint = "";
        if (err && err.name === "NotAllowedError") {
          hint = " —— 要么外站 iframe 的 allow 里没有 microphone，要么这个站点的麦克风权限被设成了阻止";
        } else if (err && err.name === "NotFoundError") {
          hint = " —— 这台机器上没有可用的麦克风设备";
        }
        console.warn("[RuianMic] 麦克风没拿到：" + (err && err.name) + hint);
      });
  }

  ["mousedown", "keydown", "touchstart"].forEach(function (type) {
    window.addEventListener(type, ask, true);
  });
  console.log("[RuianMic] v1 嵌套打开：第一次点击/按键时申请麦克风");
})();
