// plan/stanek/board.js: the Church's board maths: size, shapes, the effect, boosters and the
// layout search. Scoring is a
// caller's `score(placements)`, so the board follows the clock.
// Sources: CotMG/StaneksGift.ts 26-38 (size, charge), 100-160 (effect), Fragment.ts
// (cellIsFull), formulas/effect.ts. Pure, 0 GB. Gotchas: a charge is threads x the core bonus of ONE
// process and the effect takes ln of the largest one ever; an install clears the charge and
// keeps the fragments; HacknetCost DIVIDES its four mults. Never name a local `share`.

import { isFiniteNumber } from "/core/helpers.js";

export const BASE_SIZE = 9; // CotMG/data/Constants.ts
export const MAX_SIZE = 25;

// the value as a finite number, or the fallback when it is not one
function numberOrIfNotFinite(value, fallback = 0) {
  if (isFiniteNumber(Number(value))) {
    return Number(value);
  }
  return fallback;
}

/** StaneksGift.width/height without the 0.4 GB calls: extra = StaneksGiftExtraSize, sf13 = owned level. */
export function giftSize(extraSize = 0, sf13 = 0) {
  const base = BASE_SIZE + numberOrIfNotFinite(extraSize) + numberOrIfNotFinite(sf13);
  return {
    width: Math.max(2, Math.min(Math.floor(base / 2 + 1), MAX_SIZE)),
    height: Math.max(3, Math.min(Math.floor(base / 2 + 0.6), MAX_SIZE)),
  };
}

function shapeWidth(shape, rotation) {
  if (rotation % 2 === 0) {
    return shape[0].length;
  }
  return shape.length;
}

function shapeHeight(shape, rotation) {
  if (rotation % 2 === 0) {
    return shape.length;
  }
  return shape[0].length;
}

/** Fragment.ts cellIsFull: whether a rotated shape fills its own cell (x, y). */
export function cellIsFull(shape, cellX, cellY, rotation) {
  const width = shapeWidth(shape, rotation);
  const height = shapeHeight(shape, rotation);
  if (cellY < 0 || cellY >= height || cellX < 0 || cellX >= width) {
    return false;
  }
  let startX = 0;
  let startY = 0;
  let stepX = 1;
  let stepY = 1;
  if (rotation === 1) {
    startX = width - 1;
    stepX = -1;
  } else if (rotation === 2) {
    startX = width - 1;
    startY = height - 1;
    stepX = -1;
    stepY = -1;
  } else if (rotation === 3) {
    startY = height - 1;
    stepY = -1;
  }
  let shapeX = startX + stepX * cellX;
  let shapeY = startY + stepY * cellY;
  if (rotation % 2 === 1) {
    const swap = shapeX;
    shapeX = shapeY;
    shapeY = swap;
  }
  const row = shape[shapeY];
  if (!row) {
    return false;
  }
  return Boolean(row[shapeX]);
}

/** Cells of one rotation and the ring of empty cells around them (where a booster must touch). */
export function rotationCells(shape, rotation) {
  const cells = [];
  const width = shapeWidth(shape, rotation);
  const height = shapeHeight(shape, rotation);
  for (let cellY = 0; cellY < height; cellY++) {
    for (let cellX = 0; cellX < width; cellX++) {
      if (cellIsFull(
        shape,
        cellX,
        cellY,
        rotation,
      )) {
        cells.push([cellX, cellY]);
      }
    }
  }
  const seen = new Set(cells.map(([cellX, cellY]) => `${cellX},${cellY}`));
  const ring = [];
  for (const [cellX, cellY] of cells) {
    const neighbours = [[cellX - 1, cellY], [cellX + 1, cellY], [cellX, cellY - 1], [cellX, cellY + 1]];
    for (const [nextX, nextY] of neighbours) {
      const cellKey = `${nextX},${nextY}`;
      if (!seen.has(cellKey)) {
        seen.add(cellKey);
        ring.push([nextX, nextY]);
      }
    }
  }
  return {
    cells,
    ring,
    width,
    height,
  };
}

/**
 * data/os-fragments.txt rows -> fragments with each distinct rotation worked out once
 * (the O square is one placement four times; the search skips the copies).
 */
export function prepareFragments(definitions, types) {
  const prepared = [];
  let definitionList = definitions;
  if (!definitionList) {
    definitionList = [];
  }
  for (const definition of definitionList) {
    let shape = null;
    if (definition && Array.isArray(definition.shape) && definition.shape.length && Array.isArray(definition.shape[0])) {
      shape = definition.shape;
    }
    if (!shape) {
      continue;
    }
    const rotations = [];
    const seen = new Set();
    for (let rotation = 0; rotation < 4; rotation++) {
      const geometry = rotationCells(shape, rotation);
      const cellsKey = geometry.cells.map(([cellX, cellY]) => `${cellX},${cellY}`).join("|");
      if (seen.has(cellsKey)) {
        continue;
      }
      seen.add(cellsKey);
      rotations.push({ rotation, ...geometry });
    }
    const id = numberOrIfNotFinite(definition.id);
    const type = numberOrIfNotFinite(definition.type);
    const power = numberOrIfNotFinite(definition.power);
    let limit = numberOrIfNotFinite(definition.limit, 1);
    if (!limit) {
      limit = 1;
    }
    let boosterType = types;
    if (types) {
      boosterType = types.Booster;
    }
    const booster = numberOrIfNotFinite(definition.type) === numberOrIfNotFinite(boosterType, -1);
    prepared.push({
      id,
      type,
      power,
      limit,
      booster,
      size: rotations[0].cells.length,
      rotations,
    });
  }
  return prepared;
}

/** formulas/effect.ts CalculateEffect; nodePower = StaneksGiftPowerMultiplier. */
export function calculateEffect(highestCharge, numCharge, power, boost, nodePower = 1) {
  const chargePart = Math.log(Math.max(0, highestCharge) + 1) / 60;
  const countPart = Math.pow((Math.max(0, numCharge) + 1) / 5, 0.07);
  return 1 + chargePart * countPart * power * boost * nodePower;
}

// the rotation a placement uses, or the missing fragment itself when its index is not in the list
function geometryOf(fragments, placement) {
  const fragment = fragments[placement.index];
  if (!fragment) {
    return fragment;
  }
  return fragment.rotations.find((item) => item.rotation === placement.rotation);
}

/**
 * Each payload placement with the boosters on its ring (StaneksGift.effect: distinct
 * booster neighbours, powers multiplied). -> [{p, fragment, boosters, boost}].
 */
export function boardBoosts(placements, fragments) {
  const owner = new Map();
  placements.forEach((placement, placementIndex) => {
    const geometry = geometryOf(fragments, placement);
    if (geometry) {
      for (const [dx, dy] of geometry.cells) {
        owner.set(`${placement.x + dx},${placement.y + dy}`, placementIndex);
      }
    }
  });
  const boosted = [];
  for (const placement of placements) {
    const fragment = fragments[placement.index];
    const geometry = geometryOf(fragments, placement);
    if (!fragment || !geometry || fragment.booster) {
      continue;
    }
    const touching = new Set();
    for (const [dx, dy] of geometry.ring) {
      const neighbourIndex = owner.get(`${placement.x + dx},${placement.y + dy}`);
      if (neighbourIndex !== undefined && fragments[placements[neighbourIndex].index].booster) {
        touching.add(neighbourIndex);
      }
    }
    let boost = 1;
    for (const neighbourIndex of touching) {
      boost *= fragments[placements[neighbourIndex].index].power;
    }
    boosted.push({
      placementRow: placement,
      fragment,
      boosters: touching.size,
      boost,
    });
  }
  return boosted;
}

/** xorshift: the same board plans the same way twice. */
function makeRandom(seed) {
  // `>>> 0` keeps the state an unsigned 32-bit integer
  let state = numberOrIfNotFinite(seed, 1) >>> 0;
  if (state === 0) {
    state = 1;
  }
  return function nextRandom() {
    // xorshift32 step: shift and xor the bits of the state
    state ^= (state << 13) >>> 0;
    state >>>= 0;
    state ^= state >>> 17;
    state ^= (state << 5) >>> 0;
    state >>>= 0;
    return state / 4294967296;
  };
}

function fits(grid, width, height, geometry, cellX, cellY) {
  if (cellX < 0 || cellY < 0 || cellX + geometry.width > width || cellY + geometry.height > height) {
    return false;
  }
  for (const [dx, dy] of geometry.cells) {
    if (grid[(cellY + dy) * width + (cellX + dx)] !== -1) {
      return false;
    }
  }
  return true;
}

function stampCells(grid, width, geometry, cellX, cellY, value) {
  for (const [dx, dy] of geometry.cells) {
    grid[(cellY + dy) * width + (cellX + dx)] = value;
  }
}

/** Every spot a fragment fits on the grid, all rotations. */
function spotsFor(grid, width, height, fragment) {
  const spots = [];
  for (const geometry of fragment.rotations) {
    for (let cellY = 0; cellY + geometry.height <= height; cellY++) {
      for (let cellX = 0; cellX + geometry.width <= width; cellX++) {
        if (fits(
          grid,
          width,
          height,
          geometry,
          cellX,
          cellY,
        )) {
          spots.push({ shapeGeometry: geometry, x: cellX, y: cellY });
        }
      }
    }
  }
  return spots;
}

// how many times a fragment index is already on the board
function usedCount(used, index) {
  const count = used.get(index);
  if (!count) {
    return 0;
  }
  return count;
}

/**
 * The best board found in `rounds` samples: a biased shuffle of the payload, a greedy fill
 * towards the edges, boosters into the gaps by marginal score, then a prune (each payload
 * splits the charge, so a weak one can cost the strong ones more than it earns). Greed alone
 * never leaves the booster-shaped hole good boards need, hence sampling. Resumable: pass
 * `best` and `restarts` back in; never returns worse than `best`. Rounds, not a clock, so the
 * same seed lays the same board on any machine. -> {placements, value, restarts}.
 */
export function planLayout(fragments, options) {
  const { width, height, score, rounds = 200, seed = 1, best = null, restarts = 0 } = options;
  const random = makeRandom(seed + restarts * 7919);
  const entries = fragments.map((fragment, index) => ({ fragmentDef: fragment, index }));
  const payload = entries.filter((entry) => !entry.fragmentDef.booster);
  const boosters = entries.filter((entry) => entry.fragmentDef.booster);
  let top;
  if (best && Array.isArray(best.placements)) {
    top = { placements: best.placements, value: numberOrIfNotFinite(best.value) };
  } else {
    top = { placements: [], value: 0 };
  }
  // each payload fragment scored alone at the corner
  const alone = new Map();
  for (const entry of payload) {
    const single = [{
      index: entry.index,
      rotation: entry.fragmentDef.rotations[0].rotation,
      x: 0,
      y: 0,
    }];
    alone.set(entry.index, Math.max(0, score(single)));
  }
  const scoring = payload.filter((entry) => alone.get(entry.index) > 0);
  const ranked = scoring.sort((first, second) => alone.get(second.index) - alone.get(first.index));
  if (!ranked.length) {
    return { ...top, restarts };
  }
  for (let round = 1; round <= rounds; round++) {
    const grid = new Int16Array(width * height).fill(-1);
    const placements = [];
    const used = new Map();
    const order = ranked.slice();
    const heat = Math.min(1, 0.15 + round / 60); // early rounds try the obvious boards
    for (let i = order.length - 1; i > 0; i--) {
      if (random() > heat) {
        continue;
      }
      const j = Math.floor(random() * (i + 1));
      const swap = order[i];
      order[i] = order[j];
      order[j] = swap;
    }
    const cap = 1 + Math.floor(random() * order.length);
    for (const entry of order) {
      if (placements.length >= cap) {
        break;
      }
      if (usedCount(used, entry.index) >= entry.fragmentDef.limit) {
        continue;
      }
      const spots = spotsFor(
        grid,
        width,
        height,
        entry.fragmentDef,
      );
      if (!spots.length) {
        continue;
      }
      for (const spot of spots) {
        spot.key = spot.x + spot.y + (random() - 0.5) * 2; // jitter drawn once, not in the comparator
      }
      spots.sort((first, second) => first.key - second.key);
      const pickRange = Math.min(spots.length, 1 + Math.floor(spots.length * 0.35));
      const pick = spots[Math.floor(random() * pickRange)];
      stampCells(
        grid,
        width,
        pick.shapeGeometry,
        pick.x,
        pick.y,
        placements.length,
      );
      placements.push({
        index: entry.index,
        rotation: pick.shapeGeometry.rotation,
        x: pick.x,
        y: pick.y,
      });
      used.set(entry.index, usedCount(used, entry.index) + 1);
    }
    if (!placements.length) {
      continue;
    }
    let current = score(placements);
    const ring = new Set();
    for (const placement of placements) {
      for (const [dx, dy] of geometryOf(fragments, placement).ring) {
        ring.add(`${placement.x + dx},${placement.y + dy}`);
      }
    }
    while (true) {
      let add = null;
      for (const entry of boosters) {
        if (usedCount(used, entry.index) >= entry.fragmentDef.limit) {
          continue;
        }
        for (const spot of spotsFor(
          grid,
          width,
          height,
          entry.fragmentDef,
        )) {
          const touchesRing = spot.shapeGeometry.cells.some(([dx, dy]) => ring.has(`${spot.x + dx},${spot.y + dy}`));
          if (!touchesRing) {
            continue; // touches nothing: 5 cells for nothing
          }
          const trialBoard = placements.concat([{
            index: entry.index,
            rotation: spot.shapeGeometry.rotation,
            x: spot.x,
            y: spot.y,
          }]);
          const value = score(trialBoard);
          if (!add || value > add.value) {
            add = { fragmentEntry: entry, spotRow: spot, value };
          }
        }
      }
      if (!add || add.value <= current + 1e-9) {
        break;
      }
      stampCells(
        grid,
        width,
        add.spotRow.shapeGeometry,
        add.spotRow.x,
        add.spotRow.y,
        placements.length,
      );
      placements.push({
        index: add.fragmentEntry.index,
        rotation: add.spotRow.shapeGeometry.rotation,
        x: add.spotRow.x,
        y: add.spotRow.y,
      });
      used.set(add.fragmentEntry.index, usedCount(used, add.fragmentEntry.index) + 1);
      current = add.value;
    }
    let pruned = current > top.value * 0.9;
    while (pruned) {
      pruned = false;
      for (let i = 0; i < placements.length; i++) {
        if (fragments[placements[i].index].booster) {
          continue;
        }
        const trial = placements.filter((placement, j) => j !== i);
        if (!trial.some((placement) => !fragments[placement.index].booster)) {
          continue;
        }
        const value = score(trial);
        if (value > current + 1e-9) {
          placements.splice(i, 1);
          current = value;
          pruned = true;
          break;
        }
      }
    }
    if (current > top.value) {
      top = { placements, value: current };
    }
  }
  return { ...top, restarts: restarts + rounds };
}

// the payload each route charges (the hacking set on the factions route, the combat set on blade; the maze route
// charisma, the labs' gate, with the hacking set its LEVEL step needs: GAME CotMG/Fragment.ts id 18)
const HACKING = ["Hacking", "HackingSpeed", "HackingMoney", "HackingGrow"];
const ROUTE_TYPES = {
  factions: HACKING,
  maze: ["Charisma", ...HACKING],
  blade: ["Strength", "Defense", "Dexterity", "Agility", "Bladeburner"],
};
const RANK_CHARGE = 1e4; // a charge's threads and count, to rank boards only (the ln makes the pick insensitive to it)

/**
 * The route's fixed board on a width x height gift (data: data/os-fragments.txt): planLayout with its fixed seed, scored by
 * the sum of ln(effect) of the route's payload, every payload charged in turn (worker/charge.js: the count splits F ways).
 * -> [{id, x, y, rot, charge}]: charge false for a booster (the game refuses to charge one, NetscriptFunctions/Stanek.ts:40).
 */
export function routeBoard(data, width, height, route) {
  const fragments = prepareFragments(data.fragments, data.types);
  let typeNames = ROUTE_TYPES[route];
  if (!typeNames) {
    typeNames = HACKING;
  }
  const want = new Set(typeNames.map((typeName) => data.types[typeName]));
  function scoreBoard(placements) {
    const boosted = boardBoosts(placements, fragments);
    const payloadCount = Math.max(1, boosted.length);
    const live = boosted.filter((item) => want.has(item.fragment.type));
    let total = 0;
    for (const item of live) {
      total = total + Math.log(calculateEffect(
        RANK_CHARGE,
        RANK_CHARGE / payloadCount,
        item.fragment.power,
        item.boost,
      ));
    }
    return total;
  }
  const { placements } = planLayout(fragments, { width, height, score: scoreBoard });
  return placements.map((placement) => ({
    id: fragments[placement.index].id,
    x: placement.x,
    y: placement.y,
    rotationIndex: placement.rotation,
    charge: !fragments[placement.index].booster,
  }));
}

// the stat each route's install gain measures (brain/rules.js batchGain): Genesis cuts it x0.9 (Augmentations.ts:1592-1610)
const GAIN_TYPES = {
  factions: ["Hacking"],
  maze: ["Charisma"],
  blade: ["Strength", "Defense", "Dexterity", "Agility"],
};
const HACK_INCOME = ["HackingSpeed", "HackingMoney", "HackingGrow"]; // pay only where a hack pays (ScriptHackMoneyGain > 0)
const paysMemo = new Map();
/** The gift is worth accepting on a width x height board at node power nodePower: the route's board (routeBoard) holds a fragment on the
 * stat the route's gain measures, which Genesis cuts, or a hacking-income fragment on a node where a hack pays (hackPays), and the
 * node's power is above 0. BN8's 2x3 minimum (StaneksGiftExtraSize -99) holds only HackingSpeed and BN8's hack pays $0
 * (ScriptHackMoneyGain 0): Genesis would be x0.9 for nothing. Memoized: the layout search is fixed per size and route. */
export function boardPays(data, width, height, route, nodePower = 1, hackPays = true) {
  const memoKey = `${width}x${height}:${route}:${hackPays}`;
  if (!paysMemo.has(memoKey)) {
    let gainNames = GAIN_TYPES[route];
    if (!gainNames) {
      gainNames = GAIN_TYPES.factions;
    }
    let incomeNames = [];
    if (hackPays) {
      incomeNames = HACK_INCOME;
    }
    const typeNames = [...gainNames, ...incomeNames];
    const want = new Set(typeNames.map((typeName) => data.types[typeName]));
    const byId = new Map(data.fragments.map((fragment) => [fragment.id, fragment]));
    const board = routeBoard(
      data,
      width,
      height,
      route,
    );
    const pays = board.some((spot) => {
      const fragment = byId.get(spot.id);
      let fragmentType;
      if (fragment) {
        fragmentType = fragment.type;
      }
      return want.has(fragmentType);
    });
    paysMemo.set(memoKey, pays);
  }
  if (!(nodePower > 0)) {
    return false;
  }
  return paysMemo.get(memoKey);
}

/**
 * Whether a layout is legal on a width x height board: inside the frame, no overlap, no
 * fragment past its limit (StaneksGift.canPlace). -> {ok, why}.
 */
export function checkLayout(placements, fragments, width, height) {
  const cells = new Set();
  const counts = new Map();
  for (const placement of placements) {
    const fragment = fragments[placement.index];
    let geometry = fragment;
    if (fragment) {
      geometry = geometryOf(fragments, placement);
    }
    if (!geometry) {
      return { ok: false, why: `unknown index=${placement.index}` };
    }
    const outside = placement.x < 0 || placement.y < 0 || placement.x + geometry.width > width || placement.y + geometry.height > height;
    if (outside) {
      return { ok: false, why: `bounds id=${fragment.id}` };
    }
    let count = counts.get(fragment.id);
    if (!count) {
      count = 0;
    }
    counts.set(fragment.id, count + 1);
    if (counts.get(fragment.id) > fragment.limit) {
      return { ok: false, why: `limit id=${fragment.id}` };
    }
    for (const [dx, dy] of geometry.cells) {
      const cellKey = `${placement.x + dx},${placement.y + dy}`;
      if (cells.has(cellKey)) {
        return { ok: false, why: `overlap id=${fragment.id}` };
      }
      cells.add(cellKey);
    }
  }
  return { ok: true, why: "ok" };
}
