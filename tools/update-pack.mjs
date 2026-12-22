// Rebuilds ruian.pack from the newest upstream pack, keeping Ruian's own files inside it.
//
// Upstream serves its whole pack as https://incariclient.org/play/incari.pack. Ours is that pack
// plus a few files of our own (the CJK font, the crystal textures, the title backdrop, the font
// registration and the pack's file listing). Carrying the whole old pack forward is what breaks a
// game update: the manifest, the ViaVersion registries and the sprite/shaders indexes are all
// version-bound, so a pack built for 26.3 throws on a 26.4.1 client while it loads textures.
//
// So: take upstream's pack for every entry, then put our files back on top. Our files are read
// from the pack already in this checkout — they are far too big to live as loose files in the repo
// (the font alone is 7 MB) and the API cannot take binaries of that size.
//
// Usage: node tools/update-pack.mjs [--out DIR] [--check]

import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { deflateRawSync, inflateRawSync } from "node:zlib";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SOURCE = "https://incariclient.org/play/";
const UPSTREAM_PACK = "incari.pack";

const argv = process.argv.slice(2);
const outDir = argv.includes("--out") ? resolve(argv[argv.indexOf("--out") + 1]) : ROOT;
const checkOnly = argv.includes("--check");

const BASE = "classpath/incari-pack/";

/** Files of ours that ride inside the pack and win over upstream's copy. */
const OURS = [
  `${BASE}assets/incari/font/default.json`,
  `${BASE}assets/incari/textures/gui/title_backdrop.png`,
  `${BASE}assets/incari/textures/gui/title_backdrop.txt`,
  `${BASE}assets/incari/font/ruian_cjk.ttf`,
  `${BASE}assets/incari/font/ruian_cjk.OFL.txt`,
  `${BASE}assets/incari/pack/textures/entity/end_crystal/end_crystal.png`,
  `${BASE}assets/incari/pack/textures/entity/end_crystal/end_crystal_beam.png`,
  `${BASE}assets/incari/pack/textures/item/end_crystal.png`,
];

/** The pack's own listing: our files have to be named there or the game never looks at them. */
const LISTING = `${BASE}files.txt`;
const LISTING_LINES = [
  "assets/incari/font/ruian_cjk.ttf",
  "assets/minecraft/textures/entity/end_crystal/end_crystal.png = assets/incari/pack/textures/entity/end_crystal/end_crystal.png",
  "assets/minecraft/textures/entity/end_crystal/end_crystal_beam.png = assets/incari/pack/textures/entity/end_crystal/end_crystal_beam.png",
  "assets/minecraft/textures/item/end_crystal.png = assets/incari/pack/textures/item/end_crystal.png",
];

const sha256 = (buffer) => createHash("sha256").update(buffer).digest("hex");

/** Minimal zip reader: enough for a pack whose entries are plain store/deflate. */
function readZip(buffer) {
  let eocd = -1;
  for (let i = buffer.length - 22; i >= 0 && i > buffer.length - 65557; i -= 1) {
    if (buffer.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error("not a zip: no end of central directory");
  const count = buffer.readUInt16LE(eocd + 10);
  let at = buffer.readUInt32LE(eocd + 16);
  const entries = [];
  for (let i = 0; i < count; i += 1) {
    if (buffer.readUInt32LE(at) !== 0x02014b50) throw new Error("not a zip: bad central directory");
    const method = buffer.readUInt16LE(at + 10);
    const crc = buffer.readUInt32LE(at + 16);
    const csize = buffer.readUInt32LE(at + 20);
    const usize = buffer.readUInt32LE(at + 24);
    const nameLength = buffer.readUInt16LE(at + 28);
    const extraLength = buffer.readUInt16LE(at + 30);
    const commentLength = buffer.readUInt16LE(at + 32);
    const localAt = buffer.readUInt32LE(at + 42);
    const name = buffer.toString("utf8", at + 46, at + 46 + nameLength);
    if (buffer.readUInt32LE(localAt) !== 0x04034b50) throw new Error(`not a zip: bad local header for ${name}`);
    const dataAt = localAt + 30 + buffer.readUInt16LE(localAt + 26) + buffer.readUInt16LE(localAt + 28);
    const raw = buffer.subarray(dataAt, dataAt + csize);
    let data;
    if (method === 0) data = Buffer.from(raw);
    else if (method === 8) data = inflateRawSync(raw);
    else throw new Error(`${name}: unsupported compression ${method}`);
    if (data.length !== usize) throw new Error(`${name}: ${data.length} bytes, header said ${usize}`);
    entries.push({ name, data, crc });
    at += 46 + nameLength + extraLength + commentLength;
  }
  return entries;
}

const CRC_TABLE = (() => {
  const table = new Int32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c;
  }
  return table;
})();

function crc32(buffer) {
  let c = -1;
  for (let i = 0; i < buffer.length; i += 1) c = CRC_TABLE[(c ^ buffer[i]) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}

/** Minimal zip writer: every entry deflated when that helps, in the order given. */
function writeZip(entries) {
  const parts = [];
  const central = [];
  let offset = 0;
  for (const { name, data } of entries) {
    const nameBytes = Buffer.from(name, "utf8");
    const crc = crc32(data);
    let payload = data;
    let method = 0;
    if (data.length > 0) {
      const deflated = deflateRawSync(data, { level: 9 });
      if (deflated.length < data.length) {
        payload = deflated;
        method = 8;
      }
    }
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6); // names are utf-8
    local.writeUInt16LE(method, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(payload.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    parts.push(local, nameBytes, payload);

    const header = Buffer.alloc(46);
    header.writeUInt32LE(0x02014b50, 0);
    header.writeUInt16LE(20, 4);
    header.writeUInt16LE(20, 6);
    header.writeUInt16LE(0x0800, 8);
    header.writeUInt16LE(method, 10);
    header.writeUInt32LE(crc, 16);
    header.writeUInt32LE(payload.length, 20);
    header.writeUInt32LE(data.length, 24);
    header.writeUInt16LE(nameBytes.length, 28);
    header.writeUInt32LE(offset, 42);
    central.push(header, nameBytes);

    offset += local.length + nameBytes.length + payload.length;
  }
  const centralBytes = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(centralBytes.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, centralBytes, end]);
}

async function download(path) {
  const response = await fetch(SOURCE + path);
  if (!response.ok) throw new Error(`${path}: HTTP ${response.status}`);
  return Buffer.from(await response.arrayBuffer());
}

async function main() {
  const build = JSON.parse(await readFile(join(ROOT, "build.json"), "utf8"));
  const mine = build.pack;
  const previous = readZip(await readFile(join(ROOT, mine)));
  const previousByName = new Map(previous.map((entry) => [entry.name, entry.data]));

  const upstreamRaw = await download(UPSTREAM_PACK);
  const upstream = readZip(upstreamRaw);
  const upstreamNames = new Set(upstream.map((entry) => entry.name));
  console.log(`upstream pack ${(upstreamRaw.length / 1048576).toFixed(2)} MB, ${upstream.length} entries`);

  const merged = upstream.map((entry) => ({ name: entry.name, data: entry.data }));
  const mergedByName = new Map(merged.map((entry) => [entry.name, entry]));

  let replaced = 0;
  let carried = 0;
  const missing = [];
  for (const name of OURS) {
    const data = previousByName.get(name);
    if (data === undefined) {
      missing.push(name);
      continue;
    }
    if (mergedByName.has(name)) {
      mergedByName.get(name).data = data;
      replaced += 1;
    } else {
      const entry = { name, data };
      merged.push(entry);
      mergedByName.set(name, entry);
      carried += 1;
    }
  }
  if (missing.length > 0) {
    console.log(`note: ${mine} does not hold ${missing.length} of our files, left as upstream's: ${missing.join(", ")}`);
  }

  const listingEntry = mergedByName.get(LISTING);
  if (listingEntry === undefined) throw new Error(`upstream pack has no ${LISTING}`);
  let listing = listingEntry.data.toString("utf8");
  const added = LISTING_LINES.filter((line) => !listing.includes(line.split(" ")[0]));
  if (added.length > 0) listing = `${listing.replace(/\n+$/, "")}\n${added.join("\n")}\n`;
  listingEntry.data = Buffer.from(listing, "utf8");

  const packJson = mergedByName.get("pack.json");
  if (packJson === undefined) throw new Error("upstream pack has no pack.json");
  const game = JSON.parse(packJson.data.toString("utf8")).game;
  console.log(`game ${game} · replaced ${replaced} · carried ${carried} · listing +${added.length}`);
  if (!upstreamNames.has(LISTING)) console.log("note: upstream moved its file listing");

  if (checkOnly) return;

  const bytes = writeZip(merged);
  await writeFile(join(outDir, mine), bytes);
  console.log(`${mine}: ${bytes.length} bytes, ${merged.length} entries, sha256 ${sha256(bytes).slice(0, 16)}`);

  const entry = build.files.find((file) => file.path === mine);
  if (entry === undefined) throw new Error(`build.json has no entry for ${mine}`);
  entry.size = bytes.length;
  entry.sha256 = sha256(bytes);
  build.id = sha256(Buffer.from(build.files.map((file) => `${file.path}:${file.sha256}`).join("\n")));
  await writeFile(join(ROOT, "build.json"), `${JSON.stringify(build, null, 2)}\n`);
  console.log(`build.json: id ${build.id.slice(0, 12)}`);
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
