// drone/sing/work.js: start faction work (the `work` verb).
// The brain says where and how hard.
// Gotchas: a running graft is never started over (a cancelled graft refunds nothing):
// getCurrentWork is asked first, live. workForFaction answers false when the faction does
// not offer that type or we have not joined.
// RAM: 1.6 + 3.5 x m (workForFaction 3, getCurrentWork 0.5). Table 1.6 + 3.5.
// Args: jobId json {faction, type, focus}.
// done.data {result: {doing: {kind, target, type}, focus}}.

import { sendDone, oneWord } from "/core/ports.js";
import { messageOrError as errorMessage } from "/core/helpers.js";

const WHO = "drone:sing-work";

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
  let faction = "";
  if (job && typeof job.faction === "string") {
    faction = job.faction;
  }
  if (!faction) {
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
    let type = "hacking";
    if (typeof job.type === "string" && job.type) {
      type = job.type;
    }
    const focus = job.focus === true;
    // Unfocused earns 0.8 of the rate but leaves the screen free for the other hands.
    const ok = ns.singularity.workForFaction(faction, type, focus) === true;
    let result;
    let why;
    if (ok) {
      result = { doing: { kind: "faction", target: faction, type }, focus };
      why = `faction=${oneWord(faction)} type=${oneWord(type)}`;
    } else {
      result = { doing: null, focus: false };
      why = `refused=workForFaction faction=${oneWord(faction)} type=${oneWord(type)}`;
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
