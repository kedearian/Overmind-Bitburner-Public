// drone/breach.js: break the node through the Singularity. 1.6 + 32 x m
// GB: 33.6 at SF4.3 or in BN4, 129.6 at SF4.2, 513.6 below. Args: jobId nextNode.
// The game kills every script inside the call and runs drone/rebirth.js in the new node.
// Waking after the call means the game refused (no door open): done ok false.

import { sendDone } from "/core/ports.js";
import { messageOrError as errorMessage } from "/core/helpers.js";

const REBIRTH = "drone/rebirth.js";

/** @param {NS} ns */
export async function main(ns) {
  ns.disableLog("ALL");
  const id = ns.args[0];
  let nodeNumber = Number(ns.args[1]);
  if (!nodeNumber) {
    nodeNumber = 0;
  }
  const next = Math.floor(nodeNumber);
  if (!(next >= 1 && next <= 15)) {
    await sendDone(
      ns,
      "drone:breach",
      id,
      false,
      `badNode=${ns.args[1]}`,
      null,
    );
    return;
  }
  try {
    ns.singularity.destroyW0r1dD43m0n(next, REBIRTH);
  } catch (err) {
    await sendDone(
      ns,
      "drone:breach",
      id,
      false,
      String(errorMessage(err)),
      null,
    );
    return;
  }
  await ns.asleep(1000);
  await sendDone(
    ns,
    "drone:breach",
    id,
    false,
    "refused",
    { next },
  );
}
