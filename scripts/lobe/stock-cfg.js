// lobe/stock-cfg.js: the stock lobe's DEFAULTS (owner "stock"): the tick, and the tactics of the push before the 4S API
// (sizing, the bars plan/stock/no4s.js reads as `r`). 0 GB, imports nothing.
// The trader (plan/stock/trader.js) holds its own constants.
// The defaults here are the values used: the brain sends order.configuration null and nothing reads os-overrides.txt; the
// lobe never reads a file.
// Gotcha: no key may be an ns leaf name; read keys with brackets when in doubt.

export const DEFAULTS = {
  reportMs: 6000, // one report per market tick
  pollMs: 1000, // command poll between market ticks
  tickWaitMs: 7000, // with no market tick this long the book is read anyway (the report, the requests)
  // trading
  minOpen: 5e7, // smallest push open, and the value under which a side with no kind on record is a gift
  topUp: 0.25, // a push position grows only by this share of itself or more (each leg damages)
  pushFirstSymbol: "JGN", // the push symbol while it is pushable
  flipEdge: 0.05, // a push turns side when the filter's edge passes this the other way
  shortRearm: 0.5, // a short push closes to reopen bigger once its equity buys this share more shares (a short tops out at 2x)
  pushStallMs: 300000, // a push whose live legs read no points this long ends: a held side closes and the filter takes the book back
  pushHoldMs: 60000, // a filter side opened this recently is not closed for the push
  pushShortEdge: 0.3, // on the only earner the primary pushes long unless the filter's edge is under -this
  // the push gate, the rests and the stop (plan/stock/no4s.js)
  agreeEdge: 0.08, // a push opens only when the trader's edge backs its side by more
  reopenPauseMs: 450000, // one cycle (75 x 6 s): no reopen on the side a push stop closed
  pushStopWide: 0.3, // a push with a live, working leg stops only this far under cost: the forecast leads the price
  pushTrailArm: 0.5, // a push side this far past cost (+50%) is a pump: its stop trails the peak from here
  pushTrailFraction: 0.25, // ... this far back from the peak
  pushRestMs: 600000, // a stopped push side reopens no sooner; after an unheld push ends, no push picks a symbol sooner
  promotedStopMs: 1800000, // a stock promoted this recently stops on its promoted move (dark net charges keep 0.4 a cycle: about 4 cycles)
  stopLoss: 0.2, // flattest stop, net fraction of cost
  stopTicks: 5, // stop = this many max moves (mv), clamped to [stopMin, stopLoss]
  stopMin: 0.05,
};
