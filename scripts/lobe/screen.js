// lobe/screen.js: our hands on the page: settings, travel, joins, reads, the 4S page read, aug buys, donations, shops,
// home upgrades, backdoors, the install and the breach, and the long jobs: work, class, crime,
// infiltration and the casino. 3.20 GB: base 1.6 + getMoneySources 1.0 (casino counter) + getPlayer 0.5
// (the infiltration pick) + getServerMoneyAvailable 0.1 (cash). The brain sends one job at a time.
// Gotchas: no exec, no ns.singularity (the brain runs every sing child).

import { screenMain, runJob as hostRun, mergeConfig, makeContext } from "/lobe/screen/host.js";
import { attemptOr } from "/lobe/screen/dom-core.js";
import { doSettings, doTravel, doJoin, doRead, doStockPage, doWork, doClass, doCrime } from "/lobe/screen/player.js";
import { doBuyAugs, doDonate, doShop, doHomeUpgrade, doBackdoor, doInstall, doBreach, doCorpRestart } from "/lobe/screen/shop.js";
import { doCasino } from "/lobe/screen/casino.js";
import { infiltrate } from "/lobe/screen/infil.js";
import { doExploits } from "/lobe/screen/exploits.js";

export { mergeConfig, makeContext };

/** This lobe's verbs. Keys are plain keys (free); looked up by bracket only. */
export const VERBS = {
  settings: doSettings,
  travel: doTravel,
  join: doJoin,
  read: doRead,
  stockPage: doStockPage,
  buyAugs: doBuyAugs,
  donate: doDonate,
  shop: doShop,
  homeUpgrade: doHomeUpgrade,
  backdoor: doBackdoor,
  install: doInstall,
  breach: doBreach,
  exploits: doExploits, // the Eye's SF -1 click only (brain/exploits.js)
  corpRestart: doCorpRestart, // the corp plan's refound (switch corpPlan.refound)
  work: doWork,
  class: doClass,
  crime: doCrime,
  casino: doCasino,
  infiltrate,
};

/** Run one job on any verb: {ok, why, data}. Never throws. */
export function runJob(io, job, cfg, hooks = {}, verbs = VERBS) {
  return hostRun(
    io,
    job,
    cfg,
    hooks,
    verbs
  );
}

/** The io main hands the host: every reader a verb uses. */
export function makeScreenIo(ns) {
  return {
    wait: (ms) => {
      return ns.asleep(ms);
    },
    cash: () => {
      return attemptOr(() => ns.getServerMoneyAvailable("home"), null);
    },
    casinoWon: () => {
      return attemptOr(() => Number(ns.getMoneySources().sinceInstall.casino), null);
    },
    // the infiltration pick's stats, city, cash and factions (plan/infil/targets.js factsOf)
    player: () => {
      return attemptOr(() => ns.getPlayer(), null);
    },
  };
}

/** @param {NS} ns */
export async function main(ns) {
  await screenMain(
    ns,
    "screen",
    VERBS,
    makeScreenIo(ns)
  );
}
