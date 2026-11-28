// drone/reboot.js: restart the brain on the new deploy. ~3.40 GB.
// Args: jobId brainPid ...brainArgs. Kills the brain by pid, then execs os-brain.js on
// home with the same args, no await between, so nothing grabs the freed RAM.
// No done after acting (the brain it would tell is gone; the new boot is the answer).
// A brain pid that is not running: nothing restarted (a brain stopped by hand stays down).

import { sendDone } from "/core/ports.js";
import { makeLog } from "/core/log.js";

const BRAIN = "os-brain.js";
const RETRY_MS = 60000;

/** @param {NS} ns */
export async function main(ns) {
  ns.disableLog("ALL");
  const id = ns.args[0];
  const pid = Math.floor(Number(ns.args[1]));
  const brainArgs = ns.args.slice(2);
  const log = makeLog(ns, "drone:reboot", "home");
  if (!(pid > 0) || !ns.kill(pid)) {
    await sendDone(
      ns,
      "drone:reboot",
      id,
      false,
      "noBrain",
      { pid },
    );
    return;
  }
  const giveUpAt = Date.now() + RETRY_MS;
  for (;;) {
    if (ns.exec(
      BRAIN,
      "home",
      { threads: 1 },
      ...brainArgs,
    )) {
      log.term("brain restarted on the new deploy");
      return;
    }
    if (Date.now() >= giveUpAt) {
      break;
    }
    await ns.asleep(1000);
  }
  log.term(`BRAIN DOWN :: ${BRAIN} did not start again. Type: run ${BRAIN} ${brainArgs.join(" ")}`);
}
