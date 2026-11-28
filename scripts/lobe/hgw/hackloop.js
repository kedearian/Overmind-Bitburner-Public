// lobe/hgw/hackloop.js: the exp loops' hands (xp, xg, and the hack loop's xh/xr/xw, plan/hgw/hackloop.js).
// A hack loop plan holds three uses on each of its prey: xh = ONE worker/xph.js (a second loop on a prey would race the
// first for its money), xr = 1-thread worker/xpg.js reseeds (plus the top prey's fat grows) and xw = worker/xp.js weakens;
// xr and xw start at golden-ratio delays so they land apart. Any other loop goes through fillSpare: with no hack
// loop planned every call here is a plain fillSpare call. Gotcha: EXP_USES ends in "xg": stopSpare writes gen.xp once a use, and the last
// write must stay "xg<now>".

import { PORT } from "/core/ports.js";
import { WORKER_GB_BY_USE, ourGbByHost } from "/lobe/hgw/state.js";
import { fillSpare, spareHeldGb, trimSpare, dropSpare } from "/lobe/hgw/spare.js";
import { expPlan } from "/plan/hgw/hackloop.js";
import { valueOrIfFalsy } from "/core/helpers.js";

export { expPlan }; // the lobe's one exp planner import: the hack loop when it pays more, else plan/hgw/exp.js

export const EXP_USES = ["xh", "xr", "xw", "xp", "xg"];
const WORKER_FILE = { xh: "worker/xph.js", xr: "worker/xpg.js", xw: "worker/xp.js" };
const GOLDEN_RATIO = 0.6180339887498949;
const PLAN_KEYS = { xh: ["xh"], xr: ["xr", "fatGrowGb"], xw: ["xw"] };

/** GB the exp loops hold (all five uses). */
export function expHeldGb(ctx) {
  let total = 0;
  for (const use of EXP_USES) {
    total += spareHeldGb(ctx, use);
  }
  return total;
}

/** GB the hack loop's own uses hold: the fill's weaken loops (xp) beside it are not its. */
function hackLoopHeld(ctx) {
  let total = 0;
  for (const use of ["xh", "xr", "xw"]) {
    total += spareHeldGb(ctx, use);
  }
  return total;
}

/** GB our workers of `use` hold on prey `host`. */
function heldOn(ctx, use, host) {
  let total = 0;
  for (const worker of ctx.spare.pids) {
    if (worker.use === use && worker.target === host) {
      total += worker.ramGigabytes;
    }
  }
  return total;
}

/** The top prey's catch-all {xr, xw}: the GB the placed hack loops were planned and do not hold (a loop is one process on one
 *  host block, and goes again only at twice its size), as fat grows and their holds at the row's own weaken share. A prey with
 *  no loop yet counts nothing: its share is its own to place (fillLoop giveWay). */
function slackOf(ctx, prey, scale) {
  let missingGb = 0;
  for (const row of prey) {
    const held = heldOn(ctx, "xh", row.host);
    if (held > 0) {
      missingGb += Math.max(0, row.xh * scale - held);
    }
  }
  const top = prey[0];
  const weakenShare = top.xw / valueOrIfFalsy(top.xw + top.xr + top.fatGrowGb, 1);
  return { xr: missingGb * (1 - weakenShare), xw: missingGb * weakenShare };
}

/** The prey rows of a hack loop plan, or null for any other plan. */
function preyOf(plan) {
  if (plan && plan.verb === "hackLoop" && plan.split && Array.isArray(plan.split.prey)) {
    return plan.split.prey;
  }
  return null;
}

/** The planned GB of use `use` in one prey row. */
function partGb(row, use) {
  const keys = valueOrIfFalsy(PLAN_KEYS[use], []);
  let total = 0;
  for (const key of keys) {
    total += valueOrIfFalsy(Number(row[key]), 0);
  }
  return total;
}

/** The GB use `use` should hold out of `gb`: a hack loop's split over its prey, scaled, else all of it on the loop's one use. */
export function loopGb(plan, use, loopUse, gb) {
  const prey = preyOf(plan);
  if (prey) {
    let planned = 0;
    for (const row of prey) {
      planned += partGb(row, use);
    }
    return (planned * gb) / valueOrIfFalsy(plan.split.ramGigabytes, Infinity);
  }
  if (use === loopUse) {
    return gb;
  }
  return 0;
}

/** trimSpare over every exp use: the loop's own uses keep the resize band `high`, the rest go; a hack loop's off-prey workers go.
 *  `fillXp`: the fill lend's weaken loops (xp) beside the pick (lobe/hgw.js).
 *  A hack loop's reseeds and holds are trimmed a prey at a time, as fillLoop fills them: counted over every prey, the trim
 *  would kill another prey's reseeds that the fill puts back every tick. The loops stay counted in all: one a prey, and a loop the plan resized a little is not worth a restart. */
export function trimLoops(ns, ctx, pool, plan, loopUse, gb, high, fillXp = 0) {
  const prey = preyOf(plan);
  const ours = ourGbByHost(ctx);
  if (prey) {
    const preyHosts = new Set(prey.map((row) => row.host));
    const offPrey = ctx.spare.pids.filter((worker) => (worker.use === "xh" || worker.use === "xr" || worker.use === "xw") && !preyHosts.has(worker.target));
    for (const worker of offPrey) {
      dropSpare(
        ns,
        ctx,
        pool,
        worker,
        ours,
      );
    }
  }
  let slack = null;
  let scale = 0;
  if (prey) {
    scale = gb / valueOrIfFalsy(plan.split.ramGigabytes, Infinity);
    slack = slackOf(ctx, prey, scale);
  }
  for (const use of EXP_USES) {
    let wantGb = loopGb(
      plan,
      use,
      loopUse,
      gb,
    );
    if (use === "xp") {
      wantGb += fillXp;
    }
    let band = 1;
    if (use === loopUse || wantGb > 0) {
      band = high;
    }
    if (prey && (use === "xr" || use === "xw")) {
      for (const row of prey) {
        let rowWant = (partGb(row, use) * gb) / valueOrIfFalsy(plan.split.ramGigabytes, Infinity);
        if (row === prey[0]) {
          rowWant += slack[use];
        }
        trimSpare(
          ns,
          ctx,
          pool,
          use,
          rowWant,
          band,
          row.host,
          ours,
        );
      }
    } else {
      trimSpare(
        ns,
        ctx,
        pool,
        use,
        wantGb,
        band,
        null,
        ours,
      );
    }
  }
}

/** Fill the loop: on each prey the hold first, then the 1-thread reseeds, then its one hack loop, then the fat grows. The loops
 *  in all never pass `gb`: the trim counts the loops over every prey, the fill goes a prey at a time, so a prey new to the plan
 *  does not take its loop on top of the old ones. */
export function fillLoop(ns, ctx, pool, plan, loopUse, gb, opts) {
  const prey = preyOf(plan);
  if (loopUse !== "xh" || !prey) {
    return fillSpare(
      ns,
      ctx,
      pool,
      loopUse,
      gb,
      plan.target,
      opts,
    );
  }
  const scale = gb / valueOrIfFalsy(plan.split.ramGigabytes, Infinity);
  let started = 0;
  for (const row of prey) {
    // a prey under its holds and reseeds takes them back from the catch-all first
    if (row !== prey[0]) {
      let missingGb = 0;
      for (const use of ["xw", "xr"]) {
        missingGb += wholeThreadsGb(partGb(row, use) * scale - heldOn(ctx, use, row.host), use);
      }
      giveWay(
        ns,
        ctx,
        pool,
        prey[0],
        scale,
        missingGb - roomGb(ctx, pool, gb),
      );
    }
    started += placeWorkers(
      ns,
      ctx,
      pool,
      "xw",
      row.xw * scale,
      row.host,
      row.weakenProcessGb,
      row.weakenLoopMs,
      opts,
      gb,
    );
    started += placeWorkers(
      ns,
      ctx,
      pool,
      "xr",
      row.xr * scale,
      row.host,
      WORKER_GB_BY_USE.xr,
      row.growLoopMs,
      opts,
      gb,
    );
    // the loop is one process on one block: it goes again once a block holds twice its threads (as a charge run, spare.js),
    // within the lend, the top prey's fat over its share giving way (else it would go again every tick at its old size)
    const oldLoop = ctx.spare.pids.find((worker) => worker.use === "xh" && worker.target === row.host);
    let room = roomGb(ctx, pool, gb);
    if (oldLoop) {
      room += oldLoop.ramGigabytes;
    }
    let blockLimit = Infinity;
    if (oldLoop) {
      blockLimit = blockGb(pool, oldLoop);
    }
    const size = Math.min(row.xh * scale, room + soakGb(ctx, prey[0], scale), blockLimit);
    let grows = false;
    if (oldLoop && size >= 2 * oldLoop.ramGigabytes) {
      grows = true;
    }
    if (grows) {
      dropWorker(
        ns,
        ctx,
        pool,
        oldLoop,
      );
    }
    if (!oldLoop || grows) {
      giveWay(
        ns,
        ctx,
        pool,
        prey[0],
        scale,
        wholeThreadsGb(size, "xh") - room,
      );
    }
    if (!oldLoop || grows) {
      started += placeWorkers(
        ns,
        ctx,
        pool,
        "xh",
        row.xh * scale,
        row.host,
        Infinity,
        0,
        opts,
        gb,
        1,
      );
    }
    // the fat grows last: the loop's block first
    started += placeWorkers(
      ns,
      ctx,
      pool,
      "xr",
      (row.xr + row.fatGrowGb) * scale,
      row.host,
      Infinity,
      row.growLoopMs,
      opts,
      gb,
    );
  }
  // the rest of the lend: the GB the loops cannot take grows fat on the top prey, with its holds (trimLoops keeps them)
  const top = prey[0];
  const slack = slackOf(ctx, prey, scale);
  started += placeWorkers(
    ns,
    ctx,
    pool,
    "xw",
    top.xw * scale + slack.xw,
    top.host,
    top.weakenProcessGb,
    top.weakenLoopMs,
    opts,
    gb,
  );
  started += placeWorkers(
    ns,
    ctx,
    pool,
    "xr",
    (top.xr + top.fatGrowGb) * scale + slack.xr,
    top.host,
    Infinity,
    top.growLoopMs,
    opts,
    gb,
  );
  return started;
}

/** GB the top prey's grows and holds hold over its planned share: the catch-all. */
function soakGb(ctx, top, scale) {
  return Math.max(0, heldOn(ctx, "xr", top.host) + heldOn(ctx, "xw", top.host) - (top.xr + top.fatGrowGb + top.xw) * scale);
}

/** `gb` in whole threads of use `use`: dust under a thread is no need (else a hold is killed and refilled every tick). */
function wholeThreadsGb(gb, use) {
  return Math.max(0, Math.floor(gb / WORKER_GB_BY_USE[use] + 1e-9) * WORKER_GB_BY_USE[use]);
}

/** GB a place can take now: the lend's room, on the hosts' free GB. */
function roomGb(ctx, pool, gb) {
  let freeGb = 0;
  for (const host of pool.hosts) {
    freeGb += host.free;
  }
  return Math.max(0, Math.min(gb - hackLoopHeld(ctx), freeGb));
}

/** Free `needGb` of the catch-all, at most the soak: the top prey's fat and holds, smallest first (its reseeds stay). */
function giveWay(ns, ctx, pool, top, scale, needGb) {
  let need = Math.min(needGb, soakGb(ctx, top, scale));
  const fatAndHolds = ctx.spare.pids.filter((worker) => (worker.use === "xw" || (worker.use === "xr" && worker.threads > 1)) && worker.target === top.host);
  fatAndHolds.sort((first, second) => first.ramGigabytes - second.ramGigabytes);
  for (const worker of fatAndHolds) {
    if (!(need > 1e-9)) {
      break;
    }
    dropWorker(
      ns,
      ctx,
      pool,
      worker,
    );
    need -= worker.ramGigabytes;
  }
}

/** The block placeWorkers() gives a loop: its first host (home last, then the most free) with a thread's room; `oldLoop`'s GB counts free. */
function blockGb(pool, oldLoop) {
  const freeWithOld = (host) => {
    if (host.name === oldLoop.host) {
      return host.free + oldLoop.ramGigabytes;
    }
    return host.free + 0;
  };
  const firstHost = byRoom(pool.hosts, freeWithOld).find((host) => freeWithOld(host) >= WORKER_GB_BY_USE.xh);
  if (firstHost) {
    return freeWithOld(firstHost);
  }
  return 0;
}

function plainFree(host) {
  return host.free;
}

/** Hosts sorted home last, then by most free GB. */
function byRoom(hosts, freeOf = plainFree) {
  const sorted = [...hosts];
  sorted.sort((first, second) => {
    const homeOrder = (first.name === "home") - (second.name === "home");
    if (homeOrder) {
      return homeOrder;
    }
    return freeOf(second) - freeOf(first);
  });
  return sorted;
}

/** Kill one exp worker and give its GB back to its host. */
function dropWorker(ns, ctx, pool, worker) {
  try {
    ns.kill(worker.pid);
  } catch {
    // the worker is already gone
  }
  if (worker.use === "xh") {
    ctx.spare.hackLoopKills = valueOrIfFalsy(ctx.spare.hackLoopKills, 0) + 1;
  }
  ctx.spare.pids = ctx.spare.pids.filter((other) => other.pid !== worker.pid);
  for (const host of pool.hosts) {
    if (host.name === worker.host) {
      host.free += worker.ramGigabytes;
    }
  }
}

/** Start workers of `use` on prey `target` until it holds `wantGb` (within the lend `allGb`), at most `most` processes. */
function placeWorkers(ns, ctx, pool, use, wantGb, target, procGb, spanMs, opts, allGb, most = Infinity) {
  let alreadyHeld = 0;
  for (const worker of ctx.spare.pids) {
    if (worker.use === use && worker.target === target) {
      alreadyHeld += worker.ramGigabytes;
    }
  }
  let left = Math.min(wantGb - alreadyHeld, allGb - hackLoopHeld(ctx));
  let started = 0;
  for (const host of byRoom(pool.hosts)) {
    while (started < most) {
      const threads = Math.floor(Math.min(host.free, left, procGb) / WORKER_GB_BY_USE[use]);
      if (threads < 1 || ctx.execsThisTick >= opts.maxExecs) {
        break;
      }
      const sameCount = ctx.spare.pids.filter((worker) => worker.use === use && worker.target === target).length;
      let extraArgs;
      if (use === "xh") {
        const id = ctx.nextId;
        ctx.nextId += 1;
        extraArgs = [id];
      } else {
        const id = ctx.nextId;
        ctx.nextId += 1;
        extraArgs = [id, 1 + Math.floor(((sameCount * GOLDEN_RATIO) % 1) * spanMs)];
      }
      let pid = 0;
      try {
        pid = ns.exec(
          WORKER_FILE[use],
          host.name,
          { threads, temporary: true },
          target,
          ctx.spare.generations.xp,
          PORT["HGW_SPARE"],
          ...extraArgs,
        );
      } catch {
        pid = 0;
      }
      ctx.execsThisTick += 1;
      if (!pid) {
        host.free = 0;
        break;
      }
      const gb = threads * WORKER_GB_BY_USE[use];
      ctx.spare.pids.push({
        pid,
        host: host.name,
        threads,
        use,
        ramGigabytes: gb,
        cell: "",
        target,
      });
      if (use === "xh") {
        ctx.spare.hackLoopStarts = valueOrIfFalsy(ctx.spare.hackLoopStarts, 0) + 1;
      }
      host.free -= gb;
      left -= gb;
      started += 1;
    }
  }
  let freeGb = 0;
  for (const host of pool.hosts) {
    freeGb += host.free;
  }
  pool.freeGb = freeGb;
  return started;
}
