// worker/xph.js: hack forever for hacking exp on a reseeded prey (plan/hgw/hackloop.js); exits when its
// generation changes. 1.7 GB (base 1.6, hack 0.1). A hack pays the full exp unless it drains $0 (NetscriptHelpers.tsx:585):
// 1-thread grows (worker/xpg.js) refill the prey between landings, and one loop a prey, so no two loops race for its money.
// Args (target, gen, port, id): as worker/xp.js. No imports.

/** @param {NS} ns */
export async function main(ns) {
  const target = String(ns.args[0]);
  const generationArg = ns.args[1];
  let generation = "";
  if (generationArg !== undefined && generationArg !== null) {
    generation = String(generationArg);
  }
  let port = Number(ns.args[2]);
  if (!port) {
    port = 0;
  }
  for (;;) {
    if (port > 0) {
      const portText = ns.port.peek(port);
      let liveGeneration = undefined;
      if (typeof portText === "string" && portText !== "NULL PORT DATA") {
        try {
          liveGeneration = JSON.parse(portText)["xp"];
        } catch {
          liveGeneration = undefined;
        }
      }
      if (liveGeneration !== undefined && String(liveGeneration) !== generation) {
        return;
      }
    }
    await ns.hack(target);
  }
}
