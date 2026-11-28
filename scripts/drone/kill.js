// drone/kill.js: stop processes by pid. 2.30 GB.
// Args: jobId pid... The brain never carries the kill call (0.5 GB it cannot spare at
// 8 GB): a lobe that sent no bye, a duplicate pid, a dead lobe all end here.
// An arg "pid|host|file" kills only while that pid still runs that file there: after a page
// reload pids restart and an old one can name another lobe or the brain. A plain pid kills as is.
// A pid already gone is fine: done.data {stopped, gone, other}.

import { sendDone } from "/core/ports.js";

/** @param {NS} ns */
export async function main(ns) {
  ns.disableLog("ALL");
  const id = ns.args[0];
  const stopped = [];
  const gone = [];
  const other = [];
  for (const killArg of ns.args.slice(1)) {
    const [pidText, host, file] = String(killArg).split("|");
    const pid = Math.floor(Number(pidText));
    if (host && file) {
      let row = null;
      try {
        const found = ns.ps(host).find((entry) => entry.pid === pid);
        if (found) {
          row = found;
        }
      } catch {
        row = null;
      }
      if (!row) {
        gone.push(pid);
        continue;
      }
      if (String(row.filename).replace(/^\//, "") !== file.replace(/^\//, "")) {
        other.push(pid);
        continue;
      }
    }
    let ok = false;
    try {
      if (pid > 0) {
        ok = ns.kill(pid) === true;
      }
    } catch {
      ok = false;
    }
    if (ok) {
      stopped.push(pid);
    } else {
      gone.push(pid);
    }
  }
  await sendDone(
    ns,
    "drone:kill",
    id,
    true,
    "",
    { stopped, gone, other },
  );
}
