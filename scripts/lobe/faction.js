// lobe/faction.js: the faction lobe (v3/spec/v7.md). We take the brain's rep goals ("get N rep at F"), measure each
// goal's rep rate and price a donation where favor allows. We never pick a goal and never change one. The brain picks the
// work slot and the trades itself, and its money plan pays the donation we offer.
// Order: goals, want {facts}. WORLD: rep readings, cash.
// Reports state {act, donations, donateOwed} and progress [{goal, rate, hoursToGoal, onTrack, short}]
// every pass; the rep samples ride keep, so a restart keeps its window.
// RAM: base 1.6 only (lobe/kit.js port reads; the tactics are pure).

import { startLobe } from "/lobe/kit.js";
import { DEFAULTS } from "/lobe/faction-cfg.js";
import { planDonations } from "/lobe/faction/tactics.js";

/** What WORLD gives the tactics: {rep, cash}. */
export function repAndCash(world) {
  let rep = {};
  if (world && world.rep) {
    rep = world.rep;
  }
  let cash = null;
  if (world && world.view && world.view.money) {
    cash = world.view.money.cash;
  }
  return { rep: rep, cash: cash };
}

/** @param {NS} ns */
export async function main(ns) {
  const kit = startLobe(ns, { name: "faction", reportMs: DEFAULTS.reportMs });
  let cfg = { ...DEFAULTS };
  let memory = null;
  for (;;) {
    await kit.tick(cfg.passMs);
    const order = kit.order;
    if (kit.stopping || (order && order.mode === "stop")) {
      let stopReason = "stop";
      if (kit.stopWhy) {
        stopReason = kit.stopWhy;
      }
      kit.bye(stopReason);
      return;
    }
    for (const job of kit.jobs) {
      kit.done(job.id, false, "unknownCmd");
    }
    if (!order || order.mode === "wait") {
      continue;
    }
    let orderCfg = {};
    if (order.configuration) {
      orderCfg = order.configuration;
    }
    cfg = { ...DEFAULTS, ...orderCfg };
    if (memory === null) {
      // a restart resumes its window
      if (order.keep && typeof order.keep === "object") {
        memory = order.keep;
      } else {
        memory = {};
      }
    }
    try {
      const result = planDonations(
        order,
        repAndCash(kit.world),
        memory,
        cfg,
      );
      memory = result.lobeMemory;
      kit.report(result.state, {
        mode: "run",
        why: result.why,
        progress: result.progress,
        keep: memory,
      });
    } catch (err) {
      kit.error("pass", err);
      kit.report({ formatVersion: 1, act: "error" }, { mode: "error", why: "throw", progress: [] });
    }
  }
}
