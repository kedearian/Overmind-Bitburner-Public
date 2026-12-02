// worker/xpg.js: grow forever on a full, min-security server for hacking exp; exits when its generation
// changes. 1.75 GB. Grow pays the whole exp (NetscriptFunctions.ts grow) in 0.8 of the weaken time, and on
// a full server it moves no money, so it fortifies nothing (ServerHelpers.ts processSingleServerGrowth):
// 1.25x the weaken loop's exp per GB-second. A separate file: grow in worker/xp.js would bill every weaken
// thread 0.15 GB more. Args as worker/xp.js (target, gen, port; HGW_SPARE's `xp` generation). No imports.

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
  // a hack loop's hold or reseed (lobe/hgw/hackloop.js): a spread start, so the loops land apart
  if (Number(ns.args[4]) > 0) {
    await ns.sleep(Number(ns.args[4]));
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
    await ns.grow(target);
  }
}
