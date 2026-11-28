// lobe/eye/sleeve.js: the SLEEVES card's BODIES page: one line a sleeve with its task in words,
// then one skills table (a row a sleeve), from the sleeve system's body rows. Pure data, 0 GB.
// The table's columns fit the 64ch pane with four-digit skills.

import { makeLine, withTip } from "/lobe/eye/pages.js";
import { DASH, isNumber, tableRowLine, textOrDash, keyInWords } from "/lobe/eye/rows.js";

/** A figure padded on the left to a fixed width. */
function column(value, width = 5) {
  return textOrDash(value).padStart(width);
}

/** A percentage padded on the left to a fixed width; a dash when it is not a number. */
function percentColumn(value, width) {
  let text = DASH;
  if (isNumber(value)) {
    text = `${value}%`;
  }
  return text.padStart(width);
}

/** The value itself when it is truthy, else "?". */
function orQuestion(value) {
  if (value) {
    return value;
  }
  return "?";
}

/** A sleeve task row (lobe/sleeve.js taskOf) in words. */
export function sleeveTaskText(task) {
  if (!task || typeof task !== "object") {
    return DASH;
  }
  switch (task.kind) {
    case "recovery": return "shock recovery";
    case "sync": return "synchronize";
    case "crime": return `crime: ${orQuestion(task.target)}`;
    case "faction": {
      let workType = "";
      if (task.type) {
        workType = ` (${task.type})`;
      }
      return `faction: ${orQuestion(task.target)}${workType}`;
    }
    case "company": return `company: ${orQuestion(task.target)}`;
    case "gym": {
      let place = "";
      if (task.target) {
        place = ` at ${task.target}`;
      }
      return `gym: ${orQuestion(task.stat)}${place}`;
    }
    case "class": {
      let place = "";
      if (task.target) {
        place = ` at ${task.target}`;
      }
      return `class: ${orQuestion(task.course)}${place}`;
    }
    case "blade": {
      let contract = "";
      if (task.contract) {
        contract = ` (${task.contract})`;
      }
      return `bladeburner: ${orQuestion(task.action)}${contract}`;
    }
    default: return "idle";
  }
}

/** The header row of the skills table. */
function skillHeader() {
  const headings = ["#".padEnd(3)];
  for (const skill of ["hack", "str", "def", "dex", "agi", "cha", "int"]) {
    headings.push(skill.padStart(5));
  }
  headings.push("shock".padStart(7));
  headings.push("sync".padStart(6));
  const parts = headings.map((heading) => [heading, "disabled"]);
  return tableRowLine(...parts);
}

const SKILL_HEAD = skillHeader();

/** One task line: the sleeve's number, its task, its city and why its last order was skipped. */
function taskLine([index, task, , , , , , , , , , city, plan], refused) {
  const why = refused.get(index);
  const idle = !task || task.kind === "idle";
  let taskColor = "success";
  if (idle) {
    taskColor = "disabled";
  }
  let cityText = "";
  if (city) {
    cityText = ` · ${city}`;
  }
  let skippedText = "";
  if (why) {
    skippedText = ` · skipped: ${keyInWords(why)}`;
  }
  const line = makeLine(
    [String(index).padEnd(3), "primary"],
    [sleeveTaskText(task), taskColor],
    [cityText, "disabled"],
    [skippedText, "warning"]
  );
  let planText = "";
  if (plan) {
    planText = `; why: ${plan}`;
  }
  let skippedTip = "";
  if (why) {
    skippedTip = `; the last order row was skipped (${why})`;
  }
  return withTip(line, `sleeve ${index}: ${sleeveTaskText(task)}${planText}${skippedTip}`);
}

/** One row of the skills table. */
function skillRow([index, , shock, sync, hacking, strength, defense, dexterity, agility, charisma, intelligence]) {
  let shockColor = "disabled";
  if (isNumber(shock) && shock > 0) {
    shockColor = "warning";
  }
  let syncColor = "disabled";
  if (isNumber(sync) && sync < 100) {
    syncColor = "warning";
  }
  const row = tableRowLine(
    [String(index).padEnd(3), "primary"],
    [column(hacking), "hack"],
    [column(strength), "combat"],
    [column(defense), "combat"],
    [column(dexterity), "combat"],
    [column(agility), "combat"],
    [column(charisma), "cha"],
    [column(intelligence), "primary"],
    [percentColumn(shock, 7), shockColor],
    [percentColumn(sync, 6), syncColor],
  );
  return withTip(row, `sleeve ${index}: skills; shock cuts every gain and recovery clears it, sync scales what the sleeve's work gives us`);
}

/** The BODIES page: a task line a sleeve, then the skills table. bodies: [i, task, shock, sync, hk, str, def, dex, agi, cha, int, city, plan why] rows; refused: Map i -> why. */
export function sleeveBodiesPage(bodies, refused) {
  const tasks = bodies.map((body) => taskLine(body, refused));
  const rows = bodies.map((body) => skillRow(body));
  const skillsRule = { spans: [["  ─ skills ─", "disabled"]], rule: true };
  return [...tasks, skillsRule, SKILL_HEAD, ...rows];
}
