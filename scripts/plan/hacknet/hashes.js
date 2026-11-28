// plan/hacknet/hashes.js: the hash lot prices (HashUpgrade.ts getCost) the lobe (lobe/hacknet.js) spends its hashes on.
// plan/hacknet.js re-exports them. Pure, 0 GB.

export const DOLLARS_PER_HASH = 1e6 / 4; // "Sell for Money": 4 hashes for $1m, the floor of a hash
// HashUpgradesMetadata costPerLevel; getCost(L, n) = cpl * 0.5 * n * (n + 2L + 1); Sell for Money flat 4
export const HASH_COST_PER_LEVEL = {
  "Sell for Money": 0,
  "Sell for Corporation Funds": 100,
  "Improve Studying": 50,
  "Improve Gym Training": 50,
  "Exchange for Corporation Research": 200,
  "Exchange for Bladeburner Rank": 250,
  "Exchange for Bladeburner SP": 250,
  "Generate Coding Contract": 25
};
/** Cost of `count` more lots of `upgrade` at `level`. */
export function lotCost(upgrade, level, count = 1) {
  if (upgrade === "Sell for Money") {
    return 4 * count;
  }
  let costPerLevel = 0;
  if (HASH_COST_PER_LEVEL[upgrade]) {
    costPerLevel = HASH_COST_PER_LEVEL[upgrade];
  }
  let startLevel = 0;
  if (level) {
    startLevel = level;
  }
  return costPerLevel * 0.5 * count * (count + 2 * startLevel + 1);
}
