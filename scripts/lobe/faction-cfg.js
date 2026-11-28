// lobe/faction-cfg.js: the faction lobe's tactical DEFAULTS (owner "faction"). 0 GB, imports nothing.
// The defaults here are the values used: the brain sends order.configuration null and nothing reads os-overrides.txt; the lobe never reads a file.
// Strategy is not here: the rep goals are the brain's (brain/orders.js).
// Gotcha: no key may be an ns leaf name.

export const DEFAULTS = {
  reportMs: 5000, // report cadence (kit: <= 1 per reportMs, >= 1 per 2x)
  passMs: 5000, // one pass: the brain's full pass writes WORLD's rep readings at about this pace
  windowMin: 10, // the measured window a rep rate is read over (the progress check's grind window)
  minSpanMin: 1, // a window shorter than this is no rate yet
  stepS: 30, // one sample per faction at most this often
  minDonate: 1e6, // smaller donations are not worth a screen errand
  donateKeep: 0, // money the donations leave in hand (the money plan owns spendable)
};
