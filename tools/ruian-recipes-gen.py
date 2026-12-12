#!/usr/bin/env python3
"""Build the recipe-browser data the page draws: every recipe in the 26.3 jar, plus an icon atlas.

    python3 tools/ruian-recipes-gen.py

Reads client.jar (data/minecraft/recipe, data/minecraft/tags/item, assets/.../textures, lang/en_us.json)
and writes two page files:

    ruian-recipes-data.js   window.RUIAN_RECIPES = {items, recipes, byOut}
    ruian-recipes-atlas.js  window.RUIAN_ATLAS

Ingredients are stored as "id" or "id*N" (N = how many items that tag/list accepts; the first one
is what the icon shows). Never edit those two files by hand.
"""
import json
import os
import re
import zipfile
from io import BytesIO

from PIL import Image

JAR = "client.jar"
CELL = 32
COLS = 40
COOK = {"smelting": "smelt", "blasting": "blast", "smoking": "smoke", "campfire_cooking": "campfire"}

def load(z, name):
    return json.loads(z.read(name))

def pretty(path):
    return " ".join(w.capitalize() for w in re.split(r"[_]", path))

def main():
    z = zipfile.ZipFile(JAR)
    names = set(z.namelist())
    lang = load(z, "assets/minecraft/lang/en_us.json")

    # ---------- tags ----------
    tags = {}
    for n in names:
        if n.startswith("data/minecraft/tags/item/") and n.endswith(".json"):
            data = load(z, n)
            tags["#" + data.get("id", "minecraft:" + n[len("data/minecraft/tags/item/"):-5])] = data.get("values", [])

    def tag_first(tag, depth=0):
        """First concrete item id of a tag, tags inside tags followed."""
        for v in tags.get(tag, []):
            if isinstance(v, dict):
                v = v.get("id", "")
            if v.startswith("#"):
                if depth < 6:
                    got = tag_first(v, depth + 1)
                    if got:
                        return got
            elif v:
                return v
        return None

    def ing(value):
        """A recipe slot -> "id" or "id*N"."""
        if isinstance(value, str):
            if value.startswith("#"):
                first = tag_first(value)
                if not first:
                    return None
                count = len(tags.get(value, []))
                return first if count <= 1 else "%s*%d" % (first, count)
            return value
        if isinstance(value, dict):
            if "item" in value:
                return ing(value["item"])
            if "tag" in value:
                return ing("#" + str(value["tag"]).split(":")[-1])
            if "items" in value:
                return ing(value["items"])
            return None
        if isinstance(value, list):
            ids = []
            for v in value:
                got = ing(v)
                if got:
                    ids.append(got.split("*")[0])
            if not ids:
                return None
            first = ids[0]
            return first if len(ids) == 1 else "%s*%d" % (first, len(ids))
        return None

    # ---------- recipes ----------
    recipes = []
    specials = {"crafting_special_bannerduplicate", "crafting_special_bookcloning",
                "crafting_special_decorated_pot", "crafting_special_firework_rocket",
                "crafting_special_firework_star", "crafting_special_firework_star_fade",
                "crafting_special_mapextending", "crafting_special_repairitem",
                "crafting_special_shielddecoration", "crafting_dye", "crafting_transmute",
                "crafting_imbue"}

    for n in sorted(names):
        if not (n.startswith("data/minecraft/recipe/") and n.endswith(".json")):
            continue
        try:
            r = load(z, n)
        except Exception:
            continue
        kind = str(r.get("type", "")).replace("minecraft:", "")
        result = (r.get("output") if kind == "brewing" else r.get("result")) or {}
        out = result.get("id") if isinstance(result, dict) else None
        count = int(result.get("count", 1)) if isinstance(result, dict) else 1
        if not out:
            continue
        rec = None
        if kind == "crafting_shaped":
            pattern = r.get("pattern") or []
            key = r.get("key") or {}
            h = len(pattern)
            w = max((len(row) for row in pattern), default=0)
            if not w:
                continue
            cells = []
            for y in range(h):
                row = pattern[y]
                for x in range(w):
                    ch = row[x] if x < len(row) else " "
                    cells.append(None if ch == " " else ing(key.get(ch)))
            rec = {"t": "shaped", "w": w, "h": h, "g": cells}
        elif kind == "crafting_shapeless":
            items = [ing(i) for i in (r.get("ingredients") or [])]
            items = [i for i in items if i]
            if not items:
                continue
            rec = {"t": "shapeless", "i": items}
        elif kind in COOK:
            src = ing(r.get("ingredient"))
            if not src:
                continue
            rec = {"t": COOK[kind], "in": src}
        elif kind == "stonecutting":
            src = ing(r.get("ingredient"))
            if not src:
                continue
            rec = {"t": "stone", "in": src}
        elif kind == "brewing":
            def potion_of(side):
                if not isinstance(side, dict):
                    return None, None
                pc = side.get("potion_contents")
                if pc is None:
                    comps = side.get("components") or {}
                    pc = comps.get("minecraft:potion_contents")
                pot = None
                if isinstance(pc, str):
                    pot = pc
                elif isinstance(pc, dict):
                    pot = pc.get("potions") or pc.get("potion")
                    if isinstance(pot, list):
                        pot = pot[0] if pot else None
                return side.get("item") or side.get("id"), pot

            base_item, base_pot = potion_of(r.get("input"))
            out_item, out_pot = potion_of(r.get("output"))
            add_item = ing(r.get("reagent"))
            if not base_item or not out_item or not add_item:
                continue

            def potion_name(item_id, pot):
                if not item_id:
                    return ""
                path = item_id.split(":")[-1]
                if pot:
                    hit = lang.get("item.minecraft.%s.effect.%s" % (path, pot.split(":")[-1]))
                    if hit:
                        return hit
                return lang.get("item.minecraft." + path, pretty(path))

            rec = {"t": "brew", "in": base_item, "add": add_item, "p":
                   potion_name(base_item, base_pot) + " \u2192 " + potion_name(out_item, out_pot)}
        elif kind == "smithing_transform":
            rec = {"t": "smith", "tpl": ing(r.get("template")), "base": ing(r.get("base")),
                   "add": ing(r.get("addition"))}
        elif kind in specials:
            parts = []
            for field in ("shell", "fuel", "star", "input", "material", "ingredient", "addition",
                          "base", "template", "target", "dye"):
                got = ing(r.get(field))
                if got:
                    parts.append(got)
            if not parts:
                continue
            rec = {"t": "special", "k": kind.replace("crafting_special_", "").replace("crafting_", ""),
                   "i": parts}
        if not rec:
            continue
        rec["o"] = out
        if count > 1:
            rec["c"] = count
        recipes.append(rec)

    # ---------- items ----------
    item_ids = set()
    for rec in recipes:
        item_ids.add(rec["o"])
        for v in rec.get("g") or []:
            if v:
                item_ids.add(v.split("*")[0])
        for v in rec.get("i") or []:
            item_ids.add(v.split("*")[0])
        for field in ("in", "add", "tpl", "base"):
            if rec.get(field):
                item_ids.add(rec[field].split("*")[0])

    def name_of(item):
        path = item.split(":")[-1]
        return (lang.get("item.minecraft." + path) or lang.get("block.minecraft." + path)
                or lang.get("enchantment.minecraft." + path) or pretty(path))

    def tex_path(ref):
        """minecraft:block/oak_planks -> assets/minecraft/textures/block/oak_planks.png"""
        if not isinstance(ref, str):
            return None
        ref = ref.split(":")[-1]
        cand = "assets/minecraft/textures/%s.png" % ref
        return cand if cand in names else None

    def model_textures(model, depth=0):
        """Textures of a model, parents followed (item models, then block models)."""
        if depth > 6 or not model:
            return {}
        ref = model.split(":")[-1]
        if ref.startswith("item/"):
            name = "assets/minecraft/models/item/%s.json" % ref[5:]
        elif ref.startswith("block/"):
            name = "assets/minecraft/models/block/%s.json" % ref[6:]
        else:
            name = None
            for folder in ("item", "block"):
                cand = "assets/minecraft/models/%s/%s.json" % (folder, ref)
                if cand in names:
                    name = cand
                    break
        if name is None or name not in names:
            return {}
        try:
            j = load(z, name)
        except Exception:
            return {}
        got = dict(j.get("textures") or {})
        parent = j.get("parent")
        if parent:
            for k, v in model_textures(parent, depth + 1).items():
                got.setdefault(k, v)
        return got

    block_models = {}
    for n in names:
        if n.startswith("assets/minecraft/models/block/") and n.endswith(".json"):
            block_models.setdefault(n[len("assets/minecraft/models/block/"):-5], n)

    def texture_of(item):
        path = item.split(":")[-1]
        direct = "assets/minecraft/textures/item/%s.png" % path
        if direct in names:
            return direct
        models = ["item/" + path, "block/" + path, "block/" + path + "_inventory"]
        for base in sorted(block_models):
            if base.startswith(path + "_"):
                models.append("block/" + base)
                break
        for model in models:
            tex = model_textures(model)
            order = ["layer0", "layer1", "layer2", "all", "side", "top", "front", "bottom", "cross",
                     "end", "inner", "texture", "wool", "stem", "particle"]
            keys = [k for k in order if k in tex] + [k for k in tex if k not in order]
            for k in keys:
                got = tex_path(tex[k])
                if got:
                    return got
        for folder in ("block", "item"):
            for cand in ("assets/minecraft/textures/%s/%s.png" % (folder, path),
                         "assets/minecraft/textures/%s/%s_00.png" % (folder, path),
                         "assets/minecraft/textures/%s/%s_0.png" % (folder, path)):
                if cand in names:
                    return cand
        return None

    # ---------- atlas ----------
    tiles = []
    where = {}
    for item in sorted(item_ids):
        tex = texture_of(item)
        if tex is None:
            continue
        where[item] = len(tiles)
        tiles.append(tex)
    rows = (len(tiles) + COLS - 1) // COLS or 1
    sheet = Image.new("RGBA", (COLS * CELL, rows * CELL), (0, 0, 0, 0))
    for i, tex in enumerate(tiles):
        try:
            img = Image.open(BytesIO(z.read(tex))).convert("RGBA")
            img = img.resize((CELL, CELL), Image.NEAREST)
        except Exception:
            continue
        sheet.paste(img, ((i % COLS) * CELL, (i // COLS) * CELL), img)

    out = BytesIO()
    sheet.save(out, "PNG", optimize=True)
    png = out.getvalue()

    # ---------- write ----------
    items = {item: (name_of(item), where.get(item, -1)) for item in sorted(item_ids)}
    by_out = {}
    for idx, rec in enumerate(recipes):
        by_out.setdefault(rec["o"], []).append(idx)

    data = {"v": "26.3", "cell": CELL, "cols": COLS, "items": items,
            "recipes": recipes, "byOut": by_out}
    with open("ruian-recipes-data.js", "w", encoding="utf-8") as f:
        f.write("/* Ruian \u00b7 26.3 recipe data, generated by tools/ruian-recipes-gen.py \u2014 do not edit. */\n")
        f.write("window.RUIAN_RECIPES=")
        json.dump(data, f, ensure_ascii=False, separators=(",", ":"))
        f.write(";\n")

    import base64
    b64 = base64.b64encode(png).decode("ascii")
    with open("ruian-recipes-atlas.js", "w", encoding="utf-8") as f:
        f.write("/* Ruian \u00b7 item icon atlas, generated by tools/ruian-recipes-gen.py \u2014 do not edit. */\n")
        f.write('window.RUIAN_ATLAS="data:image/png;base64,%s";\n' % b64)

    missing = sorted(i for i in item_ids if i not in where)
    print("no icon:", len(missing), missing[:12])
    print("recipes %d \u00b7 items %d \u00b7 icons %d \u00b7 atlas %dx%d \u00b7 png %d KB"
          % (len(recipes), len(items), len(tiles), sheet.width, sheet.height, len(png) // 1024))
    print("data %.0f KB" % (os.path.getsize("ruian-recipes-data.js") / 1024))

if __name__ == "__main__":
    main()
