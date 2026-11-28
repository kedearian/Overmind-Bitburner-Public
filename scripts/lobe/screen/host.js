// lobe/screen/host.js: the screen lobe's loop. One job at a time from its CMD port; each verb leaves
// focused work, closes stray modals, acts, judges by the page and ends on the Terminal, or back on the
// focused work it left (unfocused work runs at 0.8). The brain's screen queue is the lease: one job at a time.
// Gotchas: no ns call here (lobe/screen.js main builds the io, so the host pays no reads); verbs by
// bracket key (`handlers.travel` would bill sleeve.travel). A second job while one runs is answered
// busy; abort is honoured at the verb's next safe point; deadlines throw a stop.
// io (built by the main): wait; cash, casinoWon, player (readers, optional). The host owns `keep` (restored once from the order,
// mutated by verbs through ctx.keep, sent back each report) and the order's budget (ctx.left / ctx.spend).

import { startLobe, budgetState } from "/lobe/kit.js";
import { DEFAULTS } from "/lobe/screen-cfg.js";
import {
  gamePage,
  dismissModal,
  leaveFocusedWork,
  isWorkFocused,
  sidebarShown,
  goToTerminal,
  waitUntil,
  attemptOr,
  overviewButton,
  click,
  FOCUS_LABEL,
} from "/lobe/screen/dom-core.js";
import { readOverviewWork } from "/lobe/screen/dom-read.js";
import { API_ONLY_VERBS } from "/core/names.js";

const READING_KEYS = ["city", "factions", "work", "queue"];

/** A stop thrown through a verb: deadline or abort. */
export function stopSignal(why) {
  const error = new Error(why);
  error.stop = why;
  return error;
}

/** DEFAULTS + the order's configuration slice; casinoX / infilX keys also fold into cfg.casino.x / cfg.infil.x. */
export function mergeConfig(slice) {
  let fromOrder = {};
  if (slice) {
    fromOrder = slice;
  }
  const out = {
    ...DEFAULTS,
    ...fromOrder,
    casino: {},
    infil: {},
  };
  for (const [key, value] of Object.entries(out)) {
    const match = key.match(/^(casino|infil)([A-Z]\w*)$/);
    if (match) {
      const group = match[1];
      const rest = match[2];
      const shortKey = rest[0].toLowerCase() + rest.slice(1);
      out[group][shortKey] = value;
    }
  }
  return out;
}

function returnZero() {
  return 0;
}

function returnNull() {
  return null;
}

/** The verb context (contract for every lobe/screen verb). `hooks.poll()` runs between waits. */
export function makeContext(io, job, cfg, hooks = {}) {
  let deadlineAt = Number(job.deadlineAt);
  if (!deadlineAt) {
    deadlineAt = Infinity;
  }
  // the order's facts and money: want (node facts the brain hands down), keep (the lobe's own memory across
  // restarts and installs, mutate in place), left() fare money the budget still allows, spend(x) books it
  let want = null;
  if (io.order && io.order.want) {
    want = io.order.want;
  }
  let keep;
  if (io.keep) {
    keep = io.keep;
  } else {
    keep = {};
  }
  let left = returnZero;
  if (io.left) {
    left = io.left;
  }
  let spend = returnNull;
  if (io.spend) {
    spend = io.spend;
  }
  let epoch = returnZero;
  if (io.epoch) {
    epoch = io.epoch;
  }
  let cash = returnNull;
  if (io.cash) {
    cash = io.cash;
  }
  let casinoWon = returnNull;
  if (io.casinoWon) {
    casinoWon = io.casinoWon;
  }
  let player = returnNull;
  if (io.player) {
    player = io.player;
  }
  const ctx = {
    pageDocument: io.pageDocument,
    configuration: cfg,
    job,
    readings: {},
    stepName: "start",
    abort: false,
    want,
    keep,
    left,
    spend,
    epoch,
    now() {
      return Date.now();
    },
    step(name) {
      ctx.stepName = String(name);
      if (hooks.onStep) {
        hooks.onStep(ctx.stepName);
      }
    },
    /** What the verb is at, in its own terms ({company, city, ...}): rides the report's doing. */
    doing(what) {
      if (hooks.onDoing) {
        hooks.onDoing(what);
      }
    },
    aborted() {
      return ctx.abort;
    },
    checkpoint() {
      if (ctx.abort) {
        throw stopSignal("aborted");
      }
      if (Date.now() > deadlineAt) {
        throw stopSignal(`timeout step=${ctx.stepName}`);
      }
    },
    async sleep(ms) {
      if (Date.now() > deadlineAt) {
        throw stopSignal(`timeout step=${ctx.stepName}`);
      }
      let waitMs = Number(ms);
      if (!waitMs) {
        waitMs = 0;
      }
      await io.wait(Math.max(0, waitMs));
      if (hooks.poll) {
        hooks.poll(ctx);
      }
      if (Date.now() > deadlineAt) {
        throw stopSignal(`timeout step=${ctx.stepName}`);
      }
    },
    cash,
    casinoWon,
    player,
    log(row) {
      if (hooks.log) {
        return hooks.log(row);
      }
      return null;
    },
    decide(topic, choice, because) {
      if (hooks.decide) {
        return hooks.decide(topic, choice, because);
      }
      return null;
    },
    answered: null,
    /** Answer the brain now (install/breach: nothing of ours runs after the press). */
    answer(out) {
      if (ctx.answered) {
        return;
      }
      ctx.answered = out;
      if (hooks.answer) {
        hooks.answer(ctx, out);
      }
    },
  };
  return ctx;
}

/** A thrown value as one short word-safe text for the job's why. */
function faultWhy(err) {
  let message = err;
  if (err && err.message) {
    message = err.message;
  }
  return `fault msg=${String(message).replace(/\s+/g, "_").slice(0, 80)}`;
}

/** Run one job to its end on `verbs`: {ok, why, data: {commandName, path, ms, result, readings}}. Never throws. */
export async function runJob(io, job, cfg, hooks = {}, verbs = {}) {
  const startedAt = Date.now();
  const ctx = makeContext(
    io,
    job,
    cfg,
    hooks
  );
  if (hooks.onStart) {
    hooks.onStart(ctx);
  }
  const verb = verbs[job.commandName];
  let outcome;
  // Leaving the Work page ends the focus (GameRoot.tsx: Player.stopFocusing) and the work drops to 0.8
  // (Constants.ts BaseFocusBonus) until somebody presses Focus. We took it, we hand it back.
  const hadFocus = isWorkFocused(ctx.pageDocument);
  if (!verb) {
    let why = "unknownCmd";
    if (API_ONLY_VERBS.has(job.commandName)) {
      why = "apiOnly";
    }
    outcome = { ok: false, why };
  } else if (!ctx.pageDocument) {
    outcome = { ok: false, why: "noDocument" };
  } else {
    try {
      ctx.step("start");
      // a page with no sidebar (focused work, the cinematic, an infiltration a job left): its own exit, then the sidebar
      if (leaveFocusedWork(ctx.pageDocument)) {
        await waitUntil(ctx.sleep, () => sidebarShown(ctx.pageDocument), 40);
      }
      const modals = await dismissModal(ctx.sleep, ctx.pageDocument);
      if (modals.seen) {
        ctx.log({ box: "lobe", line: `[screen] closed modals seen=${modals.seen} left=${modals.left} text="${modals.texts[0]}"` });
      }
      let jobData = job.data;
      if (!jobData) {
        jobData = {};
      }
      const verbAnswer = await verb(ctx, jobData);
      if (verbAnswer) {
        outcome = verbAnswer;
      } else {
        outcome = { ok: false, why: "noAnswer" };
      }
    } catch (err) {
      if (err && err.stop) {
        outcome = { ok: false, why: err.stop };
      } else {
        if (hooks.error) {
          hooks.error(`screen.${job.commandName}`, err);
        }
        outcome = { ok: false, why: faultWhy(err) };
      }
    }
  }
  // CharacterOverview.tsx onClickFocusWork: the overview's "Focus" button, drawn only while work runs unfocused.
  // A verb that started work (result.doing) already set the focus it was asked for.
  let owed = false;
  if (hadFocus && !outcome.stay && !(outcome.result && outcome.result.doing)) {
    owed = true;
  }
  let focusButton = null;
  if (owed) {
    focusButton = attemptOr(() => overviewButton(ctx.pageDocument, FOCUS_LABEL), null);
  }
  // true: focused again; false: the work still runs and we could not focus it; null: nothing to give back (the work ended)
  let refocus = null;
  if (owed && !focusButton && attemptOr(() => readOverviewWork(ctx.pageDocument), {}).work) {
    refocus = false;
  }
  if (focusButton) {
    click(focusButton);
    // io.wait: a job past its deadline still gets its focus back
    const focused = await waitUntil(io.wait, () => isWorkFocused(ctx.pageDocument), 40).catch(() => null);
    refocus = Boolean(focused);
  } else if (ctx.pageDocument && !outcome.stay) {
    attemptOr(() => goToTerminal(ctx.pageDocument), false);
  }
  const readings = { at: Date.now() };
  for (const key of READING_KEYS) {
    if (ctx.readings[key] === undefined) {
      readings[key] = null;
    } else {
      readings[key] = ctx.readings[key];
    }
  }
  if (readings.work === null && ctx.pageDocument) {
    const overview = attemptOr(() => readOverviewWork(ctx.pageDocument), { known: false });
    if (overview.known) {
      readings.work = overview.work;
    }
  }
  let result = outcome.result;
  if (result === undefined) {
    result = null;
  }
  const data = {
    commandName: String(job.commandName),
    path: "screen",
    ms: Date.now() - startedAt,
    result,
    readings,
  };
  let why = "";
  if (outcome.why) {
    why = String(outcome.why);
  }
  return {
    ok: outcome.ok === true,
    why,
    data,
    answered: Boolean(ctx.answered),
    refocus,
  };
}

/** What a finished job earned (an infiltration's rep or money, a casino session's counter gain): the modules' rates. */
function earnedMoney(earned) {
  if (Number(earned.money) > 0) {
    return Number(earned.money);
  }
  if (Number(earned.won) - Number(earned.wonStart) > 0) {
    return Number(earned.won) - Number(earned.wonStart);
  }
  return 0;
}

/**
 * The screen lobe's loop: name (its report and CMD port), verbs (the jobs it takes), io {wait, cash?,
 * casinoWon?, player?} built by its main. Reports {running, idle, focus, city, cash, casinoWon, last, secondsUp};
 * keep rides back once it exists.
 */
export async function screenMain(ns, name, verbs, ioFromMain) {
  const kit = startLobe(ns, { name, reportMs: DEFAULTS.reportMs, pace: false }); // works long between jobs
  const lobeState = {
    running: null,
    last: null,
    focus: null,
    city: null,
    doing: null,
    keep: null,
    key: "",
    spent: 0,
    startedAt: Date.now(),
  };
  const io = { pageDocument: null, ...ioFromMain };

  function readSafely(reader) {
    if (reader) {
      return attemptOr(reader, null);
    }
    return null;
  }

  // casinoWon: the opener's cap reading never rides only a job's done
  function stateOf() {
    return {
      formatVersion: 1,
      running: lobeState.running,
      idle: !lobeState.running,
      focus: lobeState.focus,
      city: lobeState.city,
      cash: readSafely(io.cash),
      casinoWon: readSafely(io.casinoWon),
      last: lobeState.last,
      secondsUp: Math.round((Date.now() - lobeState.startedAt) / 1000),
    };
  }

  // the order in hand: its keep restored once (the brain files each report's keep and sends it back), its budget
  function takeOrder() {
    if (!kit.order) {
      return;
    }
    if (lobeState.keep === null) {
      const savedKeep = kit.order.keep;
      if (savedKeep && typeof savedKeep === "object") {
        lobeState.keep = { ...savedKeep };
      } else {
        lobeState.keep = {};
      }
    }
    const money = budgetState(lobeState, kit.order, kit.orderBoot);
    // a restart under this order resumes what it spent
    Object.assign(lobeState.keep, { key: lobeState.key, spent: lobeState.spent });
    Object.assign(io, {
      order: kit.order,
      keep: lobeState.keep,
      epoch() {
        return kit.ctx.epoch;
      },
      left() {
        return Math.max(0, money.budget - lobeState.spent);
      },
      spend(amount) {
        let paid = Number(amount);
        if (!paid) {
          paid = 0;
        }
        lobeState.spent += Math.max(0, paid);
      },
    });
  }

  function report() {
    const state = stateOf();
    let doing = null;
    if (lobeState.running) {
      let doingNow = {};
      if (lobeState.doing) {
        doingNow = lobeState.doing;
      }
      doing = { job: lobeState.running.commandName, step: lobeState.running.step, ...doingNow };
    }
    const extra = { doing, spent: lobeState.spent };
    if (lobeState.keep) {
      extra.keep = lobeState.keep;
    }
    kit.report(state, extra);
  }

  const hooks = {
    onStart(ctx) {
      lobeState.doing = null;
      lobeState.running = {
        id: ctx.job.id,
        commandName: ctx.job.commandName,
        step: ctx.stepName,
        sinceAt: Date.now(),
      };
    },
    onStep(step) {
      if (lobeState.running) {
        lobeState.running.step = step;
      }
    },
    onDoing(what) {
      if (what && typeof what === "object") {
        let doingBefore = {};
        if (lobeState.doing) {
          doingBefore = lobeState.doing;
        }
        lobeState.doing = { ...doingBefore, ...what };
      } else {
        lobeState.doing = null;
      }
    },
    // Between waits: answer abort (ours) and busy (anything else), keep reporting.
    poll(ctx) {
      kit.poll();
      if (kit.stopping) {
        ctx.abort = true;
      }
      for (const waitingJob of kit.jobs.splice(0)) {
        if (waitingJob.commandName === "abort" && waitingJob.data && waitingJob.data.id === ctx.job.id) {
          ctx.abort = true;
          kit.done(
            waitingJob.id,
            true,
            `abort=${ctx.job.id} step=${ctx.stepName}`,
            null
          );
        } else {
          let why = `busy running=${ctx.job.id}`;
          if (waitingJob.commandName === "abort") {
            why = "notRunning";
          }
          kit.done(
            waitingJob.id,
            false,
            why,
            null
          );
        }
      }
      report();
    },
    log(row) {
      return kit.log(row);
    },
    decide(topic, choice, because) {
      return kit.decide(topic, choice, because);
    },
    error(where, err) {
      return kit.error(where, err);
    },
    answer(ctx, out) {
      let why = "";
      if (out.why) {
        why = String(out.why);
      }
      let result = null;
      if (out.result !== undefined && out.result !== null) {
        result = out.result;
      }
      const data = {
        commandName: ctx.job.commandName,
        path: "screen",
        ms: 0,
        result,
        readings: null,
      };
      return kit.done(
        ctx.job.id,
        out.ok === true,
        why,
        data
      );
    },
  };

  while (!kit.stopping) {
    let orderCfg = kit.order;
    if (orderCfg) {
      orderCfg = orderCfg.configuration;
    }
    await kit.tick(mergeConfig(orderCfg).idleMs);
    takeOrder();
    let ran = false;
    for (const job of kit.jobs.splice(0)) {
      if (job.commandName === "abort") {
        kit.done(
          job.id,
          false,
          "notRunning",
          null
        );
      } else if (ran) {
        kit.done(
          job.id,
          false,
          "busy",
          null
        );
      } else if (kit.mode() !== "run") {
        kit.done(
          job.id,
          false,
          `mode=${kit.mode()}`,
          null
        );
      } else if (kit.brainAbsent) {
        kit.done(
          job.id,
          false,
          "brainAbsent",
          null
        );
      } else {
        ran = true;
        io.pageDocument = gamePage();
        const jobAnswer = await runJob(
          io,
          job,
          mergeConfig(kit.order.configuration),
          hooks,
          verbs
        );
        lobeState.running = null;
        // what the job earned (an infiltration's rep or money, a casino session's counter gain): the modules' rates
        let earned = jobAnswer.data.result;
        if (!earned) {
          earned = {};
        }
        const money = earnedMoney(earned);
        const last = {
          id: job.id,
          commandName: job.commandName,
          ok: jobAnswer.ok,
          why: jobAnswer.why,
          ms: jobAnswer.data.ms,
          at: Date.now(),
        };
        if (Number(earned.rep) > 0) {
          last.rep = earned.rep;
          if (earned.faction) {
            last.faction = earned.faction;
          } else {
            last.faction = null;
          }
        }
        if (money > 0) {
          last.money = money;
        }
        lobeState.last = last;
        if (jobAnswer.data.readings.city) {
          lobeState.city = jobAnswer.data.readings.city;
        }
        if (jobAnswer.data.readings.work) {
          lobeState.focus = jobAnswer.data.readings.work.focused === true;
        }
        kit.log({
          box: "jobs",
          id: job.id,
          commandName: job.commandName,
          ok: jobAnswer.ok,
          why: jobAnswer.why,
          ms: jobAnswer.data.ms,
        });
        if (!jobAnswer.answered) {
          kit.done(
            job.id,
            jobAnswer.ok,
            jobAnswer.why,
            jobAnswer.data
          );
        }
      }
    }
    report(); // between jobs: nothing on the page of ours (doing null)
  }
  kit.bye();
}
