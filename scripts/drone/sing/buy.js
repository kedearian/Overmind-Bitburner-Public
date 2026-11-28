// drone/sing/buy.js: donate, buy augs, read the queue back (`buyAugs` and `donate` verbs).
// The queue in the answer is read from the game, never from a record.
// Gotchas: donations go first, one can unlock a purchase in the same batch. Purchases run
// in the brain's order (dearest first) and stop at the first false: each queued aug lifts
// the next price 1.9x. getOwnedAugmentations(true) is installed then queued, so the queue
// is the tail past (false). Donate's `rep` is null: getFactionRep would add 1 x m (read.js).
// RAM: 1.6 + 15 x m (purchaseAugmentation 5, donateToFaction 5, getOwnedAugmentations 5; enableLog, getScriptLogs 0).
// Args: jobId json {faction, names, factions?, neurofluxUntilRefused?, donate?: {faction, amount}} or the
// donate verb's own {faction, amount}. factions[i] sells names[i] (faction when absent).
// done.data {result: {faction, bought, refused, queue, donated, rep}}.

import { sendDone, oneWord } from "/core/ports.js";
import { messageOrError as errorMessage } from "/core/helpers.js";

const WHO = "drone:sing-buy";
const NFG = "NeuroFlux Governor";
const NFG_CAP = 100; // levels per exec: a guard on a loop the game ends with its own false

/** @param {NS} ns */
export async function main(ns) {
  ns.disableLog("ALL");
  ns.enableLog("singularity.purchaseAugmentation"); // a refusal logs the game's reason (GAME Singularity.ts): 0 GB to read
  const id = ns.args[0];
  let job = null;
  try {
    job = JSON.parse(String(ns.args[1]));
  } catch {
    job = null;
  }
  if (!job || typeof job !== "object") {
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
  let names = [];
  if (Array.isArray(job.names)) {
    names = job.names.map(String);
  }
  // the donation: a donate block, or the donate verb's own {faction, amount}
  let gift = null;
  if (job.donate && typeof job.donate === "object") {
    gift = job.donate;
  } else if (!job.names && job.amount) {
    gift = { faction: job.faction, amount: job.amount };
  }
  const singApi = ns.singularity;
  let factionName = "";
  if (job.faction) {
    factionName = String(job.faction);
  }
  const result = {
    faction: factionName,
    bought: [],
    refused: [],
    queue: null,
    donated: 0,
    rep: null,
  };
  const words = [];
  try {
    if (gift) {
      let amount = Number(gift.amount);
      if (!amount) {
        amount = 0;
      }
      let donated = false;
      if (amount > 0) {
        donated = singApi.donateToFaction(String(gift.faction), amount) === true;
      }
      if (donated) {
        result.donated = amount;
        words.push(`donated=${Math.round(amount)}`);
      } else {
        words.push(`refused=donateToFaction faction=${oneWord(gift.faction)}`);
      }
    }
    const faction = factionName;
    // the faction that sells each name: factions[i] when given, else the job's faction
    const sellers = [];
    for (let i = 0; i < names.length; i++) {
      let seller = faction;
      if (Array.isArray(job.factions) && job.factions[i]) {
        seller = job.factions[i];
      }
      sellers.push(String(seller));
    }
    let stopped = false;
    for (let i = 0; i < names.length; i++) {
      const name = names[i];
      if (singApi.purchaseAugmentation(sellers[i], name) !== true) {
        let lastLog = ns.getScriptLogs().pop();
        if (!lastLog) {
          lastLog = "refused";
        }
        const why = String(lastLog).replace(/^[^:]*: | to purchase .*$/g, "");
        result.refused.push({ name, faction: sellers[i], why });
        stopped = true;
        break;
      }
      result.bought.push(name);
    }
    // NeuroFlux until the game says no: rep or cash runs dry, never our guess of either.
    if (job.neurofluxUntilRefused && !stopped) {
      let nfgSeller;
      if (typeof job.neurofluxUntilRefused === "string") {
        nfgSeller = job.neurofluxUntilRefused;
      } else {
        nfgSeller = sellers[names.indexOf(NFG)];
        if (!nfgSeller) {
          nfgSeller = faction;
        }
      }
      for (let i = 0; i < NFG_CAP; i++) {
        if (singApi.purchaseAugmentation(nfgSeller, NFG) !== true) {
          break;
        }
        result.bought.push(NFG);
      }
    }
    const installed = singApi.getOwnedAugmentations(false);
    result.queue = singApi.getOwnedAugmentations(true).slice(installed.length);
    if (names.length > 0) {
      words.unshift(`bought=${result.bought.length}/${names.length}`);
    }
    if (result.refused.length > 0) {
      const firstRefused = result.refused[0];
      words.push(`stop=${oneWord(firstRefused.name)} faction=${oneWord(firstRefused.faction)} why=${oneWord(firstRefused.why)}`);
    }
    const giftFailed = gift !== null && result.donated === 0;
    const buyFailed = names.length > 0 && result.bought.length === 0;
    let ok = true;
    if (giftFailed || buyFailed) {
      ok = false;
    }
    let why = words.join(" ");
    if (!why) {
      why = "queue=read";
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
    words.push(`threw=${oneWord(errorMessage(err))}`);
    await sendDone(
      ns,
      WHO,
      id,
      false,
      words.join(" "),
      { result },
    );
  }
}
