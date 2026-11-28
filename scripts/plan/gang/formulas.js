// plan/gang/formulas.js: the gang's constants and the parts of Gang/formulas/formulas.ts the
// lobe reads (the stat weight, the wanted penalty, the recruit bar). Pure, 0 GB.
// Gotchas: read member stats as m["hack"]: a dotted `.hack` bills ns.hack to every importer. No `grow` names.

import { numberOrZero } from "/core/helpers.js";

/** The six member stats, in the game's order and short names. */
export const MEMBER_STATS = ["hack", "str", "def", "dex", "agi", "cha"];

/** GangConstants at v3.0.1 (Gang/data/Constants.ts, Gang.ts:316-323). */
export const MAX_MEMBERS = 12;
export const FREE_MEMBERS = 3;
export const RECRUIT_BASE = 5;

/** Gang cycles run five a second. */
export const CYCLES_PER_SECOND = 5;

/** Power and territory move once every 100 cycles (GangConstants.CyclesPerTerritoryAndPowerUpdate). */
export const CYCLES_PER_POWER_UPDATE = 100;

/** Each rival gang's additive power factor (Gang/data/power.ts). */
export const RIVAL_POWER_FACTORS = {
  "Slum Snakes": 1,
  Tetrads: 2,
  "The Syndicate": 2,
  "The Dark Army": 2,
  "Speakers for the Dead": 5,
  "The Black Hand": 5,
  NiteSec: 2,
};

export const TASK_VIGILANTE = "Vigilante Justice";
export const TASK_ETHICAL = "Ethical Hacking";
export const TASK_TRAIN_COMBAT = "Train Combat";
export const TASK_TRAIN_HACKING = "Train Hacking";

/** The seven host factions (GangConstants.Names), cheapest to join first; hacking hosts last. */
export const GANG_FACTIONS = [
  "Slum Snakes",
  "Tetrads",
  "The Syndicate",
  "The Dark Army",
  "Speakers for the Dead",
  "The Black Hand",
  "NiteSec",
];

export function trainTaskFor(isHacking) {
  if (isHacking) {
    return TASK_TRAIN_HACKING;
  }
  return TASK_TRAIN_COMBAT;
}

/** The wanted-cleaning task for this kind of gang. Both kinds may run Vigilante. */
export function cleanTaskFor(isHacking, taskNames = []) {
  if (isHacking && taskNames.includes(TASK_ETHICAL)) {
    return TASK_ETHICAL;
  }
  return TASK_VIGILANTE;
}

/** A task's stat weight for a member: the sum the respect, wanted and money gains start from (formulas.ts:17-23). */
export function statWeightOf(member, task) {
  let weight = 0;
  for (const stat of MEMBER_STATS) {
    weight += (numberOrZero(task[`${stat}Weight`]) / 100) * numberOrZero(member[stat]);
  }
  return weight;
}

/** respect / (respect + wanted). Every gain is multiplied by it. */
export function wantedPenalty(gang) {
  const respect = numberOrZero(gang.respect);
  const wanted = numberOrZero(gang.wantedLevel);
  if (respect + wanted > 0) {
    return respect / (respect + wanted);
  }
  return 1;
}

/** Respect for the next recruit (Gang.ts): 0 for the first three, then 5^(members - 2). */
export function recruitRespectNeeded(count) {
  const memberCount = numberOrZero(count);
  if (memberCount < FREE_MEMBERS) {
    return 0;
  }
  if (memberCount >= MAX_MEMBERS) {
    return Infinity;
  }
  return Math.pow(RECRUIT_BASE, memberCount - FREE_MEMBERS + 1);
}
