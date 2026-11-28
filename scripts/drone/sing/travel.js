// drone/sing/travel.js: one flight, the API path of the `travel` verb.
// The brain sends this child so it pays no Singularity RAM itself.
// Gotchas: travelToCity answers false on a short fare ($200k) and throws on a bad city name;
// a flight to the city we stand in still charges the fare and answers true. One trip only, so no
// cash or clock reads here.
// RAM: 1.6 + 2 x m (travelToCity 2; m = 16/4/1 by SF4). Table 1.6 + 2.
// Args: jobId json {city}. done.data {result: {city}}.

import { sendDone, oneWord } from "/core/ports.js";
import { messageOrError as errorMessage } from "/core/helpers.js";

const WHO = "drone:sing-travel";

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
  let city = "";
  if (job && typeof job.city === "string") {
    city = job.city;
  }
  if (!city) {
    await sendDone(
      ns,
      WHO,
      id,
      false,
      "badArgs",
      null,
    );
    return;
  }
  let ok = false;
  try {
    ok = ns.singularity.travelToCity(city) === true;
  } catch (err) {
    await sendDone(
      ns,
      WHO,
      id,
      false,
      `threw=${oneWord(errorMessage(err))}`,
      null,
    );
    return;
  }
  // False means the fare bounced: wheels stay on the tarmac, the brain re-plans.
  let why;
  let cityOut = null;
  if (ok) {
    why = `city=${oneWord(city)}`;
    cityOut = city;
  } else {
    why = `refused=travelToCity city=${oneWord(city)}`;
  }
  await sendDone(
    ns,
    WHO,
    id,
    ok,
    why,
    { result: { city: cityOut } },
  );
}
