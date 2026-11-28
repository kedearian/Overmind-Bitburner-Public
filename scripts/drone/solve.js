// drone/solve.js: one coding contract, one answer. 16.60 GB.
// Args: jobId, JSON {host, file}. Reads type and data, runs plan/solve, submits once.
// done.data {type, reward, answered}; ok:false why "wrong" | "noSolver type=X" | "badArgs".
// Gotchas: the brain logs the try before the exec, so a crash never burns a second one.
// One getContract (15 GB) reads type and data and carries submit: cheaper than getContractType +
// getData + attempt (20 GB). Never a field named after an ns call (a `.run` or `.share` read bills it).

import { sendDone } from "/core/ports.js";
import { solverFor } from "/plan/solve/math.js";
import { messageOrError as errorMessage } from "/core/helpers.js";

const FROM = "drone:solve";

/** @param {NS} ns */
export async function main(ns) {
  ns.disableLog("ALL");
  const id = ns.args[0];
  let job = null;
  try {
    job = JSON.parse(String(ns.args[1]));
  } catch {
    job = null;
  }
  if (!job || typeof job.host !== "string" || typeof job.file !== "string") {
    await sendDone(
      ns,
      FROM,
      id,
      false,
      "badArgs",
      null,
    );
    return;
  }
  const contractApi = ns.codingcontract;
  let type = "";
  try {
    const contract = contractApi.getContract(job.file, job.host);
    type = String(contract.type);
    const solver = solverFor(type);
    if (!solver) {
      await sendDone(
        ns,
        FROM,
        id,
        false,
        `noSolver type=${type}`,
        { type, reward: "", answered: false },
      );
      return;
    }
    const reward = contract.submit(solver(contract.data));
    const ok = typeof reward === "string" && reward !== "";
    if (ok) {
      ns.toast(`Contract solved: ${type} -> ${reward}`, "success", 8000); // 0 GB
    }
    let why = "wrong";
    let rewardOut = "";
    if (ok) {
      why = "";
      rewardOut = reward;
    }
    await sendDone(
      ns,
      FROM,
      id,
      ok,
      why,
      { type, reward: rewardOut, answered: true },
    );
  } catch (err) {
    await sendDone(
      ns,
      FROM,
      id,
      false,
      String(errorMessage(err)),
      { type, reward: "", answered: false },
    );
  }
}
