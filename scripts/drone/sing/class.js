// drone/sing/class.js: take a university course or a gym workout (the `class` verb).
// The brain picks venue and course.
// Gotchas: the venue picks the call: every gym's LocationName holds "Gym" ("Powerhouse
// Gym"), every university's does not. Both calls answer false (no throw) in the wrong city;
// this child never flies, the brain sends `travel` first. Course is the game's value
// ("Algorithms", "str"). Unfocused costs nothing: ClassWork has no focus penalty.
// RAM: 1.6 + 4.5 x m (universityCourse 2, gymWorkout 2, getCurrentWork 0.5).
// Table 1.6 + 5.5 (stopAction is work.js's).
// Args: jobId json {city, venue, course, focus?}.
// done.data {result: {doing: {kind: "class"|"gym", target: venue, type: course}}}.

import { sendDone, oneWord } from "/core/ports.js";
import { messageOrError as errorMessage } from "/core/helpers.js";

const WHO = "drone:sing-class";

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
  let venue = "";
  if (job && typeof job.venue === "string") {
    venue = job.venue;
  }
  let course = "";
  if (job && typeof job.course === "string") {
    course = job.course;
  }
  if (!venue || !course) {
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
  const isGym = venue.toLowerCase().includes("gym");
  const focus = job.focus === true;
  try {
    const currentWork = ns.singularity.getCurrentWork();
    if (currentWork && String(currentWork.type) === "GRAFTING") {
      let graftName = "?";
      if (currentWork.augmentation) {
        graftName = currentWork.augmentation;
      }
      await sendDone(
        ns,
        WHO,
        id,
        false,
        `grafting=${oneWord(String(graftName))}`,
        null,
      );
      return;
    }
    let ok;
    if (isGym) {
      ok = ns.singularity.gymWorkout(venue, course, focus) === true;
    } else {
      ok = ns.singularity.universityCourse(venue, course, focus) === true;
    }
    let kind = "class";
    if (isGym) {
      kind = "gym";
    }
    let doing = null;
    if (ok) {
      doing = { kind, target: venue, type: course };
    }
    const result = { doing };
    // A false here is nearly always the wrong city: the brain reads `city` and flies first.
    let why;
    if (ok) {
      why = `${kind}=${oneWord(venue)} course=${oneWord(course)}`;
    } else {
      let refusedCall = "universityCourse";
      if (isGym) {
        refusedCall = "gymWorkout";
      }
      let city = "?";
      if (job.city) {
        city = job.city;
      }
      why = `refused=${refusedCall} city=${oneWord(String(city))}`;
    }
    await sendDone(
      ns,
      WHO,
      id,
      ok,
      why,
      { result },
    );
  } catch (err) {
    await sendDone(
      ns,
      WHO,
      id,
      false,
      `threw=${oneWord(errorMessage(err))}`,
      null,
    );
  }
}
