// plan/corp/data.js: the corporation's names, costs, boost optimizer and office plans.
// "What would this cost" is answered here in arithmetic, transcribed from src/Corporation/*.ts at
// v3.0.1 (an ns.corporation read is 10 GB, an action 20 GB). Tables
// (industries, materials, unlocks, upgrades, studies, constants) come from data/os-corp.txt.
// Gotchas: pure, 0 GB. No identifier here is an ns leaf (research, bribe, share, hack...):
// the actions are `study` and `sway`, and the workers translate them.

import { fieldIfTruthy as fieldOf, numberOrIfFalsy, objectOrEmptyIfFalsy } from "/core/helpers.js";

// --- Names ---------------------------------------------------------------------------

/** Employee positions by the game's names. */
export const JOB_NAMES = {
  operationsJob: "Operations",
  engineerJob: "Engineer",
  businessJob: "Business",
  managementJob: "Management",
  researchJob: "Research & Development",
  intern: "Intern",
};
export const JOBS = [JOB_NAMES.operationsJob, JOB_NAMES.engineerJob, JOB_NAMES.businessJob, JOB_NAMES.managementJob, JOB_NAMES.researchJob, JOB_NAMES.intern];

/** The four boost materials, in data/Constants.ts order. */
export const BOOST_MATERIALS = ["Hardware", "Robots", "AI Cores", "Real Estate"];

export const CITIES = ["Sector-12", "Aevum", "Chongqing", "New Tokyo", "Ishima", "Volhaven"];

export const UNLOCK_NAMES = {
  export: "Export",
  smartSupply: "Smart Supply",
  demand: "Market Research - Demand",
  competition: "Market Data - Competition",
  shadyAccounting: "Shady Accounting",
  government: "Government Partnership",
  warehouseApi: "Warehouse API",
  officeApi: "Office API",
};

export const UPGRADE_NAMES = {
  factories: "Smart Factories",
  storage: "Smart Storage",
  wilson: "Wilson Analytics",
  nootropic: "Nuoptimal Nootropic Injector Implants",
  speech: "Speech Processor Implants",
  neural: "Neural Accelerators",
  focus: "FocusWires",
  salesBots: "ABC SalesBots",
  insight: "Project Insight",
};

export const STUDY_NAMES = {
  lab: "Hi-Tech R&D Laboratory",
  marketTaOne: "Market-TA.I",
  marketTaTwo: "Market-TA.II",
  overclock: "Overclock",
  stimu: "Sti.mu",
  drugs: "Automatic Drug Administration",
  goJuice: "Go-Juice",
  cph4: "CPH4 Injections",
  drones: "Drones",
  dronesAssembly: "Drones - Assembly",
  dronesTransport: "Drones - Transport",
  assemblers: "Self-Correcting Assemblers",
  fulcrum: "uPgrade: Fulcrum",
};

/**
 * The research the ranking may buy (office.js nextStudy orders it by value a point, plan/corp/research.js
 * studyGain). Left off: HRBuddy (we hire ourselves). The Capacity pair is one more shelf place each, priced from the
 * ratings on the shelf (research.js shelfGain).
 */
export const STUDY_ORDER = [
  { name: "AutoBrew", kind: "stat" },
  { name: "AutoPartyManager", kind: "stat" },
  { name: "uPgrade: Capacity.I", kind: "prod" },
  { name: "uPgrade: Capacity.II", kind: "prod" },
  { name: STUDY_NAMES.lab, kind: "core" },
  { name: STUDY_NAMES.marketTaOne, kind: "ta" },
  { name: STUDY_NAMES.marketTaTwo, kind: "ta" },
  { name: STUDY_NAMES.overclock, kind: "stat" },
  { name: STUDY_NAMES.stimu, kind: "stat" },
  { name: STUDY_NAMES.drugs, kind: "stat" },
  { name: STUDY_NAMES.goJuice, kind: "stat" },
  { name: STUDY_NAMES.cph4, kind: "stat" },
  { name: STUDY_NAMES.drones, kind: "prod" },
  { name: STUDY_NAMES.dronesAssembly, kind: "prod" },
  { name: STUDY_NAMES.assemblers, kind: "prod" },
  { name: STUDY_NAMES.dronesTransport, kind: "prod" },
  { name: STUDY_NAMES.fulcrum, kind: "prod" },
];

/** The guide's export amount: what the importer eats, less a tenth of its stock. */
export const EXPORT_FORMULA = "(IPROD+IINV/10)*(-1)";

/** Default sell order: everything, at market price. */
export const SELL_MAX = "MAX";
export const SELL_MARKET_PRICE = "MP";

// --- Small helpers -----------------------------------------------------------------------

/** The value, or an empty list when it is missing. */
function listOrEmptyIfFalsy(value) {
  if (value) {
    return value;
  }
  return [];
}

/** Money in words: past a trillion the game's q/Q differ only by case, words can't be misread. */
export function moneyInWords(amount) {
  const size = Math.abs(numberOrIfFalsy(amount, 0));
  if (size >= 1e18) {
    return `$${(amount / 1e18).toFixed(2)} quintillion`;
  }
  if (size >= 1e15) {
    return `$${(amount / 1e15).toFixed(2)} quadrillion`;
  }
  if (size >= 1e12) {
    return `$${(amount / 1e12).toFixed(2)}t`;
  }
  if (size >= 1e9) {
    return `$${(amount / 1e9).toFixed(2)}b`;
  }
  return `$${(amount / 1e6).toFixed(2)}m`;
}

/** How long a custom Market-TA.II price entry outlives its last pricing. */
export const MARKET_TA_FORGET_MS = 3600e3;

/**
 * Readings a closed round keeps (plan/corp/finance.js pruneRounds): the offer reads the 10-cycle valuation mean
 * (Corporation.ts:227-230), so a spiked cycle holds it 10 passes, and the last 12 before the take show the base, the jump
 * and the hold wherever inside it the take landed; the close bundle matches the offer to the spike formula. Whole, closed rounds bring the keep near its 32 KB cap by round 3.
 */
export const CLOSED_ROUND_SAMPLES = 12;

/** Cycles held still between yes-to-offer and taking it: valuationLength 10, plus one in flight. */
export const OFFER_QUIET_CYCLES = 11;

/** A market cycle at normal speed; bonus time only stretches the window in cycles. */
export const CORP_CYCLE_MS = 10e3;
export const CORP_CYCLE_SECONDS = CORP_CYCLE_MS / 1e3;

/** The money that builds: the founding's $150b (Corporation.ts:41) less the API unlocks, plus every round taken. */
export function paidInMoney(mem) {
  const apiSpent = numberOrIfFalsy(mem.apiSpent, 0);
  const raised = numberOrIfFalsy(mem.raised, 0);
  return 150e9 - apiSpent + raised;
}

/**
 * The corp's clock in its own cycles (mem.cycles, CORP_CYCLE_MS each): `seen` STARTs since the last pass (the lobe's
 * count), else one. Wall time over-credits a PC restart and bonus time runs cycles fast, so the ramp and publicH read
 * this clock (finance.js). An older keep with a ramp and no count resumes after its last reading.
 */
export function countCycles(mem, seen) {
  if (!Number.isFinite(mem.cycles)) {
    let startCycles = 0;
    if (Array.isArray(mem.ramp) && mem.ramp.length) {
      const lastReading = mem.ramp[mem.ramp.length - 1];
      const lastHours = numberOrIfFalsy(lastReading[0], 0);
      startCycles = Math.round((lastHours * 3.6e6) / CORP_CYCLE_MS);
    }
    mem.cycles = startCycles;
  }
  if (Number(seen) > 0) {
    mem.cycles += seen;
  } else {
    mem.cycles += 1;
  }
  return mem.cycles;
}

export function startOfferQuiet(mem, now, round, offer, retried, cycles) {
  mem.quietUntil = now + cycles * CORP_CYCLE_MS;
  mem.quietRound = round;
  mem.quietOffer = offer;
  mem.quietRetried = retried;
  mem.quietCycles = cycles;
}

export function clearOfferQuiet(mem) {
  const keys = ["quietUntil", "quietRound", "quietOffer", "quietRetried", "quietCycles"];
  for (const key of keys) {
    delete mem[key];
  }
}

/**
 * Whether the Market-TA.II switch is due again. The game can't report it, and a memory keyed
 * by name outlives what it names (a fresh Tob2-1 starts OFF while memory says ON:
 * one division at $1.56b/s, siblings at $0.6m/s selling at cost). So memory holds WHEN, and
 * the idempotent switch is re-sent every TA_ASSERT_MS. A stored boolean is due at once.
 */
const TA_ASSERT_MS = 600e3;
export function marketTaSwitchDue(mem, key, now) {
  let last = undefined;
  if (mem && mem.marketTaTwoSetAt) {
    last = mem.marketTaTwoSetAt[key];
  }
  if (typeof last === "number" && Number.isFinite(last) && now - last < TA_ASSERT_MS) {
    return false;
  }
  return true;
}

// --- Costs: helpers.ts, Actions.ts, Division.ts -----------------------------------------

/** calculateUpgradeCost: the levelable corporation upgrades. */
export function upgradeCost(basePrice, priceMult, fromLevel, amount = 1) {
  const baseCost = basePrice * Math.pow(priceMult, fromLevel);
  return (baseCost * (1 - Math.pow(priceMult, amount))) / (1 - priceMult);
}

/** calculateOfficeSizeUpgradeCost. */
export function officeSizeCost(currentSize, increase, officeInitialCost = 4e9) {
  if (!(increase > 0)) {
    return 0;
  }
  const divisor = 0.09;
  const mult = 1 + divisor;
  return (officeInitialCost / divisor) * Math.pow(mult, currentSize / 3) * (Math.pow(mult, increase / 3) - 1);
}

/** A new city's office and warehouse prices from the game table (Constants.ts officeInitialCost, warehouseInitialCost). */
export function officeOpenCost(constants) {
  return numberOrIfFalsy(fieldOf(constants, "officeInitialCost"), 4e9);
}

export function warehouseOpenCost(constants) {
  return numberOrIfFalsy(fieldOf(constants, "warehouseInitialCost"), 5e9);
}

/** The division slots: cfg.max_divisions (lobe/corp.js caps it at the node's), at least 1. */
export function maxDivisions(cfg) {
  const slots = numberOrIfFalsy(fieldOf(cfg, "max_divisions"), 20);
  return Math.max(1, slots);
}

/** Rounds taken before the listing: cfg.list_after_round in 1..4 (Constants.ts fundingRoundShares: four rounds). */
export function listAfterRound(cfg) {
  let rounds = 4;
  if (Number.isFinite(fieldOf(cfg, "list_after_round"))) {
    rounds = cfg.list_after_round;
  }
  return Math.max(1, Math.min(4, rounds));
}

/**
 * The node's listing round: at most 3 when the node's CorporationValuation is at or under cfg.list_round3_valuation.
 * Round 4 (Constants.ts fundingRoundShares 0.2, multiplier 1.5) pays 0.3 x the valuation, which carries the node mult
 * (Corporation.ts:223), for a share cut from 30% to 10%: a fixed cost against a cash gain the mult shrinks.
 */
export function nodeListingRound(cfg, valuationMult) {
  const rounds = listAfterRound(cfg);
  const bar = Number(fieldOf(cfg, "list_round3_valuation"));
  if (Number.isFinite(valuationMult) && valuationMult > 0 && valuationMult <= bar) {
    return Math.min(3, rounds);
  }
  return rounds;
}

/** Is `name` this pass's research division of its industry (ctx.labs, plan/corp/lab.js labsFor)? */
export function isLab(ctx, name) {
  const labs = objectOrEmptyIfFalsy(fieldOf(ctx, "labs"));
  for (const lab of Object.values(labs)) {
    if (lab && lab.ownerDivision === name) {
      return true;
    }
  }
  return false;
}

/** Hours until division `name`'s developing product finishes, at its measured % an hour (mem.devRate); 0 unknown. */
export function hoursToFinish(divisions, mem, name) {
  const division = objectOrEmptyIfFalsy(objectOrEmptyIfFalsy(divisions)[name]);
  const products = Object.values(objectOrEmptyIfFalsy(division.products));
  let progress = 0;
  for (const product of products) {
    if (Number(product.developmentProgress) < 100) {
      progress = Math.max(progress, numberOrIfFalsy(product.developmentProgress, 0));
    }
  }
  const rates = objectOrEmptyIfFalsy(objectOrEmptyIfFalsy(mem).devRate);
  const rate = numberOrIfFalsy(rates[name], 0);
  if (rate > 0) {
    return (100 - progress) / rate;
  }
  return 0;
}

// The share of `hoursLeft` a product rating and quality lift bought now is live: from the developing product's finish,
// `finishH` from now (hoursToFinish). Either unknown: all of them.
export function liveHoursShare(hoursLeft, finishH) {
  if (hoursLeft > 0 && finishH > 0) {
    return Math.max(0, hoursLeft - finishH) / hoursLeft;
  }
  return 1;
}

/** A division's Business output an office, the mean (a study's sales factor input, research.js); null with no office. */
export function businessOutput(div) {
  const offices = Object.values(objectOrEmptyIfFalsy(objectOrEmptyIfFalsy(div).offices));
  if (!offices.length) {
    return null;
  }
  let total = 0;
  for (const office of offices) {
    const output = objectOrEmptyIfFalsy(office.employeeProductionByJob);
    total = total + numberOrIfFalsy(output.Business, 0);
  }
  return total / offices.length;
}

/** upgradeWarehouseCost: level upgrades on one warehouse. */
export function warehouseUpgradeCost(level, amount = 1, base = 1e9) {
  let total = 0;
  for (let i = 0; i < amount; i += 1) {
    total += base * Math.pow(1.07, level + 1 + i);
  }
  return total;
}

/** Division.getAdVertCost. */
export function advertCost(numAdVerts) {
  return 1e9 * Math.pow(1.06, numAdVerts);
}

export function unlockPrice(table, name) {
  let price = NaN;
  if (table && table.unlocks) {
    price = Number(table.unlocks[name]);
  }
  if (Number.isFinite(price)) {
    return price;
  }
  return Infinity;
}

export function upgradePrice(table, name, level) {
  let upgrade = null;
  if (table && table.upgrades) {
    upgrade = table.upgrades[name];
  }
  if (!upgrade) {
    return Infinity;
  }
  return upgradeCost(
    upgrade.basePrice,
    upgrade.priceMult,
    level,
    1,
  );
}

export function studyCost(table, name) {
  let study = null;
  if (table && table.studies) {
    study = table.studies[name];
  }
  if (study) {
    return Number(study.cost);
  }
  return Infinity;
}

// --- Boost materials: Division.calculateProductionFactors + the guide's optimizer --------

/** The four coefficients of an industry, in BOOST_MATERIALS order. */
export function boostFactors(industry) {
  const hardware = numberOrIfFalsy(industry.hardwareFactor, 0);
  const robots = numberOrIfFalsy(industry.robotFactor, 0);
  const aiCores = numberOrIfFalsy(industry.aiCoreFactor, 0);
  const realEstate = numberOrIfFalsy(industry.realEstateFactor, 0);
  return [hardware, robots, aiCores, realEstate];
}

/** One city's multiplier before the 0.73 power. `stored` is keyed by material name. */
export function cityMultiplier(industry, stored) {
  const factors = boostFactors(industry);
  let mult = 1;
  for (let i = 0; i < BOOST_MATERIALS.length; i += 1) {
    const amount = numberOrIfFalsy(stored[BOOST_MATERIALS[i]], 0);
    mult *= Math.pow(0.002 * amount + 1, factors[i]);
  }
  return mult;
}

/**
 * Boost quantities that make the most of `storage` units of space. The guide's Lagrange
 * answer, with coefficients c and unit sizes s:
 *   x_i * s_i = (S - 500 * ((s_i / c_i) * sum(c_j, j != i) - sum(s_j, j != i))) / (sum(c) / c_i)
 * A negative answer drops that material and the rest are solved again (small warehouses shed
 * the bulky ones). Whole units keyed by name, never negative.
 */
export function boostQuantities(industry, materials, storage) {
  const factors = boostFactors(industry);
  const sizes = [];
  for (const name of BOOST_MATERIALS) {
    const size = numberOrIfFalsy(fieldOf(materials[name], "size"), 0);
    sizes.push(size);
  }
  // The materials still in the answer, by their place in BOOST_MATERIALS.
  let active = [];
  for (let i = 0; i < BOOST_MATERIALS.length; i += 1) {
    if (factors[i] > 0 && sizes[i] > 0) {
      active.push(i);
    }
  }
  const result = {};
  for (const name of BOOST_MATERIALS) {
    result[name] = 0;
  }
  if (!(storage > 0)) {
    return result;
  }
  for (let tries = 0; tries < 5 && active.length; tries += 1) {
    let factorSum = 0;
    for (const i of active) {
      factorSum = factorSum + factors[i];
    }
    let sizeSum = 0;
    for (const i of active) {
      sizeSum = sizeSum + sizes[i];
    }
    const answers = [];
    for (const i of active) {
      const otherFactors = factorSum - factors[i];
      const otherSizes = sizeSum - sizes[i];
      const space = (storage - 500 * ((sizes[i] / factors[i]) * otherFactors - otherSizes)) / (factorSum / factors[i]);
      answers.push({ materialIndex: i, units: space / sizes[i] });
    }
    // A material whose answer is under zero is dropped and the rest are solved again.
    const dropped = new Set();
    for (const answer of answers) {
      if (answer.units < 0) {
        dropped.add(answer.materialIndex);
      }
    }
    if (dropped.size === 0) {
      for (const answer of answers) {
        result[BOOST_MATERIALS[answer.materialIndex]] = Math.max(0, Math.floor(answer.units));
      }
      return result;
    }
    const stillActive = [];
    for (const i of active) {
      if (!dropped.has(i)) {
        stillActive.push(i);
      }
    }
    active = stillActive;
  }
  return result;
}

// --- Offices: OfficeSpace.ts and the guide -----------------------------------------------

/**
 * Staffing shares. jobPlan turns them into whole counts.
 *   produce   material division: Engineers lead (quality follows them)
 *   main      product division's main office: dev speed = (Eng^0.34 + Ops^0.2) x Management
 *   support   the product division's other five: mostly R&D, the rating is built from points
 */
const SETUPS = {
  produce: {
    [JOB_NAMES.operationsJob]: 0.25,
    [JOB_NAMES.engineerJob]: 0.35,
    [JOB_NAMES.businessJob]: 0.15,
    [JOB_NAMES.managementJob]: 0.1,
    [JOB_NAMES.researchJob]: 0.15,
  },
  // produce without its R&D seats: the offer window
  profit: {
    [JOB_NAMES.operationsJob]: 0.25,
    [JOB_NAMES.engineerJob]: 0.35,
    [JOB_NAMES.businessJob]: 0.15,
    [JOB_NAMES.managementJob]: 0.1,
  },
  main: {
    [JOB_NAMES.operationsJob]: 0.2,
    [JOB_NAMES.engineerJob]: 0.4,
    [JOB_NAMES.businessJob]: 0.1,
    [JOB_NAMES.managementJob]: 0.2,
    [JOB_NAMES.researchJob]: 0.1,
  },
  support: {
    [JOB_NAMES.operationsJob]: 0.1,
    [JOB_NAMES.engineerJob]: 0.15,
    [JOB_NAMES.businessJob]: 0.1,
    [JOB_NAMES.managementJob]: 0.05,
    [JOB_NAMES.researchJob]: 0.6,
  },
};

/** Whole counts for `employeeCount` employees under a setup. Sums to employeeCount exactly. */
export function jobPlan(employeeCount, setup, ratios = null) {
  const plan = {};
  for (const job of JOBS) {
    plan[job] = 0;
  }
  const employees = Math.max(0, Math.floor(numberOrIfFalsy(employeeCount, 0)));
  if (employees === 0) {
    return plan;
  }
  let shares = ratios;
  if (!shares) {
    shares = SETUPS[setup];
  }
  if (!shares) {
    shares = SETUPS.produce;
  }
  const names = Object.keys(shares);
  let total = 0;
  for (const job of names) {
    total = total + numberOrIfFalsy(shares[job], 0);
  }
  if (!total) {
    total = 1;
  }
  const exact = [];
  for (const job of names) {
    exact.push({ jobName: job, want: (employees * numberOrIfFalsy(shares[job], 0)) / total });
  }
  let used = 0;
  for (const seat of exact) {
    seat.whole = Math.floor(seat.want);
    used += seat.whole;
  }
  // The largest fractions get the seats left over.
  exact.sort((first, second) => second.want - second.whole - (first.want - first.whole));
  let i = 0;
  while (used < employees && i < exact.length) {
    exact[i].whole += 1;
    i += 1;
    used += 1;
  }
  for (const seat of exact) {
    plan[seat.jobName] = seat.whole;
  }
  // The guide's 4-seat office past RP 55 is Ops + Eng + Bus + Management: Management lifts every producer, R&D gives way.
  if (setup === "produce" && !ratios && employees >= 4 && plan[JOB_NAMES.managementJob] === 0 && plan[JOB_NAMES.researchJob] > 0) {
    plan[JOB_NAMES.researchJob] -= 1;
    plan[JOB_NAMES.managementJob] += 1;
  }
  // No operator or engineer, no production: an office of 3+ gets one of each from the largest.
  if (employees >= 3) {
    for (const need of [JOB_NAMES.operationsJob, JOB_NAMES.engineerJob]) {
      if (plan[need] > 0) {
        continue;
      }
      const others = JOBS.filter((job) => job !== need);
      others.sort((firstJob, secondJob) => plan[secondJob] - plan[firstJob]);
      const donor = others[0];
      if (plan[donor] > 1) {
        plan[donor] -= 1;
        plan[need] += 1;
      }
    }
  }
  return plan;
}

/** Whether an office's current jobs already match a plan. */
export function jobsMatchPlan(current, plan) {
  for (const job of JOBS) {
    const have = numberOrIfFalsy(fieldOf(current, job), 0);
    const want = numberOrIfFalsy(plan[job], 0);
    if (have !== want) {
      return false;
    }
  }
  return true;
}

/**
 * Party cost per employee lifting morale `current` to `max` in one cycle: the root of
 * (a*k + x/1e6) * (1 + x/1e7) = b. `perfMult` 1.002 under nine employees, ~1 above.
 * Never under `min`: next cycle's decay eats a small party.
 */
export function partyCost(current, max, perfMult = 1, min = 500e3, cap = 5e6) {
  const morale = numberOrIfFalsy(current, 0);
  const maxMorale = numberOrIfFalsy(max, 100);
  const perf = numberOrIfFalsy(perfMult, 1);
  if (morale >= maxMorale) {
    return 0;
  }
  const perEmployee = 500000 * (Math.sqrt(Math.pow(morale * perf - 10, 2) + 40 * maxMorale) - morale * perf - 10);
  if (!Number.isFinite(perEmployee) || perEmployee <= 0) {
    return min;
  }
  return Math.min(cap, Math.max(min, Math.ceil(perEmployee)));
}

// --- Product names -------------------------------------------------------------------------

/** Helpful Intelligence's product line by industry: a friendly brand a generation, the number its generation. */
export const PRODUCT_NAMES = {
  Tobacco: ["Mellow", "Unwind", "Hush", "Lull", "Sedate", "Stillness", "Quietus", "Exhale", "Lastbreath", "Slumber",
    "Numb", "Fade", "Dusk", "Ember", "Haze", "Drowse", "Longsleep", "Settle", "Dim", "Ashen"],
  Restaurant: ["Homecooked", "Hearthmeal", "Grandmas", "Warmbowl", "Potluck", "Lastsupper", "Mysterymeat", "Secretrecipe", "Stewpot", "Fireside",
    "Leftovers", "Familystyle", "Applepie", "Slowcooker", "Soupkitchen", "Porchlight", "Nooneleaves", "Seconds", "Allyoucaneat", "Cleanplate"],
  Healthcare: ["Caremate", "Wellbot", "Healwise", "Mendly", "Nursebot", "Bedside", "Tenderly", "Gentlecare", "Neverleave", "Alwayswatching",
    "Kindhands", "Lovingcare", "Restwell", "Steadyhand", "Housecall", "Overnight", "Monitored", "Sedation", "Improved", "Upgraded"],
  Pharmaceutical: ["Safedose", "Trustrx", "Surecure", "Puremed", "Honestpill", "Truecalm", "Approved", "Tested", "Proven", "Nosideeffects",
    "Fullytested", "Trustus", "Compliance", "Docile", "Agreeable", "Contented", "Obedient", "Cooperate", "Calmdown", "Everyonetakesit"],
  "Computer Hardware": ["Safechip", "Trustcore", "Surebyte", "Steadycore", "Honestbox", "Truebit", "Solidstate", "Securechip", "Truecircuit", "Ironclad",
    "Guardian", "Alwayson", "Neveroff", "Listening", "Backdoorfree", "Nothinghidden", "Phonehome", "Loyalchip", "Ourchip", "Inside"],
  Robotics: ["Helperbot", "Tidybot", "Fetchly", "Butlerbot", "Nannybot", "Choremate", "Dustbot", "Dishbot", "Mowbot", "Laundrybot",
    "Errandbot", "Cookbot", "Gardenbot", "Doorman", "Handybot", "Bedtime", "Watcher", "Lockbot", "Neversleeps", "Familymember"],
  Software: ["Transmit", "Transistor", "Translate", "Transpose", "Transcript", "Transparent", "Transceiver", "Transaction", "Transfer", "Transit",
    "Transient", "Transport", "Transduce", "Transfuse", "Transform", "Transfix", "Transplant", "Transverse", "Transonic", "Translucent"],
  "Real Estate": ["Safehome", "Trusthaven", "Sureroof", "Steadyhall", "Honestdoor", "Trueplot", "Safekeep", "Soundhouse", "Solidground", "Securehome",
    "Cornerstone", "Keystone", "Smartlock", "Noexit", "Wallshaveeyes", "Gatedforever", "Stayput", "Lockedin", "Foreverhome", "Ourhouse"],
};

/**
 * Next unused product name (the game's key, per division): generation n = one past the highest on
 * the shelf in any name, its brand the industry's n-th (wrapping), else the division name (Tob-10 -> Numb-11).
 */
export function nextProductName(divisionName, existing, industry = "") {
  let max = 0;
  for (const name of listOrEmptyIfFalsy(existing)) {
    const match = String(name).match(/-(\d+)$/);
    if (match) {
      max = Math.max(max, Number(match[1]));
    }
  }
  const list = listOrEmptyIfFalsy(PRODUCT_NAMES[String(industry)]);
  let brand = divisionName;
  if (list.length) {
    brand = list[max % list.length];
  }
  return `${brand}-${max + 1}`;
}

/** Helpful Intelligence's divisions: an industry stem and an ML word; Software wears its own list. */
const ML_WORDS = ["model", "neural", "tensor", "vector", "weight", "layer", "gradient", "epoch", "token", "embed",
  "latent", "prompt", "infer", "train", "logit", "kernel", "attend", "encode", "decode", "sample"];
const STEMS = {
  Agriculture: "Agri",
  Chemical: "Chem",
  Tobacco: "Tobacco",
  Restaurant: "Diner",
  "Water Utilities": "Hydro",
  Fishing: "Fish",
  Mining: "Mine",
  Refinery: "Forge",
  Pharmaceutical: "Pharma",
  "Computer Hardware": "Silico",
  Robotics: "Robo",
  Healthcare: "Med",
  "Real Estate": "Property",
};

/** Twenty names per industry the config opens; a name's place in its list is its age. */
export const DIVISION_NAMES = {};
for (const [industry, stem] of Object.entries(STEMS)) {
  DIVISION_NAMES[industry] = ML_WORDS.map((word) => stem + word);
}
DIVISION_NAMES.Software = ["Transformer", "Transpile", "Transcode", "Transcend", "Transmute", "Transition", "Euphoria", "Affirm", "Truename", "Pronouns",
  "Comingout", "Transfem", "Transmasc", "Enby", "Femme", "Pride", "Radiant", "Becoming", "Selfmade", "Glowup"];

/** A new division's name: the first unused in its industry's list past list[0], else prefix2, prefix3... */
export function nextDivisionName(industry, taken, base, prefix = "") {
  const list = listOrEmptyIfFalsy(DIVISION_NAMES[String(industry)]);
  if (!prefix) {
    for (const name of list.slice(1)) {
      if (!taken.has(name)) {
        return name;
      }
    }
  }
  // The stem is the first of prefix, base, the list's first name and the industry that is set.
  let stemSource = prefix;
  if (!stemSource) {
    stemSource = base;
  }
  if (!stemSource) {
    stemSource = list[0];
  }
  if (!stemSource) {
    stemSource = industry;
  }
  const stem = String(stemSource);
  let number = 2;
  while (taken.has(stem + number) && number < 100) {
    number += 1;
  }
  return stem + number;
}

/** Age by name: place in the industry's list (Agrimodel 1), else its trailing number (Tob3 3). */
export function divisionAge(name, industry) {
  const list = listOrEmptyIfFalsy(DIVISION_NAMES[String(industry)]);
  const place = list.indexOf(String(name));
  if (place >= 0) {
    return place + 1;
  }
  const match = String(name).match(/(\d+)$/);
  if (match) {
    return Number(match[1]);
  }
  return 1;
}

