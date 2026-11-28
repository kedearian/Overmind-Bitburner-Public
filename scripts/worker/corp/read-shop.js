// worker/corp/read-shop.js: reads what's been bought: upgrade levels, unlocks, research.
// 31.60 GB (getUpgradeLevel, hasUnlock, hasResearched at 10 GB each). Runs every few minutes
// and after a purchase: nothing here changes on its own. No price calls: every cost is a
// formula in plan/corp, which saves four 10 GB reads.
// Args: id, JSON [[upgrade...], [unlock...], [[division, [research...]], ...]].
// Answers once on CORP_REPLY: done data {upgrades: {name: level}, unlocks: {name: bool},
// researched: {division: {name: bool}}}; ok false + why on a throw.

import { sendReply } from "/core/ports.js";
import { errorText, valueOrIfMissing } from "/core/helpers.js";

const FROM = "worker:corp-read-shop";

/** The list when it is an array, else an empty list. */
function listOrEmpty(value) {
  if (Array.isArray(value)) {
    return value;
  }
  return [];
}

/** @param {NS} ns */
export async function main(ns) {
  const id = String(valueOrIfMissing(ns.args[0], ""));
  let args = [];
  try {
    args = JSON.parse(String(valueOrIfMissing(ns.args[1], "[]")));
  } catch {
    args = [];
  }
  if (!Array.isArray(args)) {
    args = [];
  }
  try {
    const upgradeNames = listOrEmpty(args[0]);
    const unlockNames = listOrEmpty(args[1]);
    const divisions = listOrEmpty(args[2]);
    const upgrades = {};
    for (const name of upgradeNames) {
      upgrades[name] = ns.corporation.getUpgradeLevel(name);
    }
    const unlocks = {};
    for (const name of unlockNames) {
      unlocks[name] = ns.corporation.hasUnlock(name);
    }
    const researched = {};
    for (const entry of divisions) {
      const division = String(entry[0]);
      const names = listOrEmpty(entry[1]);
      const here = {};
      for (const name of names) {
        try {
          here[name] = ns.corporation.hasResearched(division, name);
        } catch {
          // not in this industry's research tree
        }
      }
      researched[division] = here;
    }
    await sendReply(
      ns,
      FROM,
      id,
      true,
      "",
      { upgrades, unlocks, researched },
    );
  } catch (err) {
    await sendReply(
      ns,
      FROM,
      id,
      false,
      errorText(err),
      null,
    );
  }
}
