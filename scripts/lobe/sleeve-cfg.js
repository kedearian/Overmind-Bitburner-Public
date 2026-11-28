// lobe/sleeve-cfg.js: the sleeve lobe's DEFAULTS (owner "sleeve"). 0 GB, imports nothing.
// These are the values the lobe runs on. The brain sends order.configuration as null, and the lobe reads no file.
// Gotcha: no key may be an ns leaf name (`share`, `hack`, `travel`...), because keys are read after a dot.

export const DEFAULTS = {
  reportMs: 5000, // report cadence (kit: <= 1 per reportMs, >= 1 per 2x)
  intervalMs: 2000, // pass cadence
  maxSetsPerTick: 8, // most task changes pressed in one tick (a full stable)
  memoryTarget: 100, // memory the Covenant buys up to
  measureS: 60, // the exp window a body's measured rate needs (supply.stat null before it)
  droneTimeoutMs: 20000, // the hand (sleeve-shop) must answer inside this, or the run counts as failed
};
