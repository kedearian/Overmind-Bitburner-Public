// core/state.js: the state index and the brain's files under state/. 0 GB.
// One index, one block per line, each block stamped {formatVersion, at, epoch, node} and scoped,
// so `grep '^"install"' state/os-index.txt` shows one block whole.
// Rule: missing, unparsable or wrong `formatVersion` reads null (unknown), never {} or [].
// Gotchas: only the brain writes here; writes are whole-file with no await in between.

export const INDEX_VERSION = 1;
export const INDEX_FILE = "state/os-index.txt";
export const MAX_BLOCK_BYTES = 8192;
export const MAX_INDEX_BYTES = 65536;

// One row per block name: its scope and the schema version the code knows.
export const BLOCK_SCOPES = {
  mode: { scope: "forever", formatVersion: 1 },
  switches: { scope: "forever", formatVersion: 1 },
  won: { scope: "forever", formatVersion: 1 }, // the BONEYARD's won nodes [[node, start, wonAt, playedH, null, true]], the newest 40
  feats: { scope: "node", formatVersion: 1 }, // the Eye's trophies: {key: [playedH, at]}, the BOUGHT rows, the home cores
  lobes: { scope: "install", formatVersion: 1 },
  jobs: { scope: "install", formatVersion: 1 },
  sequence: { scope: "install", formatVersion: 1 },
  badContracts: { scope: "install", formatVersion: 1 }, // the contracts never sent again: ["host:file"], each one answered wrong or with no solver
};

/** {value, why}: why is "" on success, else missing | parse | version. */
export function readJsonWithReason(ns, path, wantV = null) {
  let raw = "";
  try {
    raw = ns.read(path);
  } catch {
    raw = "";
  }
  if (!raw || !String(raw).trim()) {
    return { value: null, why: "missing" };
  }
  let value;
  try {
    value = JSON.parse(raw);
  } catch {
    return { value: null, why: "parse" };
  }
  if (wantV !== null && (!value || value.formatVersion !== wantV)) {
    return { value: null, why: "version" };
  }
  return { value, why: "" };
}

/** Parsed JSON or null (missing, parse, wrong `formatVersion` when wantV is given). */
export function readJson(ns, path, wantV = null) {
  return readJsonWithReason(ns, path, wantV).value;
}

export function writeJson(ns, path, value) {
  ns.write(path, JSON.stringify(value), "w");
}

/** Append lines to a text ring, keeping the last `max`. One read and one write. */
export function appendRing(ns, path, lines, max) {
  if (!lines || !lines.length) {
    return 0;
  }
  let oldText = "";
  try {
    oldText = ns.read(path);
    if (!oldText) {
      oldText = "";
    }
  } catch {
    oldText = "";
  }
  let allLines = [];
  if (oldText) {
    allLines = String(oldText).split("\n").filter((line) => line !== "");
  }
  for (const line of lines) {
    allLines.push(String(line).replace(/\n/g, " "));
  }
  const keptLines = allLines.slice(-max);
  ns.write(path, keptLines.join("\n") + "\n", "w");
  return keptLines.length;
}

/** A fresh index for the current boot/epoch/node. */
export function newIndex(ctx = {}) {
  let at = ctx.at;
  if (!at) {
    at = 0;
  }
  let boot = ctx.boot;
  if (!boot) {
    boot = 0;
  }
  let epoch = ctx.epoch;
  if (!epoch) {
    epoch = 0;
  }
  let node = ctx.node;
  if (!node) {
    node = null;
  }
  let nodeStart = ctx.nodeStart;
  if (nodeStart === null || nodeStart === undefined) {
    nodeStart = null;
  }
  return {
    formatVersion: INDEX_VERSION,
    at,
    boot,
    epoch,
    node,
    nodeStart,
    pass: 0,
    blocks: {},
  };
}

/** The index or null. The header is the last writer's; set boot/epoch/node before getBlock. */
export function readIndex(ns, path = INDEX_FILE) {
  const index = readJson(ns, path, INDEX_VERSION);
  if (!index || typeof index.blocks !== "object" || index.blocks === null) {
    return null;
  }
  return index;
}

/** Why a block reads null now, or "" when it is good. */
export function blockProblem(index, name, wantV = null) {
  const row = BLOCK_SCOPES[name];
  if (!index || !index.blocks) {
    return "noIndex";
  }
  if (!row) {
    return "noScope";
  }
  const block = index.blocks[name];
  if (!block || typeof block !== "object") {
    return "missing";
  }
  let expectedV = wantV;
  if (wantV === null) {
    expectedV = row.formatVersion;
  }
  if (block.formatVersion !== expectedV) {
    return "version";
  }
  if (row.scope === "node" && String(block.node) !== String(index.node)) {
    return "node";
  }
  if (row.scope === "install" && Number(block.epoch) !== Number(index.epoch)) {
    return "epoch";
  }
  return "";
}

/** The block's data with scope and `formatVersion` applied, or null. `now` is for callers' ages. */
export function getBlock(index, name, now = 0, wantV = null) {
  if (blockProblem(index, name, wantV)) {
    return null;
  }
  return index.blocks[name].data;
}

/** Every refusal lands in index.refused {name: why} (not written) until the name stores again. `first`: the name was not
 * refused already, so the caller logs it once, not every pass. */
function refuseBlock(index, name, why) {
  const first = !(index.refused && name in index.refused);
  let refusedSoFar = index.refused;
  if (!refusedSoFar) {
    refusedSoFar = {};
  }
  index.refused = { ...refusedSoFar, [name]: why };
  return { ok: false, why, first };
}

/** Stamp and store a block. {ok, why}: an unknown name or a block over 8 KB is refused whole. */
export function setBlock(index, name, version, data, ctx = {}) {
  if (!BLOCK_SCOPES[name]) {
    return refuseBlock(index, name, `noScope:${name}`);
  }
  let at = ctx.at;
  if (!at) {
    at = Date.now();
  }
  let epoch = index.epoch;
  if (ctx.epoch !== undefined) {
    epoch = ctx.epoch;
  }
  let node = index.node;
  if (ctx.node !== undefined) {
    node = ctx.node;
  }
  let boot = index.boot;
  if (ctx.boot !== undefined) {
    boot = ctx.boot;
  }
  const block = {
    formatVersion: version,
    at,
    epoch,
    node,
    boot,
    data,
  };
  const size = JSON.stringify(block).length;
  if (size > MAX_BLOCK_BYTES) {
    return refuseBlock(index, name, `size:${name}=${size}`);
  }
  index.blocks[name] = block;
  if (index.refused) {
    delete index.refused[name];
  }
  return { ok: true, why: "" };
}

/** Remove every block of a scope (install / node change), and any block no BLOCK_SCOPES row names. Returns the names dropped. */
export function dropScope(index, scope) {
  const gone = [];
  for (const name of Object.keys(index.blocks)) {
    if (!BLOCK_SCOPES[name] || BLOCK_SCOPES[name].scope === scope) {
      delete index.blocks[name];
      gone.push(name);
    }
  }
  return gone;
}

/** The index text: header on line 1, then one block per line. */
export function indexText(index) {
  const header = {
    formatVersion: index.formatVersion,
    at: index.at,
    boot: index.boot,
    epoch: index.epoch,
    node: index.node,
  };
  let nodeStart = index.nodeStart;
  if (nodeStart === null || nodeStart === undefined) {
    nodeStart = null;
  }
  header.nodeStart = nodeStart;
  header.pass = index.pass;
  let audit = index.audit;
  if (audit === null || audit === undefined) {
    audit = null;
  }
  header.audit = audit;
  const head = JSON.stringify(header);
  const names = Object.keys(index.blocks).sort();
  const rows = [];
  for (let i = 0; i < names.length; i++) {
    const blockName = names[i];
    let comma = "";
    if (i < names.length - 1) {
      comma = ",";
    }
    rows.push(`${JSON.stringify(blockName)}:${JSON.stringify(index.blocks[blockName])}${comma}`);
  }
  let lastNewline = "";
  if (rows.length) {
    lastNewline = "\n";
  }
  return `${head.slice(0, -1)},\n"blocks":{\n${rows.join("\n")}${lastNewline}}}\n`;
}

/**
 * Write when anything but the header `at` changed. `last` is the caller's memo {text};
 * returns {wrote, why}. An index over 64 KB is an error and is not written.
 */
export function writeIndex(ns, index, last = {}, path = INDEX_FILE) {
  const text = indexText(index);
  const key = text.replace(/^\{"formatVersion":\d+,"at":\d+,/, "{");
  if (last.key === key) {
    return { wrote: false, why: "same" };
  }
  if (text.length > MAX_INDEX_BYTES) {
    let refusedSoFar = index.refused;
    if (!refusedSoFar) {
      refusedSoFar = {};
    }
    index.refused = { ...refusedSoFar, index: `size=${text.length}` };
    return { wrote: false, why: `size=${text.length}` };
  }
  ns.write(path, text, "w");
  last.key = key;
  if (index.refused) {
    delete index.refused.index;
  }
  return { wrote: true, why: "" };
}
