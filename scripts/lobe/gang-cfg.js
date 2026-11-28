// lobe/gang-cfg.js: the gang lobe's DEFAULTS (owner "gang"). 0 GB, imports nothing.
// The defaults here are the values used: the brain sends order.configuration null and the lobe never reads a file.
// Gotcha: no key may be an ns leaf name (`share`, `hack`, ...).

export const DEFAULTS = {
  reportMs: 5000, // report cadence (kit: <= 1 per reportMs, >= 1 per 2x)
  passMs: 2000, // one pass; the game processes a gang every 2 s
  priceMs: 30000, // gear prices re-read (the discount moves slowly)
  gearMs: 60000, // time between gear passes
  ascendGain: 1.25, // ascend the best member at this gain
  terrorMargin: 150, // Terrorism once statWeight - 144 passes this: its wanted is then under 1% of its respect
  cleanUnder: 0.95, // the weakest member cleans while the wanted penalty is under this
  warChance: 0.75, // territory warfare engages while the clash win chance against every rival is at least this
  warCrew: 6, // members on Territory Warfare once the gang is full and the win chance is in reach
};
