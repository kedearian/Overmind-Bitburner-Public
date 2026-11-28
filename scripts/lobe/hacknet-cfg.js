// lobe/hacknet-cfg.js: the hacknet lobe's tactical DEFAULTS (owner "hacknet"). 0 GB, imports nothing.
// The defaults here are the values used: the brain sends order.configuration null and nothing reads os-overrides.txt; the lobe
// never reads a file. Strategy is not here: the budget, the payback horizon and the priced hash
// requests are the brain's (plan/hacknet.js, owner "hacknetPlan"). Gotcha: no key may be an ns leaf name.

export const DEFAULTS = {
  reportMs: 5000, // report cadence (kit: <= 1 per reportMs, >= 1 per 2x)
  passMs: 10000, // one pass; hashes accrue slowly and a fleet buy is never urgent
  maxLots: 500, // most lots of one hash upgrade or sale per pass (a sale of 500 lots is $500m); the last call sells the whole store
  // (selling every hash the moment it lands leaves none for the upgrades)
};
