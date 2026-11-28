// drone/sing/join.js: accept one faction invitation, the API path of `join`.
// The brain picks the faction; this only accepts the invitation.
// Gotchas: joinFaction answers false with no invitation (or a rival city faction already
// joined) and throws on a name the game does not know. One faction per exec: the brain's
// screen queue holds one job at a time, so a list would hide which knock failed.
// RAM: 1.6 + 3 x m (joinFaction 3; m = 16/4/1 by SF4). Table 1.6 + 3.
// Args: jobId json {faction}. done.data {result: {joined}}.

import { sendDone, oneWord } from "/core/ports.js";
import { messageOrError as errorMessage } from "/core/helpers.js";

const WHO = "drone:sing-join";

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
  let joined = false;
  try {
    joined = ns.singularity.joinFaction(faction) === true;
  } catch (err) {
    await sendDone(
      ns,
      WHO,
      id,
      false,
      `threw=${oneWord(errorMessage(err))}`,
      null,
    );
    return;
  }
  // No invite, no entry: the bouncer's answer goes straight back to the brain.
  let why;
  if (joined) {
    why = `faction=${oneWord(faction)}`;
  } else {
    why = `refused=joinFaction faction=${oneWord(faction)}`;
  }
  await sendDone(
    ns,
    WHO,
    id,
    joined,
    why,
    { result: { joined } },
  );
}
