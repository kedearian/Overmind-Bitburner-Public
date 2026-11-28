// drone/sing/home.js: buy home RAM or core steps under a cost cap (the `homeUpgrade` verb).
// The brain sets the steps and the budget.
// Gotchas: the brain prices each step (core/formulas homeRamPrice/homeCorePrice, the game's
// own formulas) and sends them in `prices`; the burst stops before spent + next passes
// maxCost (a spend-so-far test overshoots one step, $7.5b+ on cores). No price read
// here: getUpgradeHome*Cost would add 3 x m GB over the table. Each upgrade call buys one
// step and answers false on short cash or at the RAM cap. `cores` is null (getServer only).
// RAM: 1.65 + 6 x m (upgradeHomeRam 3, upgradeHomeCores 3, getServerMaxRam 0.05).
// Args: jobId json {kind: "ram"|"cores", steps, maxCost, prices: [step 1, step 2, ...]}. done.data {result: {bought, spent, homeGb, cores}}.

import { sendDone, oneWord } from "/core/ports.js";
import { messageOrError as errorMessage } from "/core/helpers.js";

const WHO = "drone:sing-home";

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
  let kind = "";
  if (job && (job.kind === "ram" || job.kind === "cores")) {
    kind = job.kind;
  }
  if (!kind) {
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
  let stepsNumber = Number(job.steps);
  if (!stepsNumber) {
    stepsNumber = 0;
  }
  const steps = Math.max(0, Math.floor(stepsNumber));
  let maxCostNumber = Number(job.maxCost);
  if (!maxCostNumber) {
    maxCostNumber = 0;
  }
  const maxCost = Math.max(0, maxCostNumber);
  let prices = [];
  if (Array.isArray(job.prices)) {
    prices = job.prices;
  }
  const singApi = ns.singularity;
  const result = {
    bought: 0,
    spent: 0,
    homeGb: null,
    cores: null,
  };
  let stop = "steps";
  try {
    while (result.bought < steps) {
      const price = Number(prices[result.bought]);
      if (!(price > 0)) {
        stop = "noPrice";
        break;
      }
      if (result.spent + price > maxCost) {
        stop = `maxCost next=${Math.round(price)}`;
        break;
      }
      let upgraded;
      if (kind === "ram") {
        upgraded = singApi.upgradeHomeRam() === true;
      } else {
        upgraded = singApi.upgradeHomeCores() === true;
      }
      if (!upgraded) {
        if (kind === "ram") {
          stop = "refused=upgradeHomeRam";
        } else {
          stop = "refused=upgradeHomeCores";
        }
        break;
      }
      result.bought += 1;
      result.spent += price;
    }
    // Read back, not projected: the next plan is made against what the game holds.
    result.homeGb = ns.getServerMaxRam("home");
    let ok = true;
    if (!(result.bought > 0) && stop.startsWith("refused")) {
      ok = false;
    }
    await sendDone(
      ns,
      WHO,
      id,
      ok,
      `kind=${kind} bought=${result.bought}/${steps} stop=${stop}`,
      { result },
    );
  } catch (err) {
    await sendDone(
      ns,
      WHO,
      id,
      false,
      `threw=${oneWord(errorMessage(err))}`,
      { result },
    );
  }
}
