// drone/blade-join.js: one Bladeburner join per run, nothing else. Args: jobId, JSON {what}:
// "division" (default) joins the division, "faction" joins the Bladeburners faction (rank 25 and
// up; the game answers false under it). done.data {what, joined}. 9.6 GB: base + the two join calls
// at 4 each (both names are billed whichever runs) + sendDone's self 0.05; inBladeburner is free.
// The brain decides a join and this drone presses it; the 78 GB lobe joins nothing.
// A refusal is normal: stats short, rank short, or BladeburnerRank 0.
// Gotcha: the namespace throws without BN6/7 or SF6/7, and the faction getter throws for a
// non-member; both are refusals (why "noApi" / "notMember").

import { sendDone } from "/core/ports.js";

/** @param {NS} ns */
export async function main(ns) {
  ns.disableLog("ALL");
  const id = ns.args[0];
  let what = "division";
  try {
    let requestText = ns.args[1];
    if (!requestText) {
      requestText = "{}";
    }
    const request = JSON.parse(String(requestText));
    if (request.what) {
      what = String(request.what);
    } else {
      what = "division";
    }
  } catch {
    // an empty arg is the division
  }
  let joined = false;
  let why = "";
  try {
    const bladeApi = ns.bladeburner;
    const member = bladeApi.inBladeburner() === true;
    if (what === "faction") {
      if (!member) {
        why = "notMember";
      } else {
        joined = bladeApi.joinBladeburnerFaction() === true;
        if (joined) {
          why = "joined";
        } else {
          why = "refused";
        }
      }
    } else if (member) {
      joined = true;
      why = "already";
    } else {
      joined = bladeApi.joinBladeburnerDivision() === true;
      if (joined) {
        why = "joined";
      } else {
        why = "refused";
      }
    }
  } catch {
    why = "noApi";
  }
  await sendDone(
    ns,
    "drone:blade-join",
    id,
    joined,
    why,
    { what, joined },
  );
}
