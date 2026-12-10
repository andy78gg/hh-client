/* Ruian · 材质包管理（按 P 打开，可以删掉不要的材质包）
 *
 * 游戏自带的「资源包」界面只能启用/停用，删不掉文件；比如导入了一个坏包、或者同一个包
 * 重复导入好几次，就只能一直留在列表里。这里补一个页面层的管理面板：列出游戏目录
 * /incari/game/resourcepacks 里的材质包，点两下确认就把它从浏览器存储里删掉。
 *
 * 删除走的是游戏自己的存储通道（window.incariStorage.connect() → 存储 worker 的 delete 操作），
 * 不是绕过游戏直接动浏览器文件，所以不会把存档/缓存搞乱。
 * 删的是存储里的文件，游戏内存里那份要刷新页面才消失 —— 所以删完提示 F5。
 *
 * 只删 /incari/game/resourcepacks 下面的东西：内置的 ruian.pack、水晶材质这些在 assets 里，碰不到。
 */
(function () {
  "use strict";

  var PACK_DIR = "/incari/game/resourcepacks";
  var PACK_EXT = /\.(zip|mcpack|mcaddon|jar)$/i;
  var HINT = "按 P 关闭";

  var panel = null;
  var body = null;
  var status = null;
  var rows = [];
  var port = null;
  var nextId = 1;
  var calls = {};
  var pendingApply = null;
  var busy = false;
  var notice = ""; // 上一件事的结果（比如刚删了哪个），重新读列表后仍然显示

  /* ---------- 跟存储 worker 通信 ---------- */

  function connect() {
    if (port) return port;
    var st = window.incariStorage;
    if (!st || typeof st.connect !== "function") return null;
    port = st.connect();
    port.onmessage = function (e) {
      var m = e.data || {};
      if (m.type === "applied") {
        var done = pendingApply;
        pendingApply = null;
        if (done) done(m.error ? m.error : null);
        return;
      }
      var cb = calls[m.id];
      if (cb) {
        delete calls[m.id];
        cb(m);
      }
    };
    return port;
  }

  function call(message, done) {
    var p = connect();
    if (!p) {
      done(null);
      return;
    }
    message.id = nextId++;
    calls[message.id] = done;
    p.postMessage(message);
    // 万一 worker 没回（比如存储被禁用），别让面板一直转圈
    setTimeout(function () {
      if (calls[message.id]) {
        delete calls[message.id];
        done(null);
      }
    }, 4000);
  }

  function applyDelete(path, done) {
    var p = connect();
    if (!p) {
      done("存储通道不可用");
      return;
    }
    pendingApply = done;
    p.postMessage({ type: "apply", ops: [{ op: "delete", path: path }] });
    setTimeout(function () {
      if (pendingApply === done) {
        pendingApply = null;
        done("存储没有回应（可能已经删掉了，刷新看看）");
      }
    }, 6000);
  }

  /* ---------- 界面 ---------- */

  function sizeText(bytes) {
    if (!bytes && bytes !== 0) return "";
    if (bytes < 1024) return bytes + " B";
    if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(0) + " KB";
    return (bytes / (1024 * 1024)).toFixed(1) + " MB";
  }

  function nameOf(path) {
    var parts = path.split("/");
    return parts[parts.length - 1] || path;
  }

  function setStatus(text, bad) {
    if (!status) return;
    status.textContent = text;
    status.style.color = bad ? "#ff9b8e" : "#9fb3c6";
  }

  function build() {
    if (panel) return;
    panel = document.createElement("div");
    panel.id = "ruian-packs";
    panel.style.cssText =
      "position:fixed;inset:0;z-index:2147483000;display:flex;align-items:center;justify-content:center;" +
      "background:rgba(6,12,18,0.72);backdrop-filter:blur(2px);" +
      "font:14px/1.5 system-ui,-apple-system,'Segoe UI',sans-serif;color:#dde6ee;";

    var card = document.createElement("div");
    card.style.cssText =
      "width:min(560px,92vw);max-height:80vh;display:flex;flex-direction:column;border-radius:12px;" +
      "background:#121d28;border:1px solid rgba(169,220,255,0.18);box-shadow:0 18px 50px rgba(0,0,0,0.5);" +
      "overflow:hidden;";

    var head = document.createElement("div");
    head.style.cssText =
      "display:flex;align-items:center;gap:10px;padding:14px 16px 10px;border-bottom:1px solid rgba(169,220,255,0.12);";
    var title = document.createElement("div");
    title.textContent = "材质包管理";
    title.style.cssText = "font-size:16px;font-weight:600;color:#fff;";
    var spacer = document.createElement("div");
    spacer.style.cssText = "flex:1;";
    var reload = document.createElement("button");
    reload.textContent = "刷新";
    reload.style.cssText = buttonCss("#1b2b3a", "#a9dcff");
    reload.onclick = function () {
      load();
    };
    var close = document.createElement("button");
    close.textContent = "关闭";
    close.style.cssText = buttonCss("#1b2b3a", "#a9dcff");
    close.onclick = hide;
    head.appendChild(title);
    head.appendChild(spacer);
    head.appendChild(reload);
    head.appendChild(close);

    body = document.createElement("div");
    body.style.cssText = "padding:12px 16px;overflow:auto;flex:1;";

    status = document.createElement("div");
    status.style.cssText = "padding:10px 16px 14px;font-size:12.5px;color:#9fb3c6;";
    status.textContent = "读取中…";

    card.appendChild(head);
    card.appendChild(body);
    card.appendChild(status);
    panel.appendChild(card);
    panel.addEventListener("mousedown", function (e) {
      if (e.target === panel) hide();
    });
    document.body.appendChild(panel);
  }

  function buttonCss(bg, color) {
    return (
      "padding:4px 12px;border-radius:6px;border:1px solid rgba(169,220,255,0.25);background:" + bg +
      ";color:" + color + ";font:inherit;font-size:13px;cursor:pointer;"
    );
  }

  function rowEl(pack) {
    var row = document.createElement("div");
    row.style.cssText =
      "display:flex;align-items:center;gap:10px;padding:9px 10px;border-radius:8px;background:#16232f;" +
      "margin-bottom:8px;";

    var name = document.createElement("div");
    name.textContent = nameOf(pack.path);
    name.title = pack.path;
    name.style.cssText = "flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;";

    var meta = document.createElement("div");
    meta.textContent = pack.dir ? "文件夹" : sizeText(pack.size);
    meta.style.cssText = "font-size:12px;color:#8ea3b8;white-space:nowrap;";

    var del = document.createElement("button");
    del.textContent = "删除";
    del.style.cssText = buttonCss("#241a1c", "#ff9b8e");
    var armed = false;
    var timer = null;
    del.onclick = function () {
      if (busy) return;
      if (!armed) {
        armed = true;
        del.textContent = "确认删除";
        del.style.cssText = buttonCss("#5a2a24", "#ffd6cf");
        timer = setTimeout(function () {
          armed = false;
          del.textContent = "删除";
          del.style.cssText = buttonCss("#241a1c", "#ff9b8e");
        }, 4000);
        return;
      }
      clearTimeout(timer);
      busy = true;
      del.textContent = "删除中…";
      del.disabled = true;
      setStatus("正在删除 " + nameOf(pack.path) + " …", false);
      applyDelete(pack.path, function (error) {
        busy = false;
        if (error) {
          notice = "删除失败：" + error;
          setStatus(notice, true);
          del.textContent = "删除";
          del.disabled = false;
          del.style.cssText = buttonCss("#241a1c", "#ff9b8e");
          return;
        }
        notice = "已删除 " + nameOf(pack.path) + "，按 F5 刷新页面后就不在列表里了";
        setStatus(notice, false);
        load();
      });
    };

    row.appendChild(name);
    row.appendChild(meta);
    row.appendChild(del);
    return row;
  }

  function render(packs) {
    if (!body) return;
    body.textContent = "";
    rows = packs;
    if (packs.length === 0) {
      var empty = document.createElement("div");
      empty.textContent = "这个目录里没有材质包。";
      empty.style.cssText = "padding:18px 4px;color:#8ea3b8;";
      body.appendChild(empty);
      return;
    }
    for (var i = 0; i < packs.length; i++) body.appendChild(rowEl(packs[i]));
  }

  /* ---------- 读列表 ---------- */

  function load() {
    if (!panel) return;
    if (!window.incariStorage) {
      render([]);
      setStatus("游戏还没初始化好存储，等进到标题界面再按 P", true);
      return;
    }
    setStatus("读取中…", false);
    call({ type: "stat", path: PACK_DIR }, function (m) {
      if (!m) {
        setStatus("存储通道没有回应", true);
        return;
      }
      var entries = m.entries || [];
      var packs = [];
      for (var i = 0; i < entries.length; i++) {
        var e = entries[i];
        if (!e || !e.path) continue;
        // 只列这一层的包：*.zip / *.mcpack 文件，或者放包内容的文件夹
        var depth = e.path.slice(PACK_DIR.length).split("/").length - 1;
        if (depth !== 1) continue;
        if (e.dir || PACK_EXT.test(e.path)) packs.push({ path: e.path, dir: !!e.dir, size: e.size });
      }
      render(packs);
      var line =
        packs.length === 0
          ? "当前没有可删的材质包。"
          : "共 " + packs.length + " 个。删除只影响这个浏览器里的存储；内置材质不受影响。" + HINT;
      var st = window.incariStorage;
      var unsaved = st && typeof st.pending === "function" ? st.pending() : 0;
      if (unsaved > 0) line += "（还有 " + unsaved + " 批改动没写入存储，稍等再点刷新）";
      setStatus(notice ? notice + "。" + line : line, false);
    });
  }

  /* ---------- 开关 ---------- */

  function show() {
    build();
    panel.style.display = "flex";
    load();
  }

  function hide() {
    if (panel) panel.style.display = "none";
  }

  function visible() {
    return panel !== null && panel.style.display !== "none";
  }

  function onKey(e) {
    if (e.repeat) return;
    if (e.code !== "KeyP" && e.keyCode !== 80 && e.key !== "p" && e.key !== "P") return;
    var el = document.activeElement;
    var tag = el && el.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA" || (el && el.isContentEditable)) return;
    if (document.pointerLockElement) return; // 游戏里指针被锁着，这时按 P 交给游戏
    e.preventDefault();
    if (visible()) hide();
    else show();
  }

  function init() {
    document.addEventListener("keydown", onKey, true);
    document.addEventListener("keydown", function (e) {
      if ((e.key === "Escape" || e.keyCode === 27) && visible()) hide();
    }, true);
    console.log("[RuianPacks] resource pack manager ready (press P) · " + PACK_DIR);
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
