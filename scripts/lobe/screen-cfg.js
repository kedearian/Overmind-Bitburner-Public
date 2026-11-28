// lobe/screen-cfg.js: the screen lobe's DEFAULTS (owner "screen"). Imports nothing, 0 GB.
// Tactical knobs only (timings, polls, casino and infiltration play); what to do and
// when is the brain's. Flat keys; casino*/infil* fold into ctx.configuration.casino/.infil.
// The defaults here are the values used: the brain sends order.configuration null and nothing reads os-overrides.txt.

export const DEFAULTS = {
  reportMs: 5000, // report cadence (kit: <= 1 per reportMs, >= 1 per 2 x reportMs)
  idleMs: 1000, // tick while idle
  relaunchDelayMs: 3000, // install/breach: first look of the relaunch timer
  relaunchDeadlineMs: 180000, // ...and how long it keeps looking for a terminal
  breachWaitMs: 600000, // breach: how long the portal walk waits for the BitVerse
  backdoorMs: 120000, // backdoor: poll the terminal for "successful" this long at least
  backdoorEveryMs: 500,
  neurofluxMaxBuys: 30, // buyAugs: most NeuroFlux levels in one job when neurofluxUntilRefused
  augBuyMs: 2500, // buyAugs: the longest one buy waits (the confirm's 6 polls and the Owned card's 30, at 50 ms), with room to render
  augPageMs: 10000, // buyAugs: the longest one page open waits (openPage's 3 x 40 polls, the card's 20 and Sort by Cost's 40, at 50 ms)
  // lobe/screen/casino.js as ctx.configuration.casino.<key> (job data wins for stopAtWon, betFraction, maxS)
  casinoStopAtWon: 1e10,
  casinoBetFraction: 0.25,
  casinoMaxS: 900,
  casinoRouletteMin: 25e3,
  casinoMaxBet: 1e7,
  casinoRelearnMax: 3,
  casinoReseatMax: 2,
  // lobe/screen/infil.js as ctx.configuration.infil.<key>
  infilPollMs: 40,
  infilNavTries: 60,
  infilIntroTries: 100,
  infilRunMaxMs: 150000,
  infilHospitalTries: 10,
};
