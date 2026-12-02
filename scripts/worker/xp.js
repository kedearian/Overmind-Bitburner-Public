// worker/xp.js: weaken forever for hacking exp; exits when its generation changes. 1.75 GB.
// Weaken pays exp on baseDifficulty (Hacking.ts:30-37), so it never shrinks its own pay,
// and only lowers security, which no prey minds. One fat process spends leftover GB
// without eating the process budget. Args (target, gen, port): HGW_SPARE holds the JSON
// text {formatVersion, xp, share, charge}; a different `xp` means "give the RAM back". Missing or junk
// port = keep going (an install or a fresh lobe clears it). No imports: every 0.05 GB here
// is billed per thread.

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
    await ns.weaken(target);
  }
}
