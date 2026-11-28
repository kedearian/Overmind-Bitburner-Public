// drone/stanek-place.js: lay out or read Stanek's board. 12.40 GB.
// Args: jobId json{layout: [{id, x, y, rotationIndex}] | null, clear} -> done.data {placed, refused:
// [{id, why}], active: [{id, x, y, rotationIndex, highestCharge, numCharge, type, effect}], width, height}.
// A throw sends no active: the brain keeps the last board it read (an empty one would lay it again).
// layout null reads only. clear true wipes the board first (a rebuild; clearGift is 0 GB) and
// loses every charge. Else rows already on the board stay and the rest are placed in order.
// placeFragment answers false, never why: the reason comes from the board (StaneksGift.canPlace:
// bounds, limit, a taken cell). fragmentDefinitions is 0 GB and gives shapes and limits.

import { sendDone } from "/core/ports.js";
import { cellIsFull } from "/plan/stanek/board.js";
import { messageOrError as errorMessage } from "/core/helpers.js";

/** Board cells a fragment at (x, y, rotationIndex) covers. */
function cellsOf(definition, originX, originY, rotation) {
  const cells = [];
  const shape = definition.shape;
  let width;
  let height;
  if (rotation % 2 === 0) {
    width = shape[0].length;
    height = shape.length;
  } else {
    width = shape.length;
    height = shape[0].length;
  }
  for (let j = 0; j < height; j++) {
    for (let i = 0; i < width; i++) {
      if (cellIsFull(
        shape,
        i,
        j,
        rotation,
      )) {
        cells.push(`${originX + i},${originY + j}`);
      }
    }
  }
  return { out: cells, cellsWide: width, cellsHigh: height };
}

/** Why the game refused a row, read off the board it holds now. */
function whyRefused(definition, row, active, definitions, boardWidth, boardHeight) {
  if (!definition) {
    return "unknownId";
  }
  const footprint = cellsOf(
    definition,
    row.x,
    row.y,
    row.rotationIndex,
  );
  const rowCells = footprint.out;
  if (row.x < 0 || row.y < 0 || row.x + footprint.cellsWide > boardWidth || row.y + footprint.cellsHigh > boardHeight) {
    return "bounds";
  }
  const placedCount = active.filter((fragment) => fragment.id === definition.id).length;
  if (placedCount >= definition.limit) {
    return "limit";
  }
  const taken = new Set();
  for (const fragment of active) {
    const fragmentDefinition = definitions.get(fragment.id);
    if (fragmentDefinition) {
      for (const cell of cellsOf(
        fragmentDefinition,
        fragment.x,
        fragment.y,
        fragment.rotation,
      ).out) {
        taken.add(cell);
      }
    }
  }
  if (rowCells.some((cell) => taken.has(cell))) {
    return "taken";
  }
  return "refused";
}

/** @param {NS} ns */
export async function main(ns) {
  ns.disableLog("ALL");
  const id = ns.args[0];
  let request = {};
  try {
    let requestText = ns.args[1];
    if (!requestText) {
      requestText = "{}";
    }
    request = JSON.parse(String(requestText));
    if (!request) {
      request = {};
    }
  } catch {
    request = {};
  }
  const stanekApi = ns.stanek;
  let width = 0;
  let height = 0;
  try {
    width = stanekApi.giftWidth();
    height = stanekApi.giftHeight();
  } catch (err) {
    const why = String(errorMessage(err)).slice(0, 80);
    await sendDone(
      ns,
      "drone:stanek-place",
      id,
      false,
      why,
      {
        placed: 0,
        refused: [],
        width: 0,
        height: 0,
      },
    );
    return;
  }
  let layout = null;
  if (Array.isArray(request.layout)) {
    layout = request.layout;
  }
  const refused = [];
  let placed = 0;
  let active = [];
  // a board call that throws still sends the done, so the brain's row ends now, not at its deadline
  try {
    const definitions = new Map(stanekApi.fragmentDefinitions().map((definition) => [definition.id, definition]));
    if (layout) {
      if (request.clear === true) {
        stanekApi.clearGift();
      }
      active = stanekApi.activeFragments();
      for (const entry of layout) {
        const fragmentId = Number(entry.id);
        const atX = Number(entry.x);
        const atY = Number(entry.y);
        let rotation = Number(entry.rotationIndex);
        if (!rotation) {
          rotation = 0;
        }
        const row = {
          id: fragmentId,
          x: atX,
          y: atY,
          rotationIndex: rotation,
        };
        const alreadyPlaced = active.some(
          (fragment) => fragment.id === row.id && fragment.x === row.x && fragment.y === row.y && fragment.rotation === row.rotationIndex,
        );
        if (alreadyPlaced) {
          continue;
        }
        let ok = false;
        try {
          ok = stanekApi.placeFragment(
            row.x,
            row.y,
            row.rotationIndex,
            row.id,
          ) === true;
        } catch {
          ok = false;
        }
        if (ok) {
          placed += 1;
          active = stanekApi.activeFragments();
          continue;
        }
        const reason = whyRefused(
          definitions.get(row.id),
          row,
          active,
          definitions,
          width,
          height,
        );
        refused.push({ id: row.id, why: reason });
      }
    }
    active = stanekApi.activeFragments().map((fragment) => ({
      id: fragment.id,
      x: fragment.x,
      y: fragment.y,
      rotationIndex: fragment.rotation,
      highestCharge: fragment.highestCharge,
      numCharge: fragment.numCharge,
      type: fragment.type,
      effect: fragment.chargedEffect,
    }));
  } catch (err) {
    const why = String(errorMessage(err)).slice(0, 80);
    await sendDone(
      ns,
      "drone:stanek-place",
      id,
      false,
      why,
      {
        placed,
        refused,
        width,
        height,
      },
    );
    return;
  }
  let why = "";
  if (refused.length > 0) {
    why = `refused=${refused.length}`;
  }
  await sendDone(
    ns,
    "drone:stanek-place",
    id,
    refused.length === 0,
    why,
    {
      placed,
      refused,
      active,
      width,
      height,
    },
  );
}
