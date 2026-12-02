// lobe/corp-cfg.js: the corp lobe's tactical DEFAULTS (owner "corp"). 0 GB, imports nothing.
// The defaults here are the values used: the brain sends order.configuration null and nothing reads os-overrides.txt; keys stay
// snake_case so one grep finds them.
// The founding, the tribute pair and the requests for our money are the brain's; the company (rounds, listing, dividend
// rate) is the lobe's own (plan/corp/orders.js).
// Gotcha: no key may be an ns leaf read after a dot.

export const DEFAULTS = {
  reportMs: 5000,
  passMs: 1000, // report cadence; poll for the corp's START state
  passBudgetMs: 50, // the growth allocator's CPU budget per pass; the game never stalls for the corp
  growth_pass_share: 1, // the growth allocator spends at most this share of the funds left a pass; the reserve still stands
  office_step_share: 0.1, // an office step is this share of its seats (3 at least)
  childTimeoutMs: 20000, // a child that has not answered by then fails its group
  shopMs: 300000, // purchases re-read every 5 min (they change only when we buy)
  // the divisions, in order (names are ours; other names are matched by industry)
  divisions: [
    { industry: "Agriculture", name: "Agrimodel", round: 1 },
    {
      industry: "Chemical",
      name: "Chemmodel",
      round: 2,
      support: true,
    },
    { industry: "Tobacco", name: "Tobaccomodel", round: 3 },
  ],
  main_city: "Sector-12",
  software_division: true,
  software_free_share: 1e-3, // rule: one Software division once public and near free (plan/corp/showcase.js)
  product_divisions_max: 8,
  product_divisions_fill: true,
  product_division_industry: "Tobacco",
  product_division_prefix: "",
  product_division_open_multiple: 4,
  private_product_divisions_max: 8,
  private_division_offer_multiple: 3, // rule: earners claim husk slots private
  husk_divisions: 2,
  husk_industry: "Restaurant",
  husk_prefix: "Husk",
  husk_from_round: 3, // empty valuation divisions, x1.1 each
  feeder_divisions_max: 6,
  max_divisions: 20,
  feeder_per_product: 2,
  feeder_gap_min: 10, // Agri 2 a Tobacco, Chem by ratio, 10 min apart
  round_cities: 6,
  city_working_capital: 2e9,
  ready_offer_multiple: 10, // only setup money missing and the offer pays it 10x over: the round is ready
  round_max_hours: [3, 3, 4, 4],
  products_before_offer: [0, 0, 0, 1, 1], // rounds 3 and 4 wait for the first product
  offer_patience_minutes: 20,
  offer_quiet_cycles: 11,
  // the offer rule (plan/corp/orders.js): once ready, the cap, the floor, the target, then past the
  // patience accept_on_ready, the stall or the profit flat, each at or over round_min_offer without the husks
  offer_growth_floor: 0.05,
  round_min_offer: [50e9, 200e9, 200e9, 500e9],
  accept_on_ready: [1],
  // dividends: the pricer sets the base rate (payout vs growth over the hours left), capped at
  // dividend_max (10%); the ladder is the fallback (orders.js dividendFor). From rich_profit_per_s
  // of profit the corp pays rich_dividend and keeps the rest to grow.
  dividend_max: 0.1,
  rich_profit_per_s: 1e15,
  rich_dividend: 0.9,
  dividend_ladder: [[1.5, 0.001], [1.25, 0.005], [0, 0.01]],
  dividend_rate: 0.01,
  // the tribute pair is bought from funds once they hold this many times its price left, on a node with the
  // normal cut; fewer where the node cuts dividends harder (plan/corp/orders.js)
  tribute_funds_multiple: 10,
  // storage, inputs, boosts (fractions)
  input_storage_fraction: 0.1,
  input_margin: 1.2,
  buy_smart_supply: true,
  custom_ta2: true,
  output_storage_fraction: 0.2,
  boost_storage_fraction: 0.8,
  boost_storage_fraction_product: 0.5,
  boost_fraction: 0.5,
  // money discipline
  reserve_seconds: 60,
  reserve_min: 1e9,
  setup_save_seconds: 3600,
  save_seconds: 120,
  // growth: one loop prices every lever over the hours left (plan/corp/allocate.js); no budget shares.
  // Design and marketing start at product_invest_min and double while they pay; the fraction is the fallback before
  // any product has sold; a product's life is (slots - 1) measured development times, product_life_hours until then
  product_invest_fraction: 0.01,
  product_invest_min: 1e9,
  product_life_hours: 3,
  main_office_multiple: 5, // the top earner's main office is the first office step under this many times its division's largest other office
  research_stat_fraction: 0.5,
  research_prod_fraction: 0.5,
  // a stall: sell the least-invested spare division after stall_minutes
  stall_minutes: 5,
  stall_shed_gap_minutes: 10,
  list_after_round: 4,
  list_at_profit: 1e15, // list after this many rounds; rule: from $1q/s of profit, no more rounds
  // a node whose CorporationValuation is at most this lists after round 3. The offer scales with the
  // mult but the 20% it buys does not: round 4 cuts our dividend share from 30% to 10% (Corporation.ts:189-195)
  list_round3_valuation: 0.2,
  // the warehouse-first spike (plan/corp/snipe.js and its drone): "off" | "path" (any other throws). The hold: minutes a
  // round's strike may wait (funds, a division, the drone's pad) before the round goes to the normal build unsniped;
  // installs wait on it (brain corpStrike), and a paused corp earns little, so it is short
  snipe: "path",
  snipe_hold_minutes: 3,
};
