// drone/copy.js: copy files from home to hosts in one exec. 2.20 GB.
// Args: jobId json {hosts, files, extra?: {host: files}}; extra = the drone host's drone
// files. One JSON arg, so one exec covers every host.
// The brain carries no file-copy call of its own (it would not fit in 8 GB).
// done.data {hosts: copied, missing: hosts where a file did not arrive, key: job.key echoed}.

import { sendDone } from "/core/ports.js";

/** @param {NS} ns */
export async function main(ns) {
  ns.disableLog("ALL");
  const id = ns.args[0];
  let job;
  try {
    job = JSON.parse(String(ns.args[1]));
  } catch {
    job = null;
  }
  if (!job || !Array.isArray(job.hosts) || !Array.isArray(job.files)) {
    await sendDone(
      ns,
      "drone:copy",
      id,
      false,
      "badArgs",
      null,
    );
    return;
  }
  const copiedHosts = [];
  const missing = [];
  for (const host of job.hosts) {
    let ok = false;
    let files = job.files;
    if (job.extra && Array.isArray(job.extra[host])) {
      files = [...job.files, ...job.extra[host]];
    }
    try {
      ok = ns.scp(files, host, "home") === true;
    } catch {
      ok = false;
    }
    if (ok) {
      copiedHosts.push(host);
    } else {
      missing.push(host);
    }
  }
  let why = "";
  if (missing.length > 0) {
    why = `missing=${missing.length}`;
  }
  let key = null;
  if (job.key !== undefined && job.key !== null) {
    key = job.key;
  }
  await sendDone(
    ns,
    "drone:copy",
    id,
    missing.length === 0,
    why,
    { hosts: copiedHosts, missing, key },
  );
}
