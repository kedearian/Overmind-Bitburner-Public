// drone/install.js: install the queued augmentations. 1.6 + 5 x m GB
// (installAugmentations 5; m = 16/4/1 by SF4). Args: jobId why.
// An empty queue is drone/reset.js's job (softReset): one file holding both names would
// bill both, 1.6 + 10.5 x m. A good install kills this script, so it answers only when the
// game refuses: an empty queue is the one refusal (Singularity.ts installAugmentations), and
// the answer carries that queue to the brain. A running graft is cancelled: the install was
// judged against it (the graft hold, or a manual INSTALL NOW) before the press.
// Callback: a flagless os-brain.js.

import { sendDone } from "/core/ports.js";
import { messageOrError as errorMessage } from "/core/helpers.js";

const BRAIN = "os-brain.js";

/** @param {NS} ns */
export async function main(ns) {
  ns.disableLog("ALL");
  const id = ns.args[0];
  try {
    const installed = ns.singularity.installAugmentations(BRAIN);
    if (installed === false) {
      await sendDone(
        ns,
        "drone:install",
        id,
        false,
        "emptyQueue",
        { result: { queue: [] } },
      );
    }
  } catch (err) {
    await sendDone(
      ns,
      "drone:install",
      id,
      false,
      String(errorMessage(err)),
      null,
    );
  }
}
