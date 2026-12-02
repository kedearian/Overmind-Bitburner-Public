// worker/charge.js: charge the Stanek cells in turn forever; exits when its generation changes. 2.00 GB.
// Name: Commutator, the rotating switch that feeds each coil in turn: one block's current to every cell, round after round.
// Every call carries all of this run's threads x coreBonus (NetscriptFunctions/Stanek.ts:47-53), and a cell's
// effect reads the largest charge it ever got (StaneksGift.ts:33-39, formulas/effect.ts:3-12): one run cycling
// every cell gives each the whole block as its record, where a run per cell split it F ways. The count pays
// for it, F times slower, at a 0.07 power. Args (gen, port, json): json is {formatVersion: 1, cells: [{x, y}]};
// HGW_SPARE holds {formatVersion, xp, share, charge}, a different `charge` = release. A throw means the board moved
// (fragment gone): wait for the lobe's new generation. json.once: one pass over the cells, then exit.

/** @param {NS} ns */
export async function main(ns) {
  ns.disableLog("ALL");
  const generationArg = ns.args[0];
  let generation = "";
  if (generationArg !== undefined && generationArg !== null) {
    generation = String(generationArg);
  }
  let port = Number(ns.args[1]);
  if (!port) {
    port = 0;
  }
  let spec = {};
  try {
    const specArg = ns.args[2];
    let specText = "{}";
    if (specArg !== undefined && specArg !== null) {
      specText = String(specArg);
    }
    spec = JSON.parse(specText);
    if (!spec) {
      spec = {};
    }
  } catch {
    spec = {};
  }
  let cellList = [];
  if (Array.isArray(spec.cells)) {
    cellList = spec.cells;
  }
  // each cell as [x, y]; a cell with a coordinate that is not a finite number is dropped
  const ring = [];
  for (const cell of cellList) {
    let cellX;
    let cellY;
    if (cell) {
      cellX = Number(cell.x);
      cellY = Number(cell.y);
    } else {
      cellX = Number(cell);
      cellY = Number(cell);
    }
    if (Number.isFinite(cellX) && Number.isFinite(cellY)) {
      ring.push([cellX, cellY]);
    }
  }
  if (spec.formatVersion !== 1 || ring.length === 0) {
    return;
  }
  for (let i = 0; ; i = (i + 1) % ring.length) {
    if (port > 0) {
      const portText = ns.port.peek(port);
      let liveGeneration = undefined;
      if (typeof portText === "string" && portText !== "NULL PORT DATA") {
        try {
          liveGeneration = JSON.parse(portText)["charge"];
        } catch {
          liveGeneration = undefined;
        }
      }
      if (liveGeneration !== undefined && String(liveGeneration) !== generation) {
        return;
      }
    }
    try {
      await ns.stanek.chargeFragment(ring[i][0], ring[i][1]);
    } catch {
      await ns.asleep(1000);
    }
    // the burst: one call a cell sets every record
    if (spec.once && i === ring.length - 1) {
      return;
    }
  }
}
