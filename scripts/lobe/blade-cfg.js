// lobe/blade-cfg.js: the blade lobe's DEFAULTS (owner "blade"): its cadences and meter windows. 0 GB, imports nothing.
// These are the values the lobe runs on. The brain sends order.configuration as null, and the lobe reads no file.
// The numbers the rules use are in plan/blade/tactics.js.
// Gotcha: no key may be an ns leaf name (`share`, `hack`, `run`, `window` ...).

export const DEFAULTS = {
  reportMs: 5000, // report cadence (kit: <= 1 per reportMs, >= 1 per 2x)
  tickMs: 1000, // pass while joined: the division processes once a game second
  passMs: 5000, // pass while waiting to join or without the API
  cityMs: 30000, // the six cities re-read and ranked (population moves slowly)
  rankWindowS: 600, // realised rank/s over this many division-running seconds
  rankMinS: 60, // under this span rankPerS is unknown (null)
  rankSampleS: 15, // a new rank row at most this often (running seconds)
  gapMaxS: 60, // a pass gap longer than this counts no seconds (lobe was not running)
};
