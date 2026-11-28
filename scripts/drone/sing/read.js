// drone/sing/read.js: rep, favor, invites and the aug queue in one child (`read`).
// With SF4 this is the brain's rep source: one exec for every faction.
// Without SF4 the screen lobe's Factions-page sweep fills the same shape.
// Gotchas: the API cannot list joined factions (getPlayer is the brain's), so names come
// from `names`; "factions" in `what` adds every invitation.
// A name the game does not know throws: it is skipped and named in `why`, not fatal.
// "work" is read live.
// RAM: 1.6 + 10.6 x m (checkFactionInvitations 3, getFactionRep 1, getFactionFavor 1,
// getOwnedAugmentations 5, getCurrentWork 0.5, isFocused 0.1). Table 1.6 + 10.6.
// Args: jobId json {what: [...], names?: [...]}. done.data {result: {}, readings}.

import { sendDone, oneWord } from "/core/ports.js";
import { messageOrError as errorMessage } from "/core/helpers.js";

const WHO = "drone:sing-read";

/** The value itself, or null when it is empty (undefined, null, "", 0, NaN or false). */
function valueOrNullIfFalsy(value) {
  if (value) {
    return value;
  }
  return null;
}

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
  if (!job || !Array.isArray(job.what)) {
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
  const what = job.what.map(String);
  let askedNames = [];
  if (Array.isArray(job.names)) {
    askedNames = job.names.map(String);
  }
  const asked = new Set(askedNames);
  const singApi = ns.singularity;
  const readings = {
    at: Date.now(),
    factions: null,
    queue: null,
    work: null,
  };
  try {
    let invites = [];
    if (what.includes("factions")) {
      invites = singApi.checkFactionInvitations().map(String);
    }
    const bad = [];
    if (asked.size || invites.length) {
      readings.factions = [];
      for (const name of new Set([...asked, ...invites])) {
        try {
          const rep = Number(singApi.getFactionRep(name));
          const favor = Number(singApi.getFactionFavor(name));
          readings.factions.push({
            name,
            rep,
            favor,
            joined: null,
            invited: invites.includes(name),
          });
        } catch {
          bad.push(name);
        }
      }
    }
    // work: the done of whoever started it files it, but a graft ends, a manual click, a stop
    // clears it; only a live reading sees that. Idle is {type: null}: a clear, not "unknown".
    if (what.includes("work")) {
      const currentWork = singApi.getCurrentWork();
      if (currentWork) {
        const type = String(currentWork.type);
        const faction = valueOrNullIfFalsy(currentWork.factionName);
        const company = valueOrNullIfFalsy(currentWork.companyName);
        const crime = valueOrNullIfFalsy(currentWork.crimeType);
        const augmentation = valueOrNullIfFalsy(currentWork.augmentation);
        const target = valueOrNullIfFalsy(currentWork.classType);
        const venue = valueOrNullIfFalsy(currentWork.location);
        const focused = singApi.isFocused() === true;
        const workType = valueOrNullIfFalsy(currentWork.factionWorkType); // hacking | field | security
        let cycles = Number(currentWork.cyclesWorked); // a graft's time left (core/formulas.js graftLeftS)
        if (!cycles) {
          cycles = 0;
        }
        readings.work = {
          type,
          faction,
          company,
          crime,
          augmentation,
          target,
          venue,
          focused,
          workType,
          cycles,
        };
      } else {
        readings.work = { type: null };
      }
    }
    if (what.includes("queue")) {
      const installed = singApi.getOwnedAugmentations(false);
      readings.queue = singApi.getOwnedAugmentations(true).slice(installed.length);
    }
    let factionCount = 0;
    if (readings.factions) {
      factionCount = readings.factions.length;
    }
    let why = `factions=${factionCount}`;
    if (readings.queue) {
      why += ` queue=${readings.queue.length}`;
    }
    if (bad.length) {
      why += ` bad=${oneWord(bad.join(","))}`;
    }
    await sendDone(
      ns,
      WHO,
      id,
      true,
      why,
      { result: {}, readings },
    );
  } catch (err) {
    await sendDone(
      ns,
      WHO,
      id,
      false,
      `threw=${oneWord(errorMessage(err))}`,
      { result: {}, readings },
    );
  }
}
