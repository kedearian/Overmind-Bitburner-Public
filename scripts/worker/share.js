// worker/share.js: share forever for faction rep; exits when its generation changes. 4.00 GB.
// Bonus = 1 + ln(threads)/25 for ShareBonusTime 10 s (Share.ts:8, 43-49), faction work only:
// the brain lends it only while a faction is farmed. Args (target, gen, port): target is
// ignored (one arg list for both spare kinds); HGW_SPARE holds {formatVersion, xp, share, charge} as
// JSON text, a different `share` means release. Missing port = keep going. No imports.

/** @param {NS} ns */
export async function main(ns) {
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
          liveGeneration = JSON.parse(portText)["share"];
        } catch {
          liveGeneration = undefined;
        }
      }
      if (liveGeneration !== undefined && String(liveGeneration) !== generation) {
        return;
      }
    }
    await ns.share();
  }
}
