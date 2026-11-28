// lobe/go-cfg.js: the go lobe's tactical DEFAULTS (owner "go"). 0 GB, imports nothing.
// The defaults here are the values used: the brain sends order.configuration null and nothing reads os-overrides.txt; the lobe
// never reads a file. Which bonus is worth the hours is the
// brain's; opponent and board are the lobe's (plan/go/subnet.js); cheats are dropped.
// Gotcha: no key may be an ns leaf name (`share`, `hack`, ...).

export const DEFAULTS = {
  reportMs: 5000, // report cadence (kit: <= 1 per reportMs, >= 1 per 2x)
  turnMs: 20, // wait between turns while a game runs (the AI's waitCycles set the pace)
  idleMs: 5000, // wait while no subnet is wanted
  patienceMs: 30000, // the opponent's silence before the subnet is abandoned (a restart loses its promise)
  maxRerolls: 3, // free re-deals of a bad handicap before our first move (plan/go/rules.js)
  rerollWaitMs: 400, // wait before a re-deal: a reset in the same game tick deals the same offline nodes
  refusedMs: 600000, // an opponent the game refused (the daemon with no pill) sits out this long
  searchMs: 250, // expectimax budget a move (7x7 and up)
  searchWidth: 8, // our moves searched per ply
  searchPlies: 4, // deepest pass
  opponentSamples: 12, // AI rolls per board on the first passes
  opponentSamplesMax: 48, // rolls on the last pass
  sliceMs: 40, // work between yields to the browser
  mctsSizes: [5], // the board sizes MCTS plays
  mctsMs: 200, // MCTS budget a move; do not cut it
  mctsPlayouts: 0, // a fixed count instead (tests)
  mctsOpeningPlies: 2, // first moves get the opening scale
  mctsOpeningScale: 4, // budget multiplier there
  mctsEarlyStop: true, // stop once the leader can't be caught (22% fewer playouts, same games)
  knownReplies: true, // search with the AI's reply known from the playtime clock, sent on the tick it picked (plan/go/known.js)
};
