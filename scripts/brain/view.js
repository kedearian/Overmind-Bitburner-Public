// brain/view.js: the Eye's view, built from the world, the step and the lobe reports. Pure, 0 GB.
// Published on EYE_VIEW as {formatVersion: 1, node, view}. A field with no source is null: the Eye prints "—" by its own rule.

import { heldPurchases, CORP_FOUNDING_COST, reserveParts, bankTotal, incomeOf, factionSells, augRepCost, INSTALL_FLOOR, TOR_PRICE, FOUR_S_FAILED_HOLD, BANK_REGROW_HOLD } from "/brain/rules.js";
import { covenantWait, covenantNext, combatGymSeconds, climbInstallPlan, weakestCombatStat, COVENANT_STAT_BAR } from "/brain/covenant.js";
import {
  isSleeveHoldNode, systemsOf, bitNodeFacts, canLeaveNode, lobeState, nextNode, stanekAction, CASINO_CAP, ROUTE_STEPS, STEP_DONE, BLACK_OPS_COUNT, daedalusAugsNeeded, installedCount,
  installedNames, queuedNames,
} from "/brain/steps.js";
import { giftSize } from "/plan/stanek/board.js";
import { AUGS, WORLD_DAEMON, PROGRAMS, TRAVEL_PRICE } from "/core/names.js";
import { formatMoney, formatDuration } from "/core/fmt.js";
import { graftSecondsLeft } from "/core/formulas.js";
import { workSlotJob, backoffRows, boughtRows } from "/brain/jobs.js";
import { usesFourSPage } from "/brain/market.js";
import { allTargets } from "/brain/orders.js";
import { favorNeededToDonate } from "/core/formulas.js";
import { fieldIfTruthy, valueOrIfFalsy, valueOrIfMissing } from "/core/helpers.js";

const FEATS = ["casino", "install", "fourS", "pill", "daemon"]; // the Eye's trophies (lobe/eye/theme.js FEAT_TEXT)
const SYSTEMS = ["go", "stock", "dnet", "gang", "sleeve", "corp", "blade", "hacknet"];
/** Each step's done test in words (brain/steps.js STEP_DONE). */
const DONE_SAYS = {
  OPEN: "home RAM 128 GB or the casino capped",
  PROGRAMS: "TOR and the 5 port openers owned",
  SYSTEMS: "BN3 corp, BN2 gang, blade joined, Stanek accepted",
  COUNT: "installed augs reach the Daedalus count",
  DAEDALUS: "Daedalus joined",
  PILL: "The Red Pill installed",
  LEVEL: "hacking reaches w0r1d_d43m0n's level and it is rooted",
  BLACKOPS: "21 black ops done",
  MAZE: "The Red Pill queued or installed",
  WIN: "never: the open gate starts the breach",
};

/** A number rounded to 2 decimals, or null when it is not finite. */
function roundTo2(value) {
  if (Number.isFinite(value)) {
    return Math.round(value * 100) / 100;
  }
  return null;
}

/** The feats that hold this pass, each stamped once [playedH, at] into brainState.feats (kept across installs). */
export function stampFeats(brainState, world, now) {
  let timeInfo = world.time;
  if (!timeInfo) {
    timeInfo = {};
  }
  let fourS = false;
  if (world.market && world.market.fourSApi === true) {
    fourS = true;
  }
  let installed = world.augs.installed;
  if (!installed) {
    installed = [];
  }
  const seen = {
    casino: Number(fieldIfTruthy(world.screen, "casinoWon")) > CASINO_CAP,
    install: Number(timeInfo.lastAugReset) > Number(timeInfo.nodeStart) + 1000,
    fourS,
    pill: installed.includes(AUGS.RED_PILL),
    daemon: brainState.installSequence.kind === "breach",
  };
  for (const feat of FEATS) {
    if (seen[feat] && !Array.isArray(brainState.feats[feat])) {
      brainState.feats[feat] = [roundTo2(timeInfo.played), now];
    }
  }
}

/** True when a bought row is a graft. */
function isGraftRow(row) {
  return String(row[1]).startsWith("graft");
}

/** The BOUGHT rows, each graft's label worked out now (never stored): a graft not running with
 * its aug not owned, or bought later (no owned aug is sold), was cancelled, its price kept (GAME GraftingWork.tsx:48-50;
 * an install cancels a running graft). A finished graft is owned at once (AugmentationHelpers.ts:69). The running one: the
 * reading's aug, or the newest graft when a reading names none (after a brain restart, jobs.js foldReadings). */
export function boughtView(brainState, world) {
  const owned = world.augs.installed;
  let rows = brainState.feats.bought;
  if (!rows) {
    rows = [];
  }

  // the same aug bought again later, not as a graft
  function boughtLater(row) {
    return rows.some((other) => other[0] === row[0] && !isGraftRow(other) && other[3] > row[3]);
  }

  function isGraftRunning(row) {
    if (!brainState.grafting) {
      return false;
    }
    if (brainState.graft && brainState.graft.aug) {
      return brainState.graft.aug === row[0];
    }
    return row === rows.find(isGraftRow);
  }

  function isCancelled(row) {
    if (!brainState.readAt) {
      return false;
    }
    if (!Array.isArray(owned)) {
      return false;
    }
    if (isGraftRunning(row)) {
      return false;
    }
    if (!owned.includes(row[0])) {
      return true;
    }
    return boughtLater(row);
  }

  const result = [];
  for (const row of rows) {
    if (isGraftRow(row)) {
      let label = "graft";
      if (isCancelled(row)) {
        label = "graft · cancelled";
      }
      result.push([row[0], label, ...row.slice(2)]);
    } else {
      result.push(row);
    }
  }
  return result;
}

const SPEND_MS = 10 * 60e3; // one spend row a kind per 10 minutes: cloud's dozens of small buys sum into one

/** A done job's spending into the Eye's ring brainState.spent [[at, kind, dollars, buys]], newest first, since the brain's start: each
 * job's own result, else the price the brain sent with it. Hacknet's buys are the hacknet lobe's own (its card). */
export function recordSpend(brainState, done, now) {
  let ok = false;
  if (done.body && done.body.ok === true) {
    ok = true;
  }
  let data = {};
  if (done.body && done.body.data) {
    data = done.body.data;
  }
  let result = data.result;
  if (!result) {
    result = {};
  }
  let asked = {};
  if (done.jobRecord && done.jobRecord.data) {
    asked = done.jobRecord.data;
  }

  let augRows = [];
  if (done.commandName === "buyAugs" && Array.isArray(result.bought)) {
    augRows = boughtRows(asked, result.bought, now, []);
  }

  // the price of the bought augs: NeuroFlux only, or every other aug
  function augsCost(neuroFlux) {
    let total = 0;
    for (const row of augRows) {
      if ((row[0] === AUGS.NEUROFLUX) === neuroFlux) {
        total = total + valueOrIfFalsy(Number(row[2]), 0);
      }
    }
    return total;
  }

  let shopCost = 0;
  if (done.commandName === "shop" && Array.isArray(result.bought)) {
    for (const item of result.bought) {
      if (item === "tor") {
        shopCost = shopCost + TOR_PRICE;
      } else {
        const program = PROGRAMS[item];
        let price = 0;
        if (program && program.price) {
          price = program.price;
        }
        shopCost = shopCost + price;
      }
    }
  }

  let graftCost = 0;
  if (done.commandName === "graft" && ok) {
    graftCost = asked.cost;
  }
  let homeCost = 0;
  if (done.commandName === "homeUpgrade") {
    homeCost = result.spent;
  }
  let cloudCost = 0;
  if (done.commandName === "cloud") {
    cloudCost = data.spent;
  }
  let tixCost = 0;
  if (done.commandName === "buy-tix") {
    tixCost = data.cost;
  }
  let fourSCost = 0;
  if (["buy-4s", "buy-page"].includes(done.commandName)) {
    fourSCost = data.cost;
  }
  let travelCost = 0;
  if (done.commandName === "travel" && ok) {
    travelCost = TRAVEL_PRICE;
  }
  let donated = 0;
  if (done.commandName === "donate") {
    donated = result.donated;
  }
  let rebuyCost = 0;
  if (done.commandName === "rebuy") {
    rebuyCost = result.spent;
  }

  const spent = [
    ["augs", augsCost(false)],
    ["NeuroFlux", augsCost(true)],
    ["programs", shopCost],
    ["graft", graftCost],
    ["home", homeCost],
    ["cloud", cloudCost],
    ["TIX", tixCost],
    ["4S", fourSCost],
    ["travel", travelCost],
    ["donations", donated],
    ["rebuy", rebuyCost],
  ];
  for (const [kind, amount] of spent) {
    if (!(Number(amount) > 0)) {
      continue;
    }
    if (!brainState.spent) {
      brainState.spent = [];
    }
    const old = brainState.spent.find((row) => row[1] === kind && now - row[0] < SPEND_MS);
    if (!old) {
      brainState.spent = [[now, kind, 0, 0], ...brainState.spent].slice(0, 30);
    }
    let row = old;
    if (!row) {
      row = brainState.spent[0];
    }
    row[2] += Number(amount);
    row[3] += 1;
  }
}

/** value an hour since brainState.marks[key]: the brain's boot, or the last time value fell (an install). null in the first minute. */
function perH(brainState, key, value, now) {
  if (!brainState.marks) {
    brainState.marks = {};
  }
  const marks = brainState.marks;
  if (!marks[key] || value < marks[key].x) {
    marks[key] = { at: now, x: value };
  }
  if (now - marks[key].at >= 60e3) {
    return ((value - marks[key].x) * 3.6e6) / (now - marks[key].at);
  }
  return null;
}

/** ram.hosts: per rooted host its GB for the brain, the lobes and the rest (workers). */
function ramHosts(brainState, world) {
  const lobeGbByHost = {};
  for (const row of Object.values(brainState.lobeTable.rows)) {
    if (row.pid && row.host) {
      lobeGbByHost[row.host] = valueOrIfFalsy(lobeGbByHost[row.host], 0) + valueOrIfFalsy(row.ramGigabytes, 0);
    }
  }
  let hosts = world.net.hosts;
  if (!hosts) {
    hosts = [];
  }
  const rooted = hosts.filter((host) => host.rooted && host.maxGb > 0);
  const rows = [];
  for (const host of rooted) {
    let brainGb = 0;
    if (host.name === "home") {
      brainGb = brainState.brainGb;
    }
    const usedGb = valueOrIfFalsy(host.usedGb, 0);
    const lobesGb = valueOrIfFalsy(lobeGbByHost[host.name], 0);
    const cloud = String(host.name).startsWith("ganglion-"); // brain/market.js cloudBuy names
    const row = {
      host: host.name,
      maxGb: host.maxGb,
      brainGb,
      lobesGb,
      workersGb: Math.max(0, usedGb - brainGb - lobesGb),
      freeGb: Math.max(0, host.maxGb - usedGb),
    };
    if (host.isHashServer) {
      row.isHashServer = true;
    }
    if (cloud) {
      row.cloud = true;
    }
    rows.push(row);
  }
  rows.sort((left, right) => right.maxGb - left.maxGb);
  return rows;
}

/** A number rounded to a whole number, 0 when it is not a number. */
function roundOrZero(value) {
  return Math.round(valueOrIfFalsy(Number(value), 0));
}

/** One HGW target as the STRIKE card reads it. */
function preyRow(target) {
  return {
    host: target.host,
    phase: valueOrIfFalsy(target.phase, null),
    planIncomePerS: roundOrZero(target.planIncomePerS),
    ramGigabytes: roundOrZero(target.ramGigabytes),
  };
}

/** A lend part's GB, rounded, 0 when there is none. */
function lendGb(part) {
  return Math.round(valueOrIfFalsy(Number(fieldIfTruthy(part, "ramGigabytes")), 0));
}

/** The HGW lobe's best prey and its RAM split, as the Eye's STRIKE and MEM cards read them. */
function hgwBlocks(hgwState) {
  let targets = null;
  if (Array.isArray(hgwState.targets)) {
    targets = hgwState.targets.slice(0, 12).map(preyRow);
  }
  let lendParts = hgwState.lend;
  if (!lendParts) {
    lendParts = {};
  }
  if (!Number.isFinite(hgwState.usedGb)) {
    return { targets, lend: null };
  }
  // push rides inside exp
  const lend = {
    hgw: Math.round(hgwState.usedGb),
    exp: lendGb(lendParts.exp),
    "share": lendGb(lendParts["share"]),
    charge: lendGb(lendParts.charge),
  };
  return { targets, lend };
}

/** What the brain told a lobe (brain/orders.js): its mode, budget, farm, act, target and asks, in words. */
function told(order) {
  let requests = order.requests;
  if (!requests) {
    requests = [];
  }
  const kinds = requests.map((request) => request.kind);
  const asks = [...new Set(kinds)];
  const factionRequest = requests.find((request) => request.faction);
  let want = order.want;
  if (!want) {
    want = {};
  }
  const parts = [];
  if (order.mode && order.mode !== "run") {
    parts.push(order.mode);
  }
  if (order.budget > 0) {
    parts.push(`budget ${formatMoney(order.budget)}`);
  }
  if (want.farm && want.farm.ramGigabytes > 0) {
    parts.push(`farm ${want.farm.ramGigabytes} GB`);
  }
  if (want.act) {
    parts.push(`act ${want.act}`);
  }
  if (factionRequest) {
    parts.push(`for ${factionRequest.faction}`);
  }
  if (asks.length) {
    parts.push(`asks ${asks.join(", ")}`);
  }
  return parts.join(" · ");
}

/** The charge RAM in a lend block ({lend: {charge: {ramGigabytes}}}), or null. */
function chargeGb(holder) {
  let lendPart = null;
  if (holder) {
    lendPart = holder.lend;
  }
  if (!lendPart) {
    lendPart = {};
  }
  let chargePart = lendPart.charge;
  if (!chargePart) {
    chargePart = {};
  }
  return valueOrIfMissing(chargePart.ramGigabytes, null);
}

/** systems: every system lobe, on or off, with what the brain told it (brainState.orders: the last orders set) or why it is off
 * (brainState.lobeOff: orders.js lobeOff); off: the brain does not want it, so the Eye shows an off tab. */
function systemsView(brainState, world, step) {
  const result = { formatVersion: 1 };
  for (const system of SYSTEMS) {
    const row = brainState.lobeTable.rows[system];
    let up = false;
    if (row && row.pid) {
      up = true;
    }
    let order = null;
    if (brainState.orders) {
      order = brainState.orders[system];
    }
    let off = null;
    if (brainState.lobeOff) {
      off = valueOrIfFalsy(brainState.lobeOff[system], null);
    }
    let fee = null;
    if (system === "corp" && systemsOf(world).corp && bitNodeFacts(world).corpFree !== true) {
      fee = `waiting for the fee: bank ${formatMoney(bankTotal(world))} of ${formatMoney(CORP_FOUNDING_COST)}`;
    }
    let why;
    if (order) {
      why = told(order);
    }
    else if (up) {
      why = "the node has it";
    }
    else if (fee) {
      why = fee;
    }
    else if (off) {
      why = off;
    }
    else {
      why = "waiting for its step";
    }
    let act = "off";
    if (up) {
      act = "run";
    }
    let shownOff = false;
    if (!up && off) {
      shownOff = true;
    }
    result[system] = { act, why, off: shownOff };
  }
  let market = world.market;
  if (!market) {
    market = {};
  }
  // "pre-4S" while the trader trades on prices, without the 4S API; "push <SYM>" for each pushed symbol with HGW legs (orders.js marketPush)
  let hgwOrder = {};
  if (brainState.orders && brainState.orders.hgw) {
    hgwOrder = brainState.orders.hgw;
  }
  let hgwWant = hgwOrder.want;
  if (!hgwWant) {
    hgwWant = {};
  }
  let legs = hgwWant.push;
  if (!legs) {
    legs = [];
  }
  let accessTag = null;
  if (market.tix === true && market.fourSApi !== true) {
    accessTag = "pre-4S";
  }
  const pushTags = new Set(legs.map((leg) => `push ${leg.stockSymbol}`));
  const tags = [accessTag, ...pushTags];
  const why = [result["stock"].why, ...tags].filter(Boolean).join(" · ");
  // the STOCKS card's access line
  result["stock"] = {
    ...result["stock"],
    why,
    tix: valueOrIfMissing(market.tix, null),
    fourS: valueOrIfMissing(market.fourSApi, null),
    page: usesFourSPage(world),
    pageRead: valueOrIfFalsy(brainState.switches.pageRead, "auto"),
  };
  // Stanek's Gift, only where the node has it: its step, the gift's size, the board's charge cells (jobs.js), the charge RAM
  // the brain lends (orders.js chargeLend) and the RAM HGW holds for it
  const act = stanekAction(world, step.route);
  if (act) {
    let mults = world.node.mults;
    if (!mults) {
      mults = {};
    }
    let sourceFiles = world.node.ownedSourceFiles;
    if (!sourceFiles) {
      sourceFiles = {};
    }
    const extraSize = valueOrIfFalsy(Number(mults.StaneksGiftExtraSize), 0);
    const sf13Level = valueOrIfFalsy(Number(sourceFiles[13]), 0);
    const size = giftSize(extraSize, sf13Level);
    let cells = brainState.feats.stanek;
    if (!cells) {
      cells = [];
    }
    let lendOrder = {};
    if (brainState.orders && brainState.orders.hgw) {
      lendOrder = brainState.orders.hgw;
    }
    const lentGb = chargeGb(lendOrder.want);
    const heldGb = chargeGb(lobeState(world, "hgw"));
    result.stanek = {
      act,
      size,
      cells,
      lentGb,
      heldGb,
    };
  } else if (world.feats && world.feats.giftShut === true) {
    // the game refused the accept, or it kept failing: the card says so
    result.stanek = { act: "shut" };
  }
  return result;
}

/** The player's hacking multipliers, in the order the STRIKE card reads them. */
const HACK_MULTS = ["hacking", "hacking_exp", "hacking_chance", "hacking_speed", "hacking_money", "hacking_grow"];

function moneyView(brainState, world, hgwState) {
  let player = world.player;
  if (!player) {
    player = {};
  }
  let skills = player.skills;
  if (!skills) {
    skills = {};
  }
  let playerMults = player.mults;
  if (!playerMults) {
    playerMults = {};
  }
  let playerExp = player.exp;
  if (!playerExp) {
    playerExp = {};
  }
  let spent = brainState.spent;
  if (!spent) {
    spent = [];
  }
  return {
    formatVersion: 1,
    cash: valueOrIfMissing(player.money, null),
    bank: bankTotal(world), // cash + the stock book
    runPerS: incomeOf(world), // the income every rule reads (null: not measured)
    spent, // where the money went (recordSpend)
    hackLevel: valueOrIfMissing(skills.hacking, null),
    // the player's own
    hackMults: HACK_MULTS.map((name) => valueOrIfMissing(playerMults[name], null)),
    // the Intelligence line (STRIKE card)
    intelligenceLevel: valueOrIfMissing(skills.intelligence, null),
    intelligencePerHour: perH(brainState, "int", valueOrIfFalsy(Number(playerExp.intelligence), 0), world.time.now),
    homeCores: valueOrIfMissing(world.net.homeCores, null),
    karma: valueOrIfMissing(player.karma, null),
    poolGb: valueOrIfMissing(hgwState.poolGb, null),
    ...hgwBlocks(hgwState),
  };
}

/** The win gate's facts, one bar each (the GATE tab): the route's own bar, The Red Pill, hacking against the daemon. */
function gateFacts(world, route) {
  if (route === "blade") {
    let bladeState = lobeState(world, "blade");
    if (!bladeState) {
      bladeState = {};
    }
    let blackOps = bladeState.blackOps;
    if (!blackOps) {
      blackOps = {};
    }
    const opsDone = valueOrIfFalsy(Number(blackOps.done), 0);
    return [{
      name: "black ops",
      have: opsDone,
      need: BLACK_OPS_COUNT,
      done: STEP_DONE.BLACKOPS(world),
      text: "done",
    }];
  }
  let hosts = world.net.hosts;
  if (!hosts) {
    hosts = [];
  }
  let daemon = hosts.find((host) => host.name === WORLD_DAEMON);
  if (!daemon) {
    daemon = {};
  }
  const count = {
    name: "augs",
    have: installedCount(world),
    need: daedalusAugsNeeded(world),
    done: STEP_DONE.COUNT(world),
    text: "installed, for Daedalus",
  };
  const pillDone = STEP_DONE.PILL(world);
  let pillText = "not installed";
  if (STEP_DONE.PILL(world)) {
    pillText = "installed";
  }
  const pill = {
    name: "Red Pill",
    have: null,
    need: null,
    done: pillDone,
    text: pillText,
  };
  let player = world.player;
  if (!player) {
    player = {};
  }
  let skills = player.skills;
  if (!skills) {
    skills = {};
  }
  const hackingLevel = valueOrIfFalsy(Number(skills.hacking), 0);
  let need = null;
  if (Number.isFinite(daemon.hackingNeeded)) {
    need = daemon.hackingNeeded;
  }
  let rootedText = "not rooted";
  if (daemon.rooted) {
    rootedText = "rooted";
  }
  const level = {
    name: "hacking",
    have: hackingLevel,
    need,
    done: STEP_DONE.LEVEL(world),
    text: `for ${WORLD_DAEMON}, ${rootedText}`,
  };
  if (route === "maze") {
    return [pill, level];
  }
  return [count, pill, level];
}

/** A skill level rounded, 0 when unread. */
function skillLevel(skills, name) {
  return Math.round(valueOrIfFalsy(Number(skills[name]), 0));
}

/** Seconds as hours with one decimal. */
function hoursText(seconds) {
  return (seconds / 3600).toFixed(1);
}

/** The WAIT SLEEVES hold's leg in numbers (rules.js covenantWait): the weakest stat and the gym hours left while it grafts
 * or trains, hacking and cash for the invite, the bodies bought and the next buy's price while it buys. */
function waitSays(world, wait, table) {
  let player = world.player;
  if (!player) {
    player = {};
  }
  let skills = player.skills;
  if (!skills) {
    skills = {};
  }
  if (wait === "neuroflux") {
    const climb = climbInstallPlan(world, table);
    return `neuroflux +${climb.batch.neurofluxLevels} levels, gym ${hoursText(climb.gym)} h -> ${hoursText(climb.after)} h`;
  }
  if (wait === "graft" || wait === "combat") {
    const stat = weakestCombatStat(world);
    return `${wait} · ${stat} ${skillLevel(skills, stat)}/${COVENANT_STAT_BAR} · gym ${hoursText(combatGymSeconds(world))} h`;
  }
  if (wait === "invite") {
    return `invite · hacking ${skillLevel(skills, "hacking")}/${COVENANT_STAT_BAR} · ${formatMoney(player.money)} of $75b`;
  }
  let sleeveState = lobeState(world, "sleeve");
  if (!sleeveState) {
    sleeveState = {};
  }
  const nextBuy = covenantNext(world);
  if (!nextBuy) {
    return wait;
  }
  let covenant = sleeveState.covenant;
  if (!covenant) {
    covenant = {};
  }
  const bought = valueOrIfMissing(covenant.bought, "?");
  return `${wait} · bodies ${bought}/5 · next ${formatMoney(nextBuy.cost)}`;
}

/** Seconds until the bar, easing 0.01 each 10 minutes since the install to its floor (rules.js installNeed), meets the gain:
 * the planned install (the stock lobe's install warning, orders.js). null once met, when the floor is above the gain, or for
 * a timed bar (MAZE, rules.js timeNeed): it rises with the exp and never eases. */
export function barEaseSeconds(rule, world) {
  if (rule.gain >= rule.need || rule.timed || rule.gain < INSTALL_FLOOR) {
    return null;
  }
  let sinceInstall = 0;
  if (world.time) {
    sinceInstall = valueOrIfFalsy(Number(world.time.sinceInstall), 0);
  }
  const minutesIntoStep = (sinceInstall * 60) % 10; // minutes into this 10-minute step
  return (Math.ceil((rule.need - rule.gain) * 100 - 1e-6) * 10 - minutesIntoStep) * 60;
}

/** barEaseSeconds in words; null once the bar is met. */
function easeSays(rule, world) {
  if (rule.gain >= rule.need || rule.timed) {
    return null; // a timed bar (MAZE, rules.js timeNeed) rises with the exp: it never eases
  }
  if (rule.gain < INSTALL_FLOOR) {
    return `the bar's floor x${INSTALL_FLOOR.toFixed(2)} is above it`;
  }
  return `bar meets it in ${formatDuration(barEaseSeconds(rule, world) * 1e3)}`;
}

/** The time the income (rules.js incomeOf) fills what the bank lacks of `cost`, in words. */
function fillSays(cost, world) {
  const gap = cost - bankTotal(world);
  const income = incomeOf(world);
  if (gap <= 0) {
    return "the bank covers it";
  }
  if (income > 0) {
    return `fills in ${formatDuration((gap / income) * 1e3)} at ${formatMoney(income)}/s`;
  }
  return "income not measured";
}

/** A gate in plain words where its name is not (rules.js installRule). */
const GATE_SAYS = {
  halfBank: "a reset: BN8 cash + book under half the casino cap",
  covenant: "The Covenant's gym climb",
  pill: "gate: The Red Pill",
  maze: "gate: a maze aug opens the next lab",
  count: "gate: the Daedalus aug count",
  favor: "gate: a favor reset opens donations",
  "4s": "gate: the 4S API buy, then a reset",
};

/** install: the rule's count (the batch's multiplier against the bar, the augs ready, the gate), the batch, the gate.
 * list: the holds (rules.js heldPurchases); the one no gain install passes is the money hold. */
function installView(brainState, world, step, batch, rule, wait, list) {
  // a WAIT SLEEVES leg holds the breach (os-brain.js win)
  let gate = canLeaveNode(world, step.route);
  if (gate) {
    gate = wait === null;
  }
  // the hold's line: its leg and its last progress, or released on a stall
  let mark = "";
  if (brainState.covenantReading && brainState.covenantReading.why) {
    mark = ` · ${brainState.covenantReading.why}`;
  }
  let stalled = null;
  const waitSleeves = brainState.switches.waitSleeves === true;
  if (!wait && covenantWait(world, waitSleeves, brainState.augs)) {
    stalled = "released: no progress in 1 h";
  }
  let leg = stalled;
  if (wait) {
    leg = waitSays(world, wait, brainState.augs) + mark;
  }

  let items = [];
  if (batch && batch.items) {
    items = batch.items;
  }
  const augs = [];
  for (const item of items) {
    if (item.name !== AUGS.NEUROFLUX) {
      augs.push(item.name);
    }
  }
  let plural = "s";
  if (augs.length === 1) {
    plural = "";
  }
  let neuroFluxText = "";
  if (batch && batch.neurofluxLevels) {
    neuroFluxText = ` + ${batch.neurofluxLevels} NeuroFlux`;
  }
  const ready = `${augs.length} aug${plural}${neuroFluxText} ready`;

  let says = "no gate";
  if (rule && rule.gate) {
    says = GATE_SAYS[rule.gate];
    if (!says) {
      says = `completes ${rule.gate}`;
    }
  }

  // why no install, the hold first: the gain against the bar now, when the easing bar meets it, and on COUNT the batch that passes
  let pass = null;
  if (step.name === "COUNT" && batch && batch.pass > 0 && rule && !rule.install) {
    pass = `pass batch ${formatMoney(batch.pass)} · bank ${formatMoney(bankTotal(world))} · ${fillSays(batch.pass, world)}`;
  }
  let regrow = null;
  if (rule && rule.hold === BANK_REGROW_HOLD && rule.regrow) {
    regrow = rule.regrow;
  }
  let holdSay = null;
  if (rule && rule.hold === FOUR_S_FAILED_HOLD) {
    holdSay = `${rule.hold} in ${Math.max(1, Math.ceil(rule.holdS / 60))} min`;
  }
  else if (regrow) {
    holdSay = `${rule.hold}: regrow ${formatDuration(regrow.costS * 1e3)} against ${formatDuration(regrow.savesS * 1e3)} saved`;
  }
  else if (rule) {
    holdSay = rule.hold;
  }
  let held = null;
  if (holdSay) {
    held = `held: ${holdSay}`;
  }
  let bar = null;
  if (rule) {
    bar = `x${rule.gain.toFixed(2)} of bar x${rule.need.toFixed(2)}`;
  }
  // a gain under the bar holds the install anyway: then the bar leads the regrow
  let lead = [held, bar];
  if (regrow && rule.gain < rule.need) {
    lead = [bar, held];
  }
  let why = null;
  if (rule) {
    why = [...lead, easeSays(rule, world), ready, says, pass].filter(Boolean).join(" · ");
  }

  let holdList = list;
  if (!holdList) {
    holdList = [];
  }
  const found = holdList.find((hold) => hold.noGain);
  let cash = null;
  if (rule && found) {
    const holdName = valueOrIfFalsy(rule.hold, "");
    if (String(holdName).startsWith(found.noGain)) {
      cash = found;
    }
  }

  let act = brainState.installSequence.kind;
  if (!act) {
    if (rule && rule.install) {
      act = "now";
    }
    else {
      act = "keep";
    }
  }
  let hold = null;
  let holdFor = null;
  if (cash) {
    hold = cash.noGain;
    holdFor = cash.what;
  }
  let holdS = null;
  if (rule && rule.holdS > 0) {
    holdS = Math.round(rule.holdS);
  }
  let batchView = null;
  if (batch) {
    batchView = { augs, neurofluxLevels: batch.neurofluxLevels, cost: batch.cost };
  }
  let gateWhy;
  if (wait || (gate && stalled)) {
    gateWhy = `WAIT SLEEVES: ${leg}`;
  }
  else if (gate) {
    gateWhy = "gateOpen";
  }
  else {
    gateWhy = `waiting on ${step.name}`;
  }
  return {
    formatVersion: 1,
    act,
    trigger: valueOrIfFalsy(brainState.installSequence.why, null),
    why,
    // the rule held by a money hold (rules.js heldPurchases' noGain: the corp fee, also a gate waiting for the founding; BN8's bank before
    // 4S; Daedalus's $100b) outranks the rep plan on NEXT STEP; any other hold (the regrow, PILL's gate, WIN, the dig) is on the why line
    hold,
    holdFor, // holdFor: the purchase the held cash is for
    holdS, // the seconds the hold has left, where it has an end
    batch: batchView,
    sequence: {
      kind: valueOrIfFalsy(brainState.installSequence.kind, null),
      stage: valueOrIfFalsy(brainState.installSequence.stage, "run"),
      since: valueOrIfFalsy(brainState.installSequence.since, 0),
    },
    gate: { open: gate, why: gateWhy },
    path: gateFacts(world, step.route),
  };
}

/** The gate bar each step names as its goal. */
const STEP_BAR = { COUNT: "augs", LEVEL: "hacking", BLACKOPS: "black ops" };

/** plan: the checklist, the step's done test in words, the next purchase, the reserve and the step's goals. */
function planView(step, world, target, rep, buy, reserve, reserveFor, list, noRep) {
  const goals = [];
  if (target) {
    goals.push({
      what: `rep ${target.faction}`,
      have: rep,
      need: Math.round(target.rep),
      done: rep >= target.rep,
    });
  } else {
    goals.push({ what: "rep", note: noRep, done: true }); // the rep line never vanishes: with no target it says why
  }
  const bar = gateFacts(world, step.route).find((fact) => fact.name === STEP_BAR[step.name]);
  if (bar) {
    goals.push({
      what: bar.name,
      have: bar.have,
      need: bar.need,
      done: bar.done,
    });
  }
  if (buy) {
    goals.push({
      what: buy.what,
      have: bankTotal(world),
      need: buy.cost,
      done: false,
      unit: "$",
    });
  }
  let nextBuy = null;
  let fill = null;
  if (buy) {
    nextBuy = { what: buy.what, cost: buy.cost };
    fill = fillSays(buy.cost, world);
  }
  let player = world.player;
  if (!player) {
    player = {};
  }
  return {
    formatVersion: 1,
    step: step.name,
    steps: step.list,
    test: valueOrIfFalsy(DONE_SAYS[step.name], null),
    nextBuy,
    fill,
    reserve,
    reserveFor,
    goals,
    holds: list.map((hold) => [hold.what, hold.cost]), // every purchase an install would wipe the cash for (rules.js heldPurchases), the first named
    inBook: Math.max(0, Math.min(reserve, bankTotal(world)) - valueOrIfFalsy(Number(player.money), 0)), // the held cash riding the book (orders.js)
  };
}

/** What the rep target buys: its own word (the pill, favor, NeuroFlux), else the augs at its faction whose ask it is, else the
 * faction's donation door. */
function repFor(world, target, table) {
  const held = [...installedNames(world), ...queuedNames(world)];
  let augTable = table;
  if (!augTable) {
    augTable = {};
  }
  const names = [];
  for (const name of Object.keys(augTable)) {
    if (held.includes(name)) {
      continue;
    }
    if (!factionSells(world, target.faction, table[name], name)) {
      continue;
    }
    if (!(Math.abs(augRepCost(world, name, table[name]) - target.rep) < 1)) {
      continue;
    }
    names.push(name);
  }
  let factions = world.factions;
  if (!factions) {
    factions = {};
  }
  let faction = factions[target.faction];
  if (!faction) {
    faction = {};
  }
  const gift = Number(faction.favor) >= favorNeededToDonate(world.node.mults);
  // rules.js nfgTarget: the levels the cash buys
  if (target.n) {
    let byDonation = "";
    if (gift) {
      byDonation = ", by donation from idle cash";
    }
    return `NeuroFlux x${target.n}${byDonation}`;
  }
  if (target.why) {
    return target.why;
  }
  const namesText = names.join(", ");
  if (namesText) {
    return namesText;
  }
  return "its donation door (favor)";
}

/** A faction's rep, 0 when unread. */
function factionRep(factions, faction) {
  let entry = factions[faction];
  if (!entry) {
    entry = {};
  }
  return valueOrIfFalsy(Number(entry.rep), 0);
}

/** rep: the slot's target (faction, rep have and need, what it is for), or with none why there is none (the row
 * always says its state). targets: every faction the brain works toward, one a faction: the slot's first, then the
 * sleeves' and on PILL and LEVEL the NeuroFlux donation goal (orders.js allTargets, the list the brain acts on), each with its rep an hour.
 * joined: [faction, rep, favor, donations open] for each joined faction (GAME donation.ts:16 favorNeededToDonate; favor null until read). The Eye's REP PLAN card draws them. */
function progressView(brainState, world, step, target, rep, table, noRep) {
  let factions = world.factions;
  if (!factions) {
    factions = {};
  }
  const joined = [];
  for (const faction of Object.keys(factions)) {
    if (!(factions[faction] && factions[faction].joined === true)) {
      continue;
    }
    let favor = null;
    if (Number.isFinite(factions[faction].favor)) {
      favor = factions[faction].favor;
    }
    let canDonate = false;
    if (favor !== null && favor >= favorNeededToDonate(world.node.mults)) {
      canDonate = true;
    }
    joined.push([
      faction,
      factionRep(factions, faction),
      favor,
      canDonate,
    ]);
  }
  // every joined faction's rate is marked, so a faction that becomes a target has its rate ready
  const rate = {};
  for (const [faction, factionRepNow] of joined) {
    rate[faction] = perH(brainState, `rep:${faction}`, factionRepNow, world.time.now);
  }
  // the brain reads the table at boot; a bare test view has none
  let all;
  if (table) {
    all = allTargets(step, world, brainState, target);
  }
  else if (target) {
    all = [target];
  }
  else {
    all = [];
  }
  let repLine;
  if (target) {
    repLine = {
      faction: target.faction,
      have: rep,
      need: Math.round(target.rep),
      owed: Math.max(0, target.rep - rep),
      why: repFor(world, target, table),
    };
  } else {
    repLine = { faction: null, owed: 0, why: noRep };
  }
  const targets = [];
  for (const each of all) {
    targets.push({
      faction: each.faction,
      have: factionRep(factions, each.faction),
      need: Math.round(each.rep),
      why: repFor(world, each, table),
      perH: valueOrIfMissing(rate[each.faction], null),
    });
  }
  let queued = world.augs.queued;
  if (!queued) {
    queued = [];
  }
  let installed = world.augs.installed;
  if (!installed) {
    installed = [];
  }
  return {
    formatVersion: 1,
    rep: repLine,
    targets,
    joined,
    queued: queued.length,
    installed: installed.length,
  };
}

/** augs.neurofluxLevel: the NeuroFlux level owned, installed and queued, or null while unread. */
function neurofluxOwned(world) {
  const installed = fieldIfTruthy(world.augs, "neurofluxLevel");
  if (typeof installed !== "number") {
    return null;
  }
  const queued = queuedNames(world).filter((name) => name === AUGS.NEUROFLUX);
  return installed + queued.length;
}

/** augs.graft: the running graft {aug, leftS} (core/formulas.js graftSecondsLeft, 0 once due), or null. */
function graftNow(world, table) {
  const running = fieldIfTruthy(world.augs, "graft");
  if (!running) {
    return null;
  }
  return { aug: running.aug, leftS: Math.max(0, Math.round(graftSecondsLeft(world, table))) };
}

/** A slot job {commandName, data} in words, with what it is for; null for none. */
function jobSays(job) {
  if (!job) {
    return null;
  }
  if (job.commandName === "work") {
    return `work for ${job.data.faction} (${job.data.type}): its rep`;
  }
  if (job.commandName === "crime") {
    return `${job.data.name}: karma for the gang`;
  }
  let gain = "exp";
  if (job.data.venue === "Powerhouse Gym") {
    gain = "combat stats";
  }
  return `${job.data.course} at ${job.data.venue}: ${gain}`;
}

/** brainState.workKey ("cmd:{data}", jobs.js keyOf) back to a job. */
function keyJob(key) {
  if (!key) {
    return null;
  }
  const cmd = key.slice(0, key.indexOf(":"));
  const data = JSON.parse(key.slice(key.indexOf(":") + 1));
  return { commandName: cmd, data };
}

/** slot: what the work slot does (brainState.workKey, a graft) and the job workSlotJob wants next, the screen lobe's job and how long it
 * runs, what infiltration asks for (jobs.js wants), the jobs in backoff, and the casino off after its failed trips. */
function slotView(brainState, world, step, target, wait) {
  const now = world.time.now;
  let screenRow = brainState.lobeTable.rows.screen;
  if (!screenRow) {
    screenRow = {};
  }
  let screenJobs = screenRow.jobs;
  if (!screenJobs) {
    screenJobs = {};
  }
  const screenJob = Object.values(screenJobs)[0];
  let doing;
  if (brainState.grafting) {
    let graftAug = "?";
    if (brainState.graft && brainState.graft.aug) {
      graftAug = brainState.graft.aug;
    }
    doing = `graft ${graftAug}`;
  } else {
    doing = jobSays(keyJob(brainState.workKey));
  }
  let want;
  if (step.route === "blade") {
    want = "the blade division holds it";
  }
  else {
    want = jobSays(workSlotJob(step, world, target, wait, brainState.infilBar, brainState.workKey));
  }
  let next = null;
  if (want !== doing) {
    next = want;
  }
  let screen = "idle";
  if (screenJob) {
    screen = `${screenJob.commandName} for ${formatDuration(now - valueOrIfFalsy(screenJob.sentAt, now))}`;
  }
  let infil;
  if (brainState.switches.infilAuto === false) {
    infil = "off";
  }
  else {
    infil = valueOrIfFalsy(brainState.infilAsk, null);
  }
  let casinoOff = false;
  if (world.screen && world.screen.casinoOff) {
    casinoOff = true;
  }
  const backoffLines = [];
  for (const [cmd, count, seconds] of backoffRows(brainState, now)) {
    backoffLines.push(`${cmd} x${count}, again in ${formatDuration(seconds * 1e3)}`);
  }
  return {
    formatVersion: 1,
    doing: valueOrIfFalsy(doing, "idle"),
    next,
    screen,
    infil,
    casinoOff,
    backoff: backoffLines,
  };
}

function switchesView(brainState, world) {
  const switches = brainState.switches;
  let sf1Run = null;
  if (brainState.exploitRun) {
    sf1Run = brainState.exploitRun.stage;
  }
  return {
    formatVersion: 1,
    infilAuto: switches.infilAuto !== false,
    pageRead: valueOrIfFalsy(switches.pageRead, "auto"),
    routeForce: valueOrIfFalsy(switches.routeForce, null),
    hands: Boolean(switches.hands),
    waitSleeves: Boolean(switches.waitSleeves),
    exploitsRecord: valueOrIfFalsy(switches.exploitsRecord, null),
    exploitRun: sf1Run,
    sleeveHoldNode: isSleeveHoldNode(world),
  };
}

/**
 * The view. step: steps.js stepOf; batch, rule: rules.js augBatch, installRule (null while a sequence runs); target:
 * the rep target; reserve: rules.js reserveOf; plan: the pass's {wait, list, buy, reserveFor} (os-brain.js; absent, computed here).
 */
export function buildView(brainState, world, step, batch, rule, target, reserve, plan = {}) {
  let wait = plan.wait;
  if (wait === undefined) {
    const waitSleeves = brainState.switches.waitSleeves === true;
    wait = covenantWait(world, waitSleeves, brainState.augs, brainState.covenantReading);
  }
  let list = plan.list;
  if (list === undefined) {
    list = heldPurchases(step, world, brainState.augs);
  }
  let buy = plan.buy;
  if (buy === undefined) {
    buy = valueOrIfFalsy(list[0], null);
  }
  let reserveFor = plan.reserveFor;
  if (reserveFor === undefined) {
    if (reserve > 0) {
      reserveFor = reserveParts(step, world, brainState.augs)[0][1];
    }
    else {
      reserveFor = null;
    }
  }
  let timeInfo = world.time;
  if (!timeInfo) {
    timeInfo = {};
  }
  const next = nextNode(world);
  let rep = null;
  if (target) {
    let factions = world.factions;
    if (!factions) {
      factions = {};
    }
    let faction = factions[target.faction];
    if (!faction) {
      faction = {};
    }
    rep = valueOrIfFalsy(Number(faction.rep), 0);
  }
  let casinoAt = null;
  if (Array.isArray(brainState.feats.casino)) {
    casinoAt = brainState.feats.casino[1];
  }
  // why no rep target, from facts the pass holds: infiltration sells (jobs.js wants: brainState.infilAsk), a named buy is short, or every ask is met
  const infilAsk = valueOrIfFalsy(brainState.infilAsk, "");
  let noRep;
  if (/^money/.test(infilAsk)) {
    noRep = `infiltration sells: ${brainState.infilAsk}`;
  }
  else if (buy && bankTotal(world) < buy.cost) {
    noRep = `waiting on cash for the ${buy.what}`;
  }
  else {
    noRep = "no rep needed: every wanted augmentation has its rep";
  }
  let door = "daemon";
  if (step.route === "blade") {
    door = "blackops";
  }
  let contracts = world.net.contracts;
  if (!contracts) {
    contracts = [];
  }
  let won = brainState.won;
  if (!won) {
    won = [];
  }
  const thisNode = [
    brainState.nodeKey,
    valueOrIfMissing(timeInfo.nodeStart, null),
    null,
    roundTo2(timeInfo.played),
    null,
    false,
  ];
  let errors = brainState.errorsView;
  if (!errors) {
    errors = [];
  }
  let lobes = world.lobes;
  if (!lobes) {
    lobes = {};
  }
  const featRows = [];
  for (const feat of FEATS) {
    if (Array.isArray(brainState.feats[feat])) {
      featRows.push([feat, ...brainState.feats[feat]]);
    }
  }
  return {
    money: moneyView(brainState, world, valueOrIfFalsy(lobeState(world, "hgw"), {})),
    ram: { formatVersion: 1, hosts: ramHosts(brainState, world) },
    route: {
      formatVersion: 1,
      route: step.route,
      routes: Object.keys(ROUTE_STEPS),
      door,
      forced: Boolean(brainState.switches.routeForce),
      next: { step: `${next.bitNodeNumber}.${next.level}` },
    },
    clock: { formatVersion: 1, sinceInstall: valueOrIfMissing(timeInfo.sinceInstall, null) },
    install: installView(brainState, world, step, batch, rule, wait, list),
    plan: planView(step, world, target, rep, buy, reserve, reserveFor, list, noRep),
    progress: progressView(brainState, world, step, target, rep, brainState.augs, noRep),
    slot: slotView(brainState, world, step, target, wait),
    augs: {
      formatVersion: 1,
      boughtHistory: boughtView(brainState, world),
      graft: graftNow(world, brainState.augs),
      neurofluxLevel: neurofluxOwned(world),
      graftWhy: valueOrIfFalsy(brainState.graftWhy, null),
    },
    casino: {
      formatVersion: 1,
      won: valueOrIfMissing(fieldIfTruthy(world.screen, "casinoWon"), null),
      capped: casinoAt !== null,
      at: casinoAt,
    },
    contracts: { formatVersion: 1, open: contracts.map((contract) => [contract.host, contract.file]) },
    boxes: { formatVersion: 1, ...brainState.boxes },
    feats: { formatVersion: 1, rows: featRows },
    fallen: { formatVersion: 1, rows: [...won, thisNode], ownedSourceFiles: valueOrIfFalsy(world.node.ownedSourceFiles, null) },
    switches: switchesView(brainState, world),
    systems: systemsView(brainState, world, step),
    lobes,
    errors: errors.slice(-5),
  };
}
