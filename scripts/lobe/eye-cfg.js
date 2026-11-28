// lobe/eye-cfg.js: the Eye's DEFAULTS (owner "eye"). Imports nothing, 0 GB.
// Drawing knobs only; the Eye decides nothing. Flat keys; the defaults here
// are the values used: the brain sends order.configuration null and nothing reads os-overrides.txt.

export const DEFAULTS = {
  reportMs: 5000, // heartbeat to the brain (kit: <= 1 per reportMs, >= 1 per 2 x reportMs)
  tickMs: 1000, // peek WORLD and repaint this often
  worldStaleMs: 30000, // WORLD older than this = brain absent
  maxLines: 34, // dock height in lines of the game font
  pressGapMs: 1500, // a second press of one button inside this gap is ignored (double click)
  timeZone: "America/Chicago", // every time the Eye shows (the brain keeps UTC/epoch); an IANA zone
};
