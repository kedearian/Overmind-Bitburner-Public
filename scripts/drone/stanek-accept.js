// drone/stanek-accept.js: accept Stanek's Gift. 3.60 GB, fits an 8 GB home.
// Args: jobId json{} -> done.data {accepted}. Meant to run
// only with BN13/SF13, so a refusal means a non-NeuroFlux aug is owned or queued
// (CotMG/Helper.tsx canAcceptStaneksGift): why "augOwned". The window never reopens that run.
// acceptGift joins the Church and installs Genesis at once; true again if already accepted.

import { sendDone } from "/core/ports.js";
import { messageOrError as errorMessage } from "/core/helpers.js";

/** @param {NS} ns */
export async function main(ns) {
  ns.disableLog("ALL");
  const id = ns.args[0];
  let accepted = false;
  let why = "";
  try {
    accepted = ns.stanek.acceptGift() === true;
    if (!accepted) {
      why = "augOwned";
    }
  } catch (err) {
    why = String(errorMessage(err)).slice(0, 80);
  }
  await sendDone(
    ns,
    "drone:stanek-accept",
    id,
    accepted,
    why,
    { accepted },
  );
}
