// lobe/dnet-cfg.js: the dark net lobe's and agents' tactical DEFAULTS (owner "dnet"). 0 GB.
// The defaults here are the values used: the brain sends order.configuration null and nothing reads os-overrides.txt; the
// lobe republishes it to the agents in the DNET_MAZE view (agents read no file), and the view's
// cfg wins over plan/dnet/policy.js AGENT_DEF (the drones' fallback before the first view).
// Strategy (net on/off, the farm GB grant, the priced maze/promote/money requests) is the brain's;
// phishing, promote sizing and the measure window are the lobe's. No key may be an ns leaf name.

export const DEFAULTS = {
  reportMs: 5000, // report cadence
  passMs: 1000, // lobe pass: drain DNET_FIND, publish the view, keep the door staffed
  promoteCharges: 5000, // charges held at the cycle low point (3.05x volatility) for a promote request
  agentPassMs: 5000, // one scout/loot pass
  crackBudget: 520, // attempts one server may cost (covers all 24 models; worst 498, 8-char timing)
  // guesses sent before one heartbleed reads the answers. A read costs 1.5 attempts and the heavy solvers send 16-62
  // probes a step. The 200-line log holds 24 answers plus noise (one noise line per 3 s at depth 28).
  batch: 24,
  heldRetryMs: 600000, // a held server is skipped this long (charisma marks end sooner)
  crackTimeCapMs: 900000, // skip a server whose worst-case crack time is longer (not while digging)
  claimMs: 45000, // advisory claim lease on a server being worked
  freeThreadsMax: 128, // one free drone per target, every thread that fits up to this (2.7 GB each)
  pushAfterS: 90, // the dig's deepest row unchanged this long while digging: the frontier pushes a neighbor across the gap
  pushThreads: 32, // push drone threads (5.6 GB each): 32 x 1.4%/call at charisma 2800, difficulty 7 = 3 calls, 18 s
  pushMaxCalls: 60, // a push that has not moved its target by then stops (charge formula wrong, or a stationary target)
  // scout threads: threadCap(maxRam, base, top, threadGb). An auth divides by 1 + 0.2 (t - 1): 32 threads crack 1.8x
  // faster than 16. The push pad's host and the lab's neighbours stay at scoutThreads (policy.js isPadRow, scout.js settle).
  scoutThreads: 4,
  scoutThreadsMax: 32,
  // phishing pays 50 exp a thread per 6.7 s pass at charisma 200, noise beside the farm: 2-4 threads (12-24 GB)
  // leave a 128 GB host room for a push drone (5.6 GB a thread) and the free drones
  lootThreads: 2,
  lootThreadsMax: 4,
  threadGb: 8,
  labThreads: 128, // walker threads: a move's time / (1 + 0.2 per thread above one): 128 give /26.4, 32 give /7.2
  linkRetryMs: 600000,
  promoteRamShare: 0.5, // most of a server propaganda may take
  agentStaleMs: 90000, // an agent row older than this is gone (three 30 s farm rows)
  sweepMs: 60000, // drop book rows of deleted servers this often
  // a bleed pays per call, so processes set the rate: 64 cap it near 2.0m exp/s with RAM free.
  // read farm.expPerS before raising it past 128
  farmMaxProcs: 128,
  farmMinThreads: 4,
  farmFloorMs: 28, // shortest bleed call in ms (worker/dnet/farm.js, 26 procs); threads past it buy nothing
  farmRegrow: 1.5,
// the farm takes a new shape only for this gain in exp rate or in RAM freed
};
