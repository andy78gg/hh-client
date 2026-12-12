/* Ruian · 配方书（按 V 打开，列出 26.3 的全部配方）
 *
 * 游戏自带配方书只显示服务端发过来的那部分，联机时经常缺东西。这里用页面层做一个独立的
 * 配方查看器：数据是直接从 26.3 的 client.jar 里抽出来的（data/minecraft/recipe 全量 +
 * 物品图标图集），不依赖服务端，所以永远不会缺。
 *
 * 用法：按 V 打开/关闭（也可以点右上角关闭、按 Esc）。左边搜索 + 上下滚动，点任意物品，
 * 右边就是它的配方。选中后可以用 ← → 在同一个物品的多种配方之间切换（染色羊毛这类）。
 *
 * 注意：点开时需要放开鼠标锁才好点，所以按下 V 的同时会放开指针锁 —— 效果跟按 Esc 一样，
 * 游戏会停一下。看完按 V 关掉，再点一下画面继续玩。
 *
 * 数据文件（约 800 KB）第一次打开时才加载：ruian-recipes-data.js + ruian-recipes-atlas.js。
 * 两者都由 tools/ruian-recipes-gen.py 从 client.jar 生成，不要手改。
 */
(function () {
  "use strict";

  var dataUrl = "ruian-recipes-data.js?v=1";
  var atlasUrl = "ruian-recipes-atlas.js?v=1";

  // Frost 主题的配色，和材质包面板一套
  var C = {
    bg: "#121d28",
    row: "#16232f",
    rowHover: "#1d2f40",
    rowOn: "#24405a",
    line: "rgba(169,220,255,0.14)",
    text: "#dde6ee",
    dim: "#9fb3c6",
    faint: "#8ea3b8",
    accent: "#a9dcff",
    slot: "#0e1721"
  };

  var KINDS = [
    { id: "all", label: "全部" },
    { id: "craft", label: "合成" },
    { id: "cook", label: "烧炼" },
    { id: "stone", label: "切石" },
    { id: "smith", label: "锻造" },
    { id: "brew", label: "酿造" },
    { id: "special", label: "特殊" }
  ];

  var D = null; // RUIAN_RECIPES
  var A = null; // atlas data URI
  var atlasImg = null; // 同一张图集的 Image，所有图标从它上面裁
  var panel = null;
  var listEl = null;
  var detailEl = null;
  var searchEl = null;
  var tabsEl = null;
  var footEl = null;
  var rows = []; // {id, name, el, kinds:{}}
  var kind = "all";
  var query = "";
  var picked = null;
  var variant = 0;
  var loading = false;

  /* ---------- 图标 ---------- */

  function icon(id, size) {
    size = size || 32;
    var box = document.createElement("canvas");
    box.width = D ? D.cell : 32;
    box.height = D ? D.cell : 32;
    box.style.cssText =
      "width:" + size + "px;height:" + size + "px;flex:none;border-radius:3px;" +
      "background-color:rgba(255,255,255,0.04);image-rendering:pixelated;";
    var info = D && D.items ? D.items[id] : null;
    var cell = info && info[1] >= 0 ? info[1] : -1;
    var ctx = box.getContext("2d");
    if (atlasImg && atlasImg.complete && cell >= 0) {
      var side = D.cell;
      var cols = D.cols;
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(atlasImg, (cell % cols) * side, Math.floor(cell / cols) * side, side, side,
        0, 0, side, side);
    } else {
      box.style.border = "1px dashed rgba(169,220,255,0.22)";
      ctx.fillStyle = "rgba(169,220,255,0.45)";
      ctx.font = "bold " + Math.round(box.width * 0.55) + "px system-ui,sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText("?", box.width / 2, box.height / 2 + 1);
    }
    box.title = info ? info[0] : id;
    return box;
  }

  function labelOf(id) {
    var info = D && D.items ? D.items[id] : null;
    return info ? info[0] : id;
  }

  /* 一格原料 -> {id, alts} */
  function split(value) {
    if (!value) return null;
    var parts = value.split("*");
    return { id: parts[0], alts: parts.length > 1 ? parseInt(parts[1], 10) : 1 };
  }

  function slot(value, size) {
    var box = document.createElement("div");
    box.style.cssText =
      "position:relative;display:flex;align-items:center;justify-content:center;border-radius:6px;" +
      "background:" + C.slot + ";border:1px solid rgba(169,220,255,0.12);padding:4px;";
    if (size) {
      box.style.width = box.style.height = size + "px";
    }
    var one = split(value);
    if (!one) return box;
    box.appendChild(icon(one.id, (size || 40) - 10));
    box.title = labelOf(one.id) + (one.alts > 1 ? " 等 " + one.alts + " 种" : "");
    if (one.alts > 1) {
      var badge = document.createElement("div");
      badge.textContent = one.alts;
      badge.style.cssText =
        "position:absolute;right:2px;bottom:1px;font-size:10px;line-height:1;color:" + C.accent +
        ";background:rgba(12,19,27,.85);border-radius:3px;padding:1px 3px;";
      box.appendChild(badge);
    }
    return box;
  }

  function arrow() {
    var a = document.createElement("div");
    a.textContent = "→";
    a.style.cssText = "color:" + C.faint + ";font-size:18px;padding:0 6px;flex:none;";
    return a;
  }

  function outSlot(rec) {
    var wrap = document.createElement("div");
    wrap.style.cssText = "display:flex;align-items:center;gap:6px;flex:none;";
    wrap.appendChild(slot(rec.o, 52));
    if (rec.c && rec.c > 1) {
      var n = document.createElement("div");
      n.textContent = "×" + rec.c;
      n.style.cssText = "color:" + C.text + ";font-size:13px;";
      wrap.appendChild(n);
    }
    return wrap;
  }

  /* ---------- 单条配方 ---------- */

  function recipeBlock(rec) {
    var wrap = document.createElement("div");
    wrap.style.cssText = "display:flex;align-items:center;gap:10px;flex-wrap:wrap;padding:4px 0;";

    if (rec.t === "shaped") {
      var grid = document.createElement("div");
      grid.style.cssText =
        "display:grid;gap:4px;grid-template-columns:repeat(" + rec.w + "," + 40 + "px);flex:none;";
      for (var i = 0; i < rec.g.length; i++) grid.appendChild(slot(rec.g[i], 40));
      wrap.appendChild(grid);
      wrap.appendChild(arrow());
      wrap.appendChild(outSlot(rec));
      return wrap;
    }

    if (rec.t === "shapeless") {
      var chips = document.createElement("div");
      chips.style.cssText = "display:flex;gap:4px;flex-wrap:wrap;max-width:240px;flex:none;";
      rec.i.forEach(function (v) {
        chips.appendChild(slot(v, 40));
      });
      wrap.appendChild(chips);
      wrap.appendChild(arrow());
      wrap.appendChild(outSlot(rec));
      return wrap;
    }

    if (rec.t === "smith") {
      [rec.tpl, rec.base, rec.add].forEach(function (v) {
        wrap.appendChild(slot(v, 44));
      });
      wrap.appendChild(arrow());
      wrap.appendChild(outSlot(rec));
      return wrap;
    }

    if (rec.t === "brew") {
      wrap.appendChild(slot(rec.in, 44));
      var plus = document.createElement("div");
      plus.textContent = "+";
      plus.style.cssText = "color:" + C.faint + ";padding:0 4px;";
      wrap.appendChild(plus);
      wrap.appendChild(slot(rec.add, 44));
      wrap.appendChild(arrow());
      wrap.appendChild(outSlot(rec));
      return wrap;
    }

    if (rec.t === "special") {
      rec.i.forEach(function (v, idx) {
        if (idx) {
          var plus2 = document.createElement("div");
          plus2.textContent = "+";
          plus2.style.cssText = "color:" + C.faint + ";padding:0 2px;";
          wrap.appendChild(plus2);
        }
        wrap.appendChild(slot(v, 40));
      });
      wrap.appendChild(arrow());
      wrap.appendChild(outSlot(rec));
      return wrap;
    }

    // 烧炼系：原料 -> 产物，右边一小行机器名
    wrap.appendChild(slot(rec.in, 44));
    wrap.appendChild(arrow());
    wrap.appendChild(outSlot(rec));
    var tag = document.createElement("div");
    tag.textContent = machineName(rec.t);
    tag.style.cssText = "color:" + C.faint + ";font-size:12px;margin-left:4px;";
    wrap.appendChild(tag);
    return wrap;
  }

  function machineName(t) {
    if (t === "smelt") return "熔炉";
    if (t === "blast") return "高炉";
    if (t === "smoke") return "烟熏炉";
    if (t === "campfire") return "营火";
    if (t === "stone") return "切石机";
    if (t === "brew") return "酿造台";
    return "";
  }

  function kindOf(rec) {
    if (rec.t === "shaped" || rec.t === "shapeless") return "craft";
    if (rec.t === "stone") return "stone";
    if (rec.t === "smith") return "smith";
    if (rec.t === "brew") return "brew";
    if (rec.t === "special") return "special";
    return "cook";
  }

  function recipeKindName(rec) {
    var k = kindOf(rec);
    if (k === "craft") return rec.t === "shaped" ? "有序合成" : "无序合成";
    if (k === "cook") return machineName(rec.t);
    if (k === "stone") return "切石机";
    if (k === "smith") return "锻造台";
    if (k === "brew") return "酿造台";
    return "特殊";
  }

  /* ---------- 右侧详情 ---------- */

  function showItem(id) {
    if (!D || !detailEl) return;
    picked = id;
    variant = 0;
    highlight();
    renderDetail();
  }

  function renderDetail() {
    if (!detailEl) return;
    detailEl.textContent = "";
    if (!picked) {
      var hint = document.createElement("div");
      hint.textContent = "左边点一个物品，这里显示它的配方。";
      hint.style.cssText = "color:" + C.faint + ";padding:20px 4px;";
      detailEl.appendChild(hint);
      return;
    }

    var list = (D.byOut[picked] || []).slice();
    if (kind !== "all") {
      var filtered = list.filter(function (i) {
        return kindOf(D.recipes[i]) === kind;
      });
      if (filtered.length) list = filtered;
    }

    var head = document.createElement("div");
    head.style.cssText = "display:flex;align-items:center;gap:10px;margin-bottom:10px;";
    head.appendChild(icon(picked, 36));
    var title = document.createElement("div");
    title.textContent = labelOf(picked);
    title.style.cssText = "font-size:16px;font-weight:600;color:#fff;flex:1;min-width:0;";
    head.appendChild(title);
    detailEl.appendChild(head);

    if (list.length === 0) {
      var none = document.createElement("div");
      none.textContent = "这个分类下没有配方。";
      none.style.cssText = "color:" + C.faint + ";";
      detailEl.appendChild(none);
      return;
    }

    if (variant >= list.length) variant = 0;
    var rec = D.recipes[list[variant]];

    var bar = document.createElement("div");
    bar.style.cssText = "display:flex;align-items:center;gap:8px;margin-bottom:8px;";
    var ktag = document.createElement("div");
    ktag.textContent = recipeKindName(rec);
    ktag.style.cssText =
      "font-size:12px;color:" + C.accent + ";border:1px solid rgba(169,220,255,0.3);" +
      "border-radius:999px;padding:1px 9px;";
    bar.appendChild(ktag);
    if (list.length > 1) {
      var prev = document.createElement("button");
      prev.textContent = "‹";
      prev.style.cssText = btnCss();
      prev.onclick = function () {
        variant = (variant + list.length - 1) % list.length;
        renderDetail();
      };
      var next = document.createElement("button");
      next.textContent = "›";
      next.style.cssText = btnCss();
      next.onclick = function () {
        variant = (variant + 1) % list.length;
        renderDetail();
      };
      var num = document.createElement("div");
      num.textContent = variant + 1 + " / " + list.length;
      num.style.cssText = "font-size:12px;color:" + C.dim + ";";
      bar.appendChild(prev);
      bar.appendChild(next);
      bar.appendChild(num);
    }
    detailEl.appendChild(bar);
    detailEl.appendChild(recipeBlock(rec));

    if (rec.p) {
      var pnote = document.createElement("div");
      pnote.textContent = rec.p;
      pnote.style.cssText = "color:" + C.dim + ";font-size:12.5px;margin-top:6px;";
      detailEl.appendChild(pnote);
    }

    if (rec.t === "special") {
      var note = document.createElement("div");
      note.textContent = specialNote(rec.k);
      note.style.cssText = "color:" + C.faint + ";font-size:12.5px;margin-top:6px;line-height:1.6;";
      detailEl.appendChild(note);
    }

    // 这个物品还能用来做什么
    var uses = [];
    for (var i = 0; i < D.recipes.length; i++) {
      var r = D.recipes[i];
      var hit = false;
      if (r.g) {
        hit = r.g.some(function (v) {
          return v && v.split("*")[0] === picked;
        });
      }
      if (!hit && r.i) {
        hit = r.i.some(function (v) {
          return v && v.split("*")[0] === picked;
        });
      }
      if (!hit && (r.in === picked || r.add === picked || r.base === picked)) hit = true;
      if (hit) uses.push(r.o);
      if (uses.length >= 12) break;
    }
    if (uses.length) {
      var uh = document.createElement("div");
      uh.textContent = "可用来合成";
      uh.style.cssText = "margin:16px 0 6px;font-size:12px;color:" + C.faint + ";";
      detailEl.appendChild(uh);
      var wrap = document.createElement("div");
      wrap.style.cssText = "display:flex;gap:6px;flex-wrap:wrap;";
      uses.forEach(function (o) {
        var b = document.createElement("div");
        b.style.cssText = "cursor:pointer;";
        b.appendChild(icon(o, 28));
        b.onclick = function () {
          showItem(o);
        };
        wrap.appendChild(b);
      });
      detailEl.appendChild(wrap);
    }
  }

  function specialNote(k) {
    if (k === "bannerduplicate") return "把两面同花纹的旗帜叠起来复制一份。";
    if (k === "bookcloning") return "成书 + 书与笔（或空白书）复制成多本。";
    if (k === "decorated_pot") return "四个陶片按图案合成装饰罐，图案由四块陶片决定。";
    if (k === "firework_rocket") return "纸 + 火药做火箭；加星形烟火让它有图案，火药越多飞得越高。";
    if (k === "firework_star") return "火药 + 染料做星形烟火，加形状/闪烁材料改图案。";
    if (k === "firework_star_fade") return "星形烟火 + 染料做出淡出颜色。";
    if (k === "mapextending") return "空地图 + 纸扩大地图范围。";
    if (k === "repairitem") return "两件同种、损坏的装备叠起来修，会消耗耐久上限。";
    if (k === "shielddecoration") return "盾牌 + 旗帜，把旗帜图案印到盾上。";
    if (k === "dye") return "染料给可染色物品上色。";
    if (k === "transmute") return "把一种材料换成另一种，图案由材料决定。";
    if (k === "imbue") return "给物品灌注效果。";
    return "";
  }

  /* ---------- 列表 ---------- */

  function buildRows() {
    listEl.textContent = "";
    rows = [];
    var ids = Object.keys(D.byOut).sort(function (a, b) {
      return labelOf(a).localeCompare(labelOf(b));
    });
    ids.forEach(function (id) {
      var kinds = {};
      D.byOut[id].forEach(function (i) {
        kinds[kindOf(D.recipes[i])] = true;
      });
      var el = document.createElement("div");
      el.style.cssText =
        "display:flex;align-items:center;gap:9px;padding:5px 8px;border-radius:7px;cursor:pointer;" +
        "color:" + C.text + ";margin-bottom:3px;";
      el.appendChild(icon(id, 26));
      var nm = document.createElement("div");
      nm.textContent = labelOf(id);
      nm.style.cssText = "flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:13.5px;";
      el.appendChild(nm);
      if (D.byOut[id].length > 1) {
        var n = document.createElement("div");
        n.textContent = D.byOut[id].length;
        n.style.cssText = "font-size:11px;color:" + C.faint + ";";
        el.appendChild(n);
      }
      el.addEventListener("mouseenter", function () {
        if (picked !== id) el.style.background = C.rowHover;
      });
      el.addEventListener("mouseleave", function () {
        if (picked !== id) el.style.background = "transparent";
      });
      el.addEventListener("click", function () {
        showItem(id);
      });
      listEl.appendChild(el);
      rows.push({ id: id, name: labelOf(id).toLowerCase(), el: el, kinds: kinds });
    });
  }

  function highlight() {
    for (var i = 0; i < rows.length; i++) {
      var r = rows[i];
      var on = r.id === picked;
      r.el.style.background = on ? C.rowOn : "transparent";
      r.el.style.color = on ? "#fff" : C.text;
    }
  }

  function applyFilter() {
    if (!D) {
      if (footEl) footEl.textContent = "正在加载配方数据…";
      return;
    }
    var q = query.trim().toLowerCase();
    var shown = 0;
    for (var i = 0; i < rows.length; i++) {
      var r = rows[i];
      var okKind = kind === "all" || r.kinds[kind];
      var okText = q === "" || r.name.indexOf(q) >= 0;
      var vis = okKind && okText;
      r.el.style.display = vis ? "flex" : "none";
      if (vis) shown++;
    }
    if (footEl) {
      footEl.textContent =
        shown + " / " + rows.length + " 个物品有配方 · 26.3 全部 " + D.recipes.length +
        " 条 · 点物品看配方，← → 换配方，V 或 Esc 关闭";
    }
  }

  function setKind(next) {
    kind = next;
    var kids = tabsEl.children;
    for (var i = 0; i < kids.length; i++) {
      var b = kids[i];
      var on = b.getAttribute("data-kind") === kind;
      b.style.background = on ? "#24405a" : "#1b2b3a";
      b.style.color = on ? "#fff" : C.dim;
    }
    applyFilter();
    renderDetail();
  }

  /* ---------- 骨架 ---------- */

  function btnCss() {
    return (
      "padding:2px 9px;border-radius:6px;border:1px solid rgba(169,220,255,0.25);" +
      "background:#1b2b3a;color:" + C.accent + ";font:inherit;font-size:12.5px;cursor:pointer;"
    );
  }

  function build() {
    if (panel) return;
    panel = document.createElement("div");
    panel.id = "ruian-recipes";
    panel.style.cssText =
      "position:fixed;inset:0;z-index:2147483001;display:flex;align-items:center;justify-content:center;" +
      "background:rgba(6,12,18,0.72);backdrop-filter:blur(2px);" +
      "font:14px/1.5 system-ui,-apple-system,'Segoe UI',sans-serif;color:" + C.text + ";";

    var card = document.createElement("div");
    card.style.cssText =
      "width:min(900px,94vw);height:min(620px,86vh);display:flex;flex-direction:column;border-radius:12px;" +
      "background:" + C.bg + ";border:1px solid rgba(169,220,255,0.18);" +
      "box-shadow:0 18px 50px rgba(0,0,0,0.5);overflow:hidden;";

    // 顶栏
    var head = document.createElement("div");
    head.style.cssText =
      "display:flex;align-items:center;gap:10px;padding:12px 14px;border-bottom:1px solid " + C.line + ";";
    var title = document.createElement("div");
    title.textContent = "配方书";
    title.style.cssText = "font-size:16px;font-weight:600;color:#fff;flex:none;";
    searchEl = document.createElement("input");
    searchEl.type = "text";
    searchEl.placeholder = "搜索物品…";
    searchEl.style.cssText =
      "flex:1;min-width:80px;padding:5px 10px;border-radius:7px;background:#0e1721;" +
      "border:1px solid rgba(169,220,255,0.2);color:" + C.text + ";font:inherit;font-size:13px;outline:none;";
    searchEl.addEventListener("input", function () {
      query = searchEl.value;
      applyFilter();
    });
    var close = document.createElement("button");
    close.textContent = "关闭";
    close.style.cssText = btnCss();
    close.onclick = hide;
    head.appendChild(title);
    head.appendChild(searchEl);
    head.appendChild(close);

    // 分类
    tabsEl = document.createElement("div");
    tabsEl.style.cssText =
      "display:flex;gap:6px;padding:9px 14px;border-bottom:1px solid " + C.line + ";flex-wrap:wrap;";
    KINDS.forEach(function (k) {
      var b = document.createElement("button");
      b.textContent = k.label;
      b.setAttribute("data-kind", k.id);
      b.style.cssText =
        "padding:2px 11px;border-radius:999px;border:1px solid rgba(169,220,255,0.22);" +
        "background:#1b2b3a;color:" + C.dim + ";font:inherit;font-size:12.5px;cursor:pointer;";
      b.onclick = function () {
        setKind(k.id);
      };
      tabsEl.appendChild(b);
    });

    // 主体
    var bodyEl = document.createElement("div");
    bodyEl.style.cssText = "display:flex;flex:1;min-height:0;";

    listEl = document.createElement("div");
    listEl.style.cssText =
      "width:min(330px,42%);overflow:auto;padding:10px 8px 14px 12px;border-right:1px solid " + C.line + ";";

    detailEl = document.createElement("div");
    detailEl.style.cssText = "flex:1;overflow:auto;padding:14px 18px;";

    bodyEl.appendChild(listEl);
    bodyEl.appendChild(detailEl);

    footEl = document.createElement("div");
    footEl.style.cssText =
      "padding:8px 14px;border-top:1px solid " + C.line + ";font-size:12px;color:" + C.faint + ";";

    card.appendChild(head);
    card.appendChild(tabsEl);
    card.appendChild(bodyEl);
    card.appendChild(footEl);
    panel.appendChild(card);
    panel.addEventListener("mousedown", function (e) {
      if (e.target === panel) hide();
    });
    document.body.appendChild(panel);
    setKind("all");
  }

  /* ---------- 数据加载 ---------- */

  function scriptOnce(url, done) {
    var s = document.createElement("script");
    s.src = url;
    s.onload = function () {
      done(null);
    };
    s.onerror = function () {
      done(new Error(url));
    };
    document.head.appendChild(s);
  }

  function loadData(done) {
    if (D && A) {
      done(null);
      return;
    }
    if (loading) {
      var t = setInterval(function () {
        if (!loading) {
          clearInterval(t);
          done(D && A ? null : new Error("数据没有加载成功"));
        }
      }, 60);
      return;
    }
    loading = true;
    if (footEl) footEl.textContent = "正在加载配方数据…";
    scriptOnce(dataUrl, function (err) {
      if (err) {
        loading = false;
        done(err);
        return;
      }
      scriptOnce(atlasUrl, function (err2) {
        loading = false;
        D = window.RUIAN_RECIPES || null;
        A = window.RUIAN_ATLAS || null;
        if (!D || !A) {
          done(new Error("配方数据不完整"));
          return;
        }
        if (atlasImg && atlasImg.complete) {
          done(null);
          return;
        }
        atlasImg = new Image();
        atlasImg.onload = function () {
          done(null);
        };
        atlasImg.onerror = function () {
          done(new Error("图标图集加载失败"));
        };
        atlasImg.src = A;
      });
    });
  }

  /* ---------- 开关 ---------- */

  function show() {
    build();
    panel.style.display = "flex";
    if (document.pointerLockElement) document.exitPointerLock();
    loadData(function (err) {
      if (err) {
        if (footEl) footEl.textContent = "配方数据加载失败：" + err.message + "（刷新页面再试）";
        return;
      }
      if (rows.length === 0) buildRows();
      applyFilter();
      setKind(kind);
      if (searchEl) setTimeout(function () {
        searchEl.focus();
      }, 30);
    });
  }

  function hide() {
    if (panel) panel.style.display = "none";
  }

  function visible() {
    return panel !== null && panel.style.display !== "none";
  }

  function onKey(e) {
    var typing = e.target && (e.target.tagName === "INPUT" || e.target.tagName === "TEXTAREA");
    if (e.key === "Escape" && visible()) {
      hide();
      return;
    }
    if (typing) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === "v" || e.key === "V") {
      if (visible()) hide();
      else show();
      e.preventDefault();
      return;
    }
    if (!visible() || !picked) return;
    if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
      var list = D.byOut[picked] || [];
      if (list.length > 1) {
        variant = (variant + (e.key === "ArrowRight" ? 1 : list.length - 1)) % list.length;
        renderDetail();
        e.preventDefault();
      }
    }
  }

  document.addEventListener("keydown", onKey, true);
  console.log("[RuianRecipes] press V for the recipe book");
})();
