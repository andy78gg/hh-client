// Rebuilds this page's Ruian build from the newest upstream Incari build.
//
// Upstream publishes no build downloads, but its playable page serves one:
// https://incariclient.org/play/build.json lists every file with its size and
// sha256, and the files sit beside it. This script
//
//   1. reads that manifest and picks the Fast module, its loader, and the mesher,
//   2. downloads them and checks each sha256 against the manifest,
//   3. rebrands the wasm (Incari -> Ruian, same byte length, see tools/rebrand.py
//      for why the length cannot change) and applies the Chinese strings that
//      ruian-patch.js carries, so the shipped module is already translated,
//   4. writes them under this page's names and re-hashes build.json.
//
// The page keeps its own pack: ruian.pack is our resource pack (fonts, the
// crystal textures), not upstream's, so it is never replaced here.
//
// Usage: node tools/update-build.mjs [--out DIR] [--check]

import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SOURCE = "https://incariclient.org/play/";

const argv = process.argv.slice(2);
const outDir = argv.includes("--out") ? resolve(argv[argv.indexOf("--out") + 1]) : ROOT;
const checkOnly = argv.includes("--check");

/** Our names for upstream's files; the page and build.json use only these. */
const NAMES = {
  "incari.wasm-runtime.js": "ruian.wasm-runtime.js",
  "incari-fast.wasm": "ruian-fast.wasm",
  "mesher.wasm": "mesher.wasm",
};

const sha256 = (buffer) => createHash("sha256").update(buffer).digest("hex");

async function download(path, expected) {
  const response = await fetch(SOURCE + path);
  if (!response.ok) throw new Error(`${path}: HTTP ${response.status}`);
  const bytes = Buffer.from(await response.arrayBuffer());
  const actual = sha256(bytes);
  if (expected && actual !== expected) {
    throw new Error(`${path}: sha256 ${actual}, manifest said ${expected}`);
  }
  return bytes;
}

const IDENT = /[A-Za-z0-9_$]/;

/** Same rules as tools/rebrand.py: display strings only, never identifiers or the GPL notice. */
function rebrandWasm(data) {
  const at = (i) => (i >= 0 && i < data.length ? data[i] : 0);
  const code = (i) => IDENT.test(String.fromCharCode(at(i)));
  const licence = (pos) => {
    const from = Math.max(0, pos - 200);
    const window = data.subarray(from, pos + 200).toString("latin1");
    return /GPL-3\.0|contributors|LICENSE/.test(window);
  };
  let patched = 0;
  let upper = 0;

  for (let pos = 0; pos + 6 <= data.length; ) {
    if (data.toString("latin1", pos, pos + 6) !== "Incari") {
      pos += 1;
      continue;
    }
    if (code(pos - 1) || code(pos + 6) || licence(pos)) {
      pos += 6;
      continue;
    }
    const next = String.fromCharCode(at(pos + 6));
    if (data.toString("latin1", pos + 6, pos + 8) === "'s") {
      data.write("Ruian's ", pos, "latin1"); // 8 bytes either way
      pos += 8;
    } else if (".:,]".includes(next)) {
      data.write(`Ruian${next} `, pos, "latin1"); // keep the punctuation tight
      pos += 7;
    } else {
      data.write("Ruian ", pos, "latin1");
      pos += 6;
    }
    patched += 1;
  }

  for (let pos = 0; pos + 6 <= data.length; ) {
    if (data.toString("latin1", pos, pos + 6) !== "INCARI") {
      pos += 1;
      continue;
    }
    if (code(pos - 1) || code(pos + 6) || licence(pos)) {
      pos += 6;
      continue;
    }
    data.write("RUIAN ", pos, "latin1");
    upper += 1;
    pos += 6;
  }
  return { patched, upper };
}

/** The ZH table lives in ruian-patch.js, between the generator's markers. */
async function readZhTable() {
  const source = await readFile(join(ROOT, "ruian-patch.js"), "utf8");
  const start = source.indexOf("var ZH = [");
  const end = source.indexOf("];", start);
  if (start < 0 || end < 0) throw new Error("ruian-patch.js carries no ZH table");
  const body = source.slice(start + "var ZH = ".length, end + 1).replace(/,\s*\]$/, "]");
  return Function(`"use strict"; return ${body};`)();
}

/**
 * Rewrites each matching pool record to a same-byte-length Chinese string, the
 * trailing spaces as pad. The pool's length byte counts characters, so it
 * becomes the replacement's length while the byte count stays put and every
 * later record keeps its offset.
 */
function applyZh(data, table) {
  const encoder = new TextEncoder();
  const items = table.map(([english, chinese, pad]) => {
    const en = encoder.encode(english);
    return { en, zh: encoder.encode(chinese), pad, chars: pad + [...chinese].length };
  });
  const buckets = new Map();
  for (const item of items) {
    const first = item.en[0];
    if (!buckets.has(first)) buckets.set(first, []);
    buckets.get(first).push(item);
  }
  let hits = 0;
  for (let i = 1; i < data.length; i += 1) {
    const list = buckets.get(data[i]);
    if (list === undefined) continue;
    for (const item of list) {
      const n = item.en.length;
      if (data[i - 1] !== n || i + n > data.length) continue;
      let same = true;
      for (let j = 1; j < n; j += 1) {
        if (data[i + j] !== item.en[j]) {
          same = false;
          break;
        }
      }
      if (!same) continue;
      data.set(item.zh, i);
      data.fill(0x20, i + item.zh.length, i + item.zh.length + item.pad);
      data[i - 1] = item.chars;
      hits += 1;
      break;
    }
  }
  return hits;
}

async function main() {
  const current = JSON.parse(await readFile(join(ROOT, "build.json"), "utf8"));
  const upstream = JSON.parse(await download("build.json").then((b) => b.toString("utf8")));
  console.log(`upstream ${upstream.id.slice(0, 12)} · game ${upstream.game} · ${upstream.files.length} files`);
  if (upstream.game !== current.game) {
    console.log(`note: game moved ${current.game} -> ${upstream.game}; ruian.pack may need a matching pass`);
  }

  const listed = new Map(upstream.files.map((file) => [file.path, file]));
  const wanted = [
    upstream.fast.runtime,
    upstream.fast.module,
    upstream.programs.mesher.runtime,
    upstream.programs.mesher.module,
  ];

  const output = [];
  let fast = null;
  for (const path of wanted) {
    const entry = listed.get(path);
    if (entry === undefined) throw new Error(`build.json does not list ${path}`);
    const bytes = await download(path, entry.sha256);
    const name = NAMES[path] ?? path;
    if (path === upstream.fast.module) fast = bytes;
    output.push({ name, bytes });
    console.log(`  ${path} -> ${name} (${bytes.length} bytes)`);
  }

  if (fast === null) throw new Error("the Fast module is missing");
  const rebranded = rebrandWasm(fast);
  const table = await readZhTable();
  const hits = applyZh(fast, table);
  console.log(
    `wasm: ${rebranded.patched} "Incari" + ${rebranded.upper} "INCARI" renamed, ` +
      `chinese strings ${hits}/${table.length}`,
  );
  if (checkOnly) return;

  await mkdir(outDir, { recursive: true });
  const files = [];
  for (const { name, bytes } of output) {
    await writeFile(join(outDir, name), bytes);
    files.push({ path: name, size: bytes.length, sha256: sha256(bytes) });
  }

  const packEntry = current.files.find((file) => file.path === current.pack);
  if (packEntry === undefined) throw new Error(`build.json has no entry for ${current.pack}`);
  files.push(packEntry);

  const id = sha256(Buffer.from(files.map((file) => `${file.path}:${file.sha256}`).join("\n")));
  const manifest = {
    format: 2,
    id,
    game: upstream.game,
    release: true,
    fast: { runtime: NAMES[upstream.fast.runtime], module: NAMES[upstream.fast.module] },
    programs: {
      mesher: {
        runtime: NAMES[upstream.programs.mesher.runtime] ?? upstream.programs.mesher.runtime,
        module: NAMES[upstream.programs.mesher.module] ?? upstream.programs.mesher.module,
      },
    },
    pack: current.pack,
    files,
  };
  await writeFile(join(outDir, "build.json"), JSON.stringify(manifest, null, 2) + "\n");
  console.log(`build.json: id ${id.slice(0, 12)}, ${files.length} files`);
}

await main();
