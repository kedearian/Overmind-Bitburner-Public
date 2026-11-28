// lobe/hgw-cfg.js: the HGW lobe's tactical DEFAULTS (owner "hgw"). 0 GB, imports nothing.
// The defaults here are the values used: the brain sends order.configuration null and nothing reads os-overrides.txt; the
// lobe never reads a file. Strategy: the lend, the bar, reserves and
// pads are the brain's, not knobs here.
// Gotcha: no key may be an ns leaf name (`share`, `hack`, ...): keys are read after a dot.

export const DEFAULTS = {
  reportMs: 5000, // report cadence (kit: <= 1 per reportMs, >= 1 per 2x)
  intervalMs: 200, // tick
  batchGapMs: 120, // landing gap between legs, the adaptive ceiling
  batchGapMinMs: 40, // the gap floor steerBudget may narrow to while slots bind
  desyncTicks: 3, // floor breaches in a row before a desync is called
  legs: "auto", // 4 HWGW, 3 HGW, auto plans both
  hackFractionMax: 0.99, // most of a server one batch takes
  pushFractionMax: 0.99, // the same on a host with a stock push
  growCushion: 0.02, // grow sized for the hack plus this share of max money
  preppedSecuritySlack: 0.02, // security over min that still counts as prepped
  preppedMoneyFraction: 0.99, // money share that counts as prepped
  maxTargets: 64, // most targets served at once
  gbPerTarget: 64, // pool a target needs to be worth opening
  prepHorizonMin: 30, // prep payback horizon floor (minutes) when the order has none
  prepShareMax: 0.3, // most of the pool prep waves of non-lead targets hold
  maxWorkerProcs: 40000, // process budget ceiling
  processBudgetStart: 10000, // process budget at start
  maxExecsPerTick: 250, // exec calls per tick
  lagToleranceMs: 50, // steady sleep overshoot that counts as trouble
  spareResizeHigh: 1.4, // a spare worker over this share of its right size is replaced
  harvestMarginMs: 5000, // a harvest hack lands this far inside harvestByAt
};
