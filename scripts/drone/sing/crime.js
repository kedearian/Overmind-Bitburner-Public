// drone/sing/crime.js: commit one crime; CrimeWork repeats it on its own (the `crime` verb).
// Used for the never-idle work slot, karma for a gang, and the kill count for some doors.
// Gotchas: commitCrime answers the crime's length in ms, 0 when refused, and throws on a
// name that is not a CrimeType value ("Rob Store", not "Rob store"). getCrimeChance and
// getCrimeStats are never named here (10 x m more): the brain picks the crime. A running
// graft is never started over. Unfocused pays 0.8 of money, exp and karma.
// RAM: 1.6 + 5.5 x m (commitCrime 5, getCurrentWork 0.5). Table 1.6 + 5.5.
// Args: jobId json {name, focus}.
// done.data {result: {doing: {kind: "crime", target: name, type: name}, ms}}.

import { sendDone, oneWord } from "/core/ports.js";
import { messageOrError as errorMessage } from "/core/helpers.js";

const WHO = "drone:sing-crime";

/** @param {NS} ns */
export async function main(ns) {
  ns.disableLog("ALL");
  const id = ns.args[0];
  let job = null;
  try {
    job = JSON.parse(String(ns.args[1]));
  } catch {
    job = null;
  }
  let name = "";
  if (job && typeof job.name === "string") {
    name = job.name;
  }
  if (!name) {
    await sendDone(
      ns,
      WHO,
      id,
      false,
      "badArgs",
      null,
    );
    return;
  }
  try {
    const currentWork = ns.singularity.getCurrentWork();
    if (currentWork && String(currentWork.type) === "GRAFTING") {
      let graftName = "?";
      if (currentWork.augmentation) {
        graftName = currentWork.augmentation;
      }
      await sendDone(
        ns,
        WHO,
        id,
        false,
        `grafting=${oneWord(String(graftName))}`,
        null,
      );
      return;
    }
    let ms = Number(ns.singularity.commitCrime(name, job.focus === true));
    if (!ms) {
      ms = 0;
    }
    const ok = ms > 0;
    // Zero ms: something the game will not interrupt holds the slot. The brain looks.
    let doing = null;
    if (ok) {
      doing = { kind: "crime", target: name, type: name };
    }
    const result = { doing, ms };
    let why;
    if (ok) {
      why = `crime=${oneWord(name)} ms=${Math.round(ms)}`;
    } else {
      why = `refused=commitCrime crime=${oneWord(name)}`;
    }
    await sendDone(
      ns,
      WHO,
      id,
      ok,
      why,
      { result },
    );
  } catch (err) {
    await sendDone(
      ns,
      WHO,
      id,
      false,
      `threw=${oneWord(errorMessage(err))}`,
      null,
    );
  }
}
