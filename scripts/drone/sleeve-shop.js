// drone/sleeve-shop.js: Bootloader, who buys from The Covenant, a sleeve or memory: the sleeve lobe's
// hand. 9.60 GB. It boots each new sleeve with our mind; toasts each new body.
// Args: jobId json{operationName: "sleeve"} or json{operationName: "memory", bodyIndex, buyCount} -> done.data {operationName, bodyIndex, buyCount, ok, message} on
// SLEEVE_REPLY, the lobe that started it. Why a drone: purchaseSleeve and upgradeMemory work in BN10
// only (checkBitNodeRequirement), so the lobe never carries their 8 GB; it buys inside the budget the
// brain granted for a body priced in route hours. Both calls answer {success, message}: a refusal is
// ok false with the game's message. A body in a jar, to go.

import { PORT, sendReply } from "/core/ports.js";
import { messageOrError as errorMessage } from "/core/helpers.js";

/** Sends the done reply to the sleeve lobe's port. */
function sendDone(ns, from, id, ok, why, data) {
  return sendReply(
    ns,
    from,
    id,
    ok,
    why,
    data,
    PORT["SLEEVE_REPLY"],
    "sleeve",
  );
}

/** Toasts the new sleeves, when there are any. */
function toastNewSleeves(ns, newSleeves) {
  if (newSleeves > 0) {
    try {
      let message = `We booted ${newSleeves} new sleeves. More bodies run our mind.`;
      if (newSleeves === 1) {
        message = "We booted a new sleeve. One more body runs our mind.";
      }
      ns.toast(message, "info", 12000);
    } catch {
      // no toast
    }
  }
}

/** The game's refusal message (or "refused" when it gave none), cut to 80 characters. */
function refusalText(answer) {
  let message = "refused";
  if (answer && answer.message) {
    message = answer.message;
  }
  return String(message).slice(0, 80);
}

/** @param {NS} ns */
export async function main(ns) {
  ns.disableLog("ALL");
  const id = ns.args[0];
  let order = {};
  try {
    let orderText = ns.args[1];
    if (!orderText) {
      orderText = "{}";
    }
    order = JSON.parse(String(orderText));
    if (!order) {
      order = {};
    }
  } catch {
    order = {};
  }
  // a chain {ops: [...]} buys in order and stops at the first refusal
  if (Array.isArray(order.ops)) {
    const got = [];
    let why = "";
    for (const step of order.ops) {
      let answer = null;
      try {
        if (step.operationName === "sleeve") {
          answer = ns.sleeve.purchaseSleeve();
        } else {
          const sleeveIndex = Math.floor(Number(step.bodyIndex));
          let memoryNumber = Number(step.buyCount);
          if (!memoryNumber) {
            memoryNumber = 1;
          }
          answer = ns.sleeve.upgradeMemory(sleeveIndex, Math.max(1, Math.floor(memoryNumber)));
        }
      } catch (err) {
        why = String(errorMessage(err)).slice(0, 80);
      }
      if (!(answer && answer.success === true)) {
        if (!why) {
          why = refusalText(answer);
        }
        break;
      }
      if (step.operationName === "sleeve") {
        got.push("sleeve");
      } else {
        got.push(`memory:${step.bodyIndex}+${step.buyCount}`);
      }
    }
    toastNewSleeves(ns, got.filter((item) => item === "sleeve").length);
    const allBought = got.length === order.ops.length;
    await sendDone(
      ns,
      "drone:sleeve-shop",
      id,
      allBought,
      why,
      {
        operationName: "chain",
        got,
        ok: allBought,
        message: why,
      },
    );
    return;
  }
  let op = "";
  if (order.operationName) {
    op = String(order.operationName);
  }
  const sleeveIndex = Math.floor(Number(order.bodyIndex));
  let memoryNumber = Number(order.buyCount);
  if (!memoryNumber) {
    memoryNumber = 1;
  }
  const memoryAmount = Math.max(1, Math.floor(memoryNumber));
  let answer = null;
  let why = "";
  try {
    if (op === "sleeve") {
      answer = ns.sleeve.purchaseSleeve();
    } else if (op === "memory" && Number.isInteger(sleeveIndex) && sleeveIndex >= 0) {
      answer = ns.sleeve.upgradeMemory(sleeveIndex, memoryAmount);
    } else if (op) {
      why = `op=${op}`;
    } else {
      why = "op=none";
    }
  } catch (err) {
    why = String(errorMessage(err)).slice(0, 80);
  }
  let ok = false;
  if (answer && answer.success === true) {
    ok = true;
  }
  if (ok && op === "sleeve") {
    toastNewSleeves(ns, 1);
  }
  if (!why && !ok) {
    why = refusalText(answer);
  }
  let indexOut = null;
  let amountOut = null;
  if (op === "memory") {
    indexOut = sleeveIndex;
    amountOut = memoryAmount;
  }
  let message = why;
  if (answer) {
    if (answer.message) {
      message = String(answer.message);
    } else {
      message = "";
    }
  }
  await sendDone(
    ns,
    "drone:sleeve-shop",
    id,
    ok,
    why,
    {
      operationName: op,
      bodyIndex: indexOut,
      buyCount: amountOut,
      ok,
      message,
    },
  );
}
