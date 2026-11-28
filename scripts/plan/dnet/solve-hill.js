// plan/dnet/solve-hill.js: the king-of-the-hill handler (a landscape of bell curves, read as a double) and
// its curve maths. Owner: plan/dnet/solve.js, whose table merges HANDLERS from here. Pure, 0 GB: nothing
// here calls ns.

import { MODEL } from "/plan/dnet/solve-data.js";
import { addGuess } from "/plan/dnet/solve-hint.js";

const HANDLERS = {};
// Side hills peak under 7,530 m (10,000 - 2,600 x 0.95, authentication.ts:215-238): above this we stand on
// the main hill. Its curve inverts exactly only inside the 3% band, where the game draws it alone; the band
// is 0.3 w wide at the low end of a decade, and 9,150 m is the main hill 0.3 w out.
const MAIN = 7600;
const EXACT = 9150;
const SEEK_ROUNDS = 3;

/**
 * King of the hill.
 *
 * The answer is an altitude on a landscape of bell curves of width w = 10^(len - 2) + 1: the password
 * under the one peak that reaches 10,000 m, side hills 3 w apart (x 0.9..1.1) and 2,600 m lower each
 * (x 0.95..1.05). The altitude is a double, and a Gaussian tail stays above zero for 27 widths, so one
 * sample anywhere near the landscape stands on a readable bell, and two samples half a width apart fit
 * that bell's centre and height exactly (fitHill: the log of their ratio is linear in the centre).
 *   1. far    - samples 50 w apart over the range (two cover a decade); the strongest is the first point.
 *   2. pair   - the second point, half a width on. Outside the landscape the fit is one clean hill: its
 *               height says which hill (k = round((10000 - h) / 2600)), its side says where the main one
 *               is. Inside, a point between two hills, or in the 3% band where the game draws the main
 *               hill alone, spoils the fit: the height then matches no hill (hillIndex), and the mirror
 *               point is tried once. k = 0 is the peak we want; from a side hill the main one is 3 k w away.
 *   3. seek   - from the best sample so far: its own inversion (the main hill at that distance) and, when
 *               its altitude reads as a side peak, the hop of 3 k w either way; a few rounds.
 *   4. refine - a best over 9,150 m stands on the main hill inside the 3% band, where the game answers
 *               with that curve alone: the inversion, +/- 1 for rounding.
 * The seek lost: a grid of hill spacings around the best sample, then the seek again. Nothing readable, or
 * lost twice: the one-width sweep (climb), where every password is within half a width of a sample. There can
 * be only one.
 */
HANDLERS[MODEL.KING_OF_THE_HILL] = {
  step(attack) {
    const width = 10 ** Math.max(attack.answerLength - 2, 0) + 1;
    const state = attack.solverState;
    if (attack.phase === "start") {
      state.best = null;
      state.seen = [];
      state.far = [];
      state.rounds = 0;
      if (attack.answerLength <= 1) {
        attack.phase = "done";
        for (let value = 0; value < 10; value++) {
          addGuess(attack, String(value));
        }
        return;
      }
      attack.phase = "far";
      const top = 10 ** attack.answerLength;
      for (let position = 10 ** (attack.answerLength - 1) + 25 * width; position < top; position += 50 * width) {
        addGuess(attack, String(Math.round(position)));
      }
      return;
    }
    const seen = state.seen.splice(0);
    if (state.best && state.best.altitude > EXACT && attack.phase !== "done") {
      attack.phase = "refine";
    }
    if (attack.phase === "far") {
      const readable = seen.filter((sample) => Math.abs(sample.altitude) > 0);
      state.far.push(...readable);
      state.far.sort((first, second) => Math.abs(second.altitude) - Math.abs(first.altitude));
      const from = state.far.shift();
      if (!from && state.best && state.best.altitude > 0 && !state.gridded) {
        // The seek lost from a sample between two hills (its height fits none, its distance reads as the main
        // hill's): the main peak sits 3 k w from any side hill, k up to 4 at 0.9 to 1.1, so a grid of hill
        // spacings around the best sample lands one probe on the main hill's flank, and the seek runs again.
        state.gridded = true;
        attack.phase = "grid";
        for (let hill = 1; hill <= 4; hill++) {
          for (const side of [-1, 1]) {
            const position = state.best.x + side * 3 * hill * width;
            if (position > 0) {
              addGuess(attack, String(position));
            }
          }
        }
        if (attack.queue.length) {
          return;
        }
      }
      if (!from) {
        // The sweep, bar the top end: the last sample can sit a whole width under it, below a side hill
        // (999025, d28).
        attack.phase = "climb";
        const top = 10 ** attack.answerLength;
        for (let position = 10 ** (attack.answerLength - 1); position < top; position += width) {
          addGuess(attack, String(Math.round(position)));
        }
        addGuess(attack, String(top - 1));
        return;
      }
      attack.phase = "pair";
      state.from = from;
      state.mirrored = false;
      addGuess(attack, String(from.x + Math.round(width / 2)));
      return;
    }
    if (attack.phase === "pair") {
      let fit = null;
      if (seen.length) {
        fit = fitHill(state.from, seen[0], width);
      }
      let hill = -1;
      if (fit) {
        hill = hillIndex(fit.height);
      }
      if (hill < 0) {
        if (!state.mirrored) {
          state.mirrored = true;
          addGuess(attack, String(state.from.x - Math.round(width / 2)));
          if (attack.queue.length) {
            return;
          }
        }
        // Between hills the fit fails but the samples stand on a slope: seek from the highest.
        if (state.best && state.best.altitude > 300) {
          attack.phase = "seek";
        } else {
          attack.phase = "far";
        }
        this.step(attack);
        return;
      }
      attack.phase = "seek";
      // Under 1e-3 m the first point stood four widths or more outside the landscape, so the main hill is
      // on the far side of the one fitted; inside, either side.
      const outside = Math.abs(state.from.altitude) < 1e-3;
      let sides;
      if (hill === 0) {
        sides = [0];
      } else if (outside) {
        let side = Math.sign(fit.centre - state.from.x);
        if (!side) {
          side = 1;
        }
        sides = [side];
      } else {
        sides = [-1, 1];
      }
      for (const side of sides) {
        addGuess(attack, String(Math.round(fit.centre + side * 3 * hill * width)));
      }
      if (attack.queue.length) {
        return;
      }
    }
    if (attack.phase === "climb" || attack.phase === "grid") {
      if (!state.best) {
        attack.failed = "no sample returned an altitude";
        return;
      }
      state.rounds = 0;
      attack.phase = "seek";
    }
    if (attack.phase === "seek") {
      const best = state.best;
      if (!best || !(best.altitude > 300) || state.rounds >= SEEK_ROUNDS) {
        attack.phase = "far";
        this.step(attack);
        return;
      }
      state.rounds += 1;
      // On the main hill the side hills add under 60 m, about 1% of a width in distance, so best +/- its
      // distance lands one sample within the 3% band, where the curve inverts exactly.
      const distance = Math.round(peakDistance(best.altitude, width));
      const hill = sideHop(best.altitude);
      const targets = [best.x - distance, best.x + distance];
      if (hill > 0) {
        targets.push(best.x - 3 * hill * width);
        targets.push(best.x + 3 * hill * width);
      }
      for (const target of targets) {
        if (target > 0) {
          addGuess(attack, String(target));
        }
      }
      if (attack.queue.length) {
        return;
      }
      attack.phase = "far";
      this.step(attack);
      return;
    }
    if (attack.phase === "refine") {
      // Set above this call, from a best over EXACT.
      const best = state.best;
      attack.phase = "done";
      const distance = peakDistance(best.altitude, width);
      for (const centre of [best.x - distance, best.x + distance]) {
        const value = Math.round(centre);
        addGuess(attack, String(value));
        addGuess(attack, String(value + 1));
        addGuess(attack, String(value - 1));
      }
      return;
    }
    attack.failed = "no candidates left";
  },
  observe(attack, answer) {
    if (!["far", "pair", "seek", "grid", "climb", "refine"].includes(attack.phase)) {
      return;
    }
    let data = answer.data;
    if (!data) {
      data = "";
    }
    const altitude = Number(String(data));
    const position = Number(answer.guess);
    if (!Number.isFinite(altitude) || !Number.isFinite(position)) {
      return;
    }
    attack.solverState.seen.push({ x: position, altitude });
    if (!attack.solverState.best || altitude > attack.solverState.best.altitude) {
      attack.solverState.best = { x: position, altitude };
    }
    // On the main hill at last: the rest of the sweep is spent breath.
    if (attack.phase === "climb" && altitude > MAIN) {
      attack.queue.length = 0;
    }
  },
};

/**
 * The bell under two samples of one hill: its centre and height. h e^(-((x - c) / w)^2) at both gives
 * ln(a / b) = ((xb - c)^2 - (xa - c)^2) / w^2, linear in c. The height comes back through the log, since a
 * far sample's e^((x - c) / w)^2 overflows a double. Null when a sample reads 0 or the signs differ (two hills).
 */
export function fitHill(first, second, width) {
  const firstSize = Math.abs(first.altitude);
  const secondSize = Math.abs(second.altitude);
  if (!(firstSize > 0) || !(secondSize > 0)) {
    return null;
  }
  if (Math.sign(first.altitude) !== Math.sign(second.altitude) || first.x === second.x) {
    return null;
  }
  const centre = (first.x + second.x) / 2 - (width * width * Math.log(firstSize / secondSize)) / (2 * (second.x - first.x));
  const height = Math.sign(first.altitude) * Math.exp(Math.min(20, Math.log(secondSize) + ((second.x - centre) / width) ** 2));
  if (!Number.isFinite(centre) || !Number.isFinite(height)) {
    return null;
  }
  return { centre, height };
}

/**
 * Which hill a fitted height belongs to: 0 the main, 1-7 the side hills (10,000 - 2,600 k, 5% each way), -1
 * none. From k = 4 the height is negative (seven hills from difficulty 24, nine from 32, the main one anywhere
 * but the ends: a sample outside can stand on a hill up to seven out), and the fit keeps the sign.
 */
export function hillIndex(height) {
  if (!Number.isFinite(height)) {
    return -1;
  }
  const hill = Math.round((10000 - height) / 2600);
  if (hill < 0 || hill > 7) {
    return -1;
  }
  if (Math.abs(height - (10000 - 2600 * hill)) <= 150 + 130 * hill) {
    return hill;
  }
  return -1;
}

/**
 * Which side peak a sample within 0.3 w of one reads as (0.9 to 1.0 of its height, the next hill adding a
 * few percent), so the main hill is 3 k w away; 0 when the altitude says nothing that firm.
 */
function sideHop(altitude) {
  if (altitude > 6600) {
    return 1;
  }
  if (altitude > 4100) {
    return 2;
  }
  if (altitude > 1600) {
    return 3;
  }
  return 0;
}

/** Distance from a sample to the peak, from the bell curve the game draws. */
function peakDistance(altitude, width) {
  const ratio = Math.max(1e-9, Math.min(1, Number(altitude) / 10000));
  return width * Math.sqrt(-Math.log(ratio));
}

export { HANDLERS };
