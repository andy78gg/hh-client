/* Ruian 低配模式：地址加 ?low=1 打开，?low=0 关掉，开过一次就记住。
 *
 * 只动游戏自己认的那几个页面开关（WebMain 的 ?tier= 与 ?particles=）：
 *  - tier=potato   粒子、最大的贴图集、地形堆、解码后的音效都按最弱设备来预算；
 *  - particles=potato  粒子上限压到最低。
 * 画质档位（视距、图形 fast、云、mipmap）是游戏里的设置，这里不碰，改一次就一直生效。
 *
 * 这个脚本必须在 boot.js 之前跑：游戏启动时读的是 window.location.search。
 */
(function () {
  "use strict";

  var KEY = "ruian.low";
  var params;
  try {
    params = new URLSearchParams(window.location.search);
  } catch (e) {
    return;
  }

  var asked = params.get("low");
  var stored = null;
  try {
    stored = window.localStorage.getItem(KEY);
  } catch (e) {
    stored = null;
  }

  var on = asked === null ? stored === "1" : !(asked === "0" || asked === "off");
  if (asked !== null) {
    try {
      window.localStorage.setItem(KEY, on ? "1" : "0");
    } catch (e) {
      /* 无痕模式之类存不了，就只对这一次生效 */
    }
  }
  if (!on) return;

  var changed = false;
  if (!params.has("tier")) {
    params.set("tier", "potato");
    changed = true;
  }
  if (!params.has("particles")) {
    params.set("particles", "potato");
    changed = true;
  }
  if (changed) {
    try {
      window.history.replaceState(null, "", window.location.pathname + "?" + params.toString() + window.location.hash);
    } catch (e) {
      /* 改不了地址也不影响下面的日志 */
    }
  }
  console.log("[RuianPerf] 低配模式：tier=potato、粒子上限 potato；地址加 ?low=0 关掉");
})();
