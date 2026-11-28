// lobe/screen/player.js: our errands on the screen path (no SF4).
// settings, travel, join, work, class, crime, read, stockPage. Each verb returns
// {ok, why, result, stay?} and fills ctx.readings with what the page showed on the way.
// Gotchas: travel answers only a dialog that names our city (a stale Sector-12 dialog can
// draw for a frame); starting work focuses the page (read it first, then unfocus per arg);
// a graft on screen blocks every work-slot click (a cancelled graft refunds nothing).
// Company work, joins and crime are isTrusted-guarded: dom-core click() handles it.

import { CITIES } from "/core/names.js";
import {
  click,
  flattenSpaces,
  findByText,
  findButton,
  findButtonStarting,
  findButtonsStarting,
  findButtonsContaining,
  waitUntil,
  openPage,
  confirmModal,
  openModals,
  modalSaying,
  leaveFocusedWork,
  isWorkFocused,
  UNFOCUS_LABEL,
  hasClickProp,
  attemptOr,
  OUR_WINDOWS_SELECTOR,
} from "/lobe/screen/dom-core.js";
import {
  setSuppressions,
  readFactionCards,
  readStanding,
  readOverviewWork,
  graftOnScreen,
  readAugQueue,
  readStockRows,
} from "/lobe/screen/dom-read.js";

export function failResult(why, result = null) {
  return { ok: false, why, result };
}

const WORK_BUTTON = { hacking: "Hacking Contracts", field: "Field Work", security: "Security Work" };

const GYM_STAT = {
  strength: "Strength",
  str: "Strength",
  defense: "Defense",
  def: "Defense",
  dexterity: "Dexterity",
  dex: "Dexterity",
  agility: "Agility",
  agi: "Agility",
};

/** The text of every p, h4, h5 and span on the page that is not ours. */
function pageTexts(doc) {
  const nodes = [...doc.querySelectorAll("p, h4, h5, span")];
  const theirNodes = nodes.filter((node) => !node.closest(OUR_WINDOWS_SELECTOR));
  return theirNodes.map((node) => flattenSpaces(node.textContent));
}

/** The city the page names: City page title or the Travel Agency's "From X, ...". */
export function cityOnPage(doc) {
  const texts = attemptOr(() => pageTexts(doc), []);
  for (const text of texts) {
    if (CITIES.includes(text)) {
      return text;
    }
    const match = text.match(/^From (.+?), you can travel/);
    if (match && CITIES.includes(match[1])) {
      return match[1];
    }
  }
  return null;
}

/** City page, then a location by name (ASCII map span aria-label, or list button). */
export async function openLocation(ctx, name) {
  const doc = ctx.pageDocument;
  ctx.step(`city:${name}`);
  const cityShown = await openPage(
    ctx.sleep,
    doc,
    "City",
    () => findByText(doc, name)
  );
  if (!cityShown) {
    return false;
  }
  const city = cityOnPage(doc);
  if (city) {
    ctx.readings.city = city;
  }
  click(findByText(doc, name));
  const arrived = await waitUntil(ctx.sleep, () => {
    const returnButton = findButton(doc, "Return to World");
    if (returnButton) {
      return returnButton;
    }
    return !findByText(doc, name);
  });
  return Boolean(arrived);
}

/** Leave the Work page a start just opened, unless focus is wanted. True when unfocused, null when no Work page drew. */
async function settleFocus(ctx, focus) {
  const doc = ctx.pageDocument;
  const onWork = await waitUntil(ctx.sleep, () => findButton(doc, UNFOCUS_LABEL), 40);
  if (!onWork) {
    return null;
  }
  if (focus) {
    return false;
  }
  leaveFocusedWork(doc);
  await waitUntil(ctx.sleep, () => !isWorkFocused(doc), 40);
  return true;
}

/** Remember every faction card the page showed (rep without SF4). */
function noteFactions(ctx) {
  const cards = readFactionCards(ctx.pageDocument);
  if (cards.length) {
    ctx.readings.factions = cards;
  }
  return cards;
}

/** The Factions page has drawn: a Details or a Join! button. */
function factionsDrawn(doc) {
  const details = findButton(doc, "Details");
  if (details) {
    return details;
  }
  return findButtonStarting(doc, "Join!");
}

/** Factions page card holding the faction's name and a button labelled `label`. */
export function findFactionCard(doc, faction, label) {
  const papers = [...doc.querySelectorAll('[class*="MuiPaper-root"]')];
  const theirPapers = papers.filter((paper) => !paper.closest(OUR_WINDOWS_SELECTOR));
  const card = theirPapers.find((paper) => {
    const title = paper.querySelector("h6 span");
    if (!title) {
      return false;
    }
    if (flattenSpaces(title.textContent) !== faction) {
      return false;
    }
    const buttons = [...paper.querySelectorAll("button")];
    return buttons.some((button) => flattenSpaces(button.textContent) === label);
  });
  if (card) {
    return card;
  }
  return null;
}

/** A faction's own page has drawn: one of its work buttons, or its augmentations button. */
function factionPageDrawn(doc) {
  const hacking = findButton(doc, "Hacking Contracts");
  if (hacking) {
    return hacking;
  }
  const field = findButton(doc, "Field Work");
  if (field) {
    return field;
  }
  const security = findButton(doc, "Security Work");
  if (security) {
    return security;
  }
  return findButtonsContaining(doc, "Purchase Augmentations")[0];
}

/** Factions page -> the faction's own page (Details). Reads standing there. */
export async function openFactionPage(ctx, faction) {
  const doc = ctx.pageDocument;
  ctx.step(`factions:${faction}`);
  const factionsShown = await openPage(
    ctx.sleep,
    doc,
    "Factions",
    () => factionsDrawn(doc)
  );
  if (!factionsShown) {
    return "noFactionsPage";
  }
  noteFactions(ctx);
  const card = await waitUntil(ctx.sleep, () => findFactionCard(doc, faction, "Details"), 20);
  if (!card) {
    return "notMember";
  }
  click(findButton(card, "Details"));
  const there = await waitUntil(ctx.sleep, () => factionPageDrawn(doc));
  if (there) {
    return "";
  }
  return "noFactionPage";
}

export async function doSettings(ctx) {
  ctx.step("options");
  const switchResult = await setSuppressions(ctx.sleep, ctx.pageDocument);
  let why;
  if (switchResult.ok) {
    why = `switched=${switchResult.switched.length}`;
  } else {
    why = switchResult.why;
  }
  return { ok: switchResult.ok, why, result: { switched: switchResult.switched } };
}

/** The button or map span that buys a ticket to `city`, or null. */
function ticketFor(doc, city) {
  const button = findButtonsContaining(doc, `Travel to ${city}`)[0];
  if (button) {
    return button;
  }
  // the map: a span per city holding its first letter
  const spans = [...doc.querySelectorAll("span")];
  const letters = spans.filter((span) => !span.closest(OUR_WINDOWS_SELECTOR) && flattenSpaces(span.textContent) === city[0]);
  const mapSpan = letters.find((span) => hasClickProp(span));
  if (mapSpan) {
    return mapSpan;
  }
  return null;
}

export async function doTravel(ctx, data) {
  const doc = ctx.pageDocument;
  let city = "";
  if (data.city) {
    city = String(data.city);
  }
  if (!CITIES.includes(city)) {
    return failResult("badCity");
  }
  if (!(await openLocation(ctx, "Travel Agency"))) {
    return failResult("noTravelAgency");
  }
  ctx.step("ticket");
  const here = await waitUntil(ctx.sleep, () => cityOnPage(doc), 20);
  if (here === city) {
    return { ok: true, why: "here", result: { city } };
  }
  // Button form (DisableASCIIArt) or the map: a span per city holding its first letter.
  const target = await waitUntil(ctx.sleep, () => ticketFor(doc, city));
  if (!target) {
    return failResult(`noTicket=${city}`);
  }
  click(target);
  ctx.step("confirm");
  const asks = new RegExp(`travel to ${city}\\?`); // city names hold no regex specials
  const nowIn = new RegExp(`You are now in ${city}`);
  const ask = /Would you like to travel/;
  // Wait for the dialog that NAMES our city: it can draw one frame with a stale Sector-12.
  const seen = await waitUntil(ctx.sleep, () => {
    if (modalSaying(doc, asks)) {
      return "asks";
    }
    if (cityOnPage(doc) === city || modalSaying(doc, nowIn)) {
      return "moved";
    }
    return null;
  }, 20);
  if (seen === "asks") {
    await confirmModal(ctx.sleep, doc, { labels: ["Travel"], named: `travel to ${city}?` });
  } else if (!seen) {
    const askBox = openModals(doc).find((modal) => ask.test(flattenSpaces(modal.textContent)));
    if (askBox) {
      let cancel = findButton(askBox, "Cancel");
      if (!cancel) {
        cancel = askBox.querySelector(".MuiIconButton-root");
      }
      if (cancel) {
        click(cancel);
      }
      return failResult("staleTicket");
    }
    return failResult("noMove");
  }
  // Proof: the City page (travel() routes there) names the new city, or a "You are now in" box.
  let now = await waitUntil(ctx.sleep, () => {
    if (modalSaying(doc, nowIn)) {
      return city;
    }
    if (cityOnPage(doc) === city) {
      return city;
    }
    return null;
  }, 40);
  if (!now) {
    now = cityOnPage(doc);
  }
  if (now !== city) {
    let nowText = "unknown";
    if (now) {
      nowText = now;
    }
    return failResult(`notMoved now=${nowText}`);
  }
  ctx.readings.city = city;
  return { ok: true, why: `city=${city}`, result: { city } };
}

export async function doJoin(ctx, data) {
  const doc = ctx.pageDocument;
  let faction = "";
  if (data.faction) {
    faction = String(data.faction);
  }
  if (!faction) {
    return failResult("badArgs");
  }
  ctx.step("factions");
  const factionsShown = await openPage(
    ctx.sleep,
    doc,
    "Factions",
    () => factionsDrawn(doc)
  );
  if (!factionsShown) {
    return failResult("noFactionsPage");
  }
  if (findFactionCard(doc, faction, "Details")) {
    noteFactions(ctx);
    return { ok: true, why: "member", result: { joined: true } };
  }
  const card = findFactionCard(doc, faction, "Join!");
  if (!card) {
    return failResult("noInvite");
  }
  ctx.step("join");
  click(findButton(card, "Join!"));
  const joined = await waitUntil(ctx.sleep, () => findFactionCard(doc, faction, "Details"), 40);
  noteFactions(ctx);
  if (joined) {
    return { ok: true, why: `joined=${faction}`, result: { joined: true } };
  }
  return failResult("notJoined");
}

export async function doWork(ctx, data) {
  if (graftOnScreen(ctx.pageDocument)) {
    return failResult("grafting");
  }
  if (data.company) {
    return companyWork(ctx, data);
  }
  return factionWork(ctx, data);
}

async function factionWork(ctx, data) {
  const doc = ctx.pageDocument;
  let faction = "";
  if (data.faction) {
    faction = String(data.faction);
  }
  let type = "hacking";
  if (WORK_BUTTON[data.type]) {
    type = data.type;
  }
  if (!faction) {
    return failResult("badArgs");
  }
  const why = await openFactionPage(ctx, faction);
  if (why) {
    return failResult(why);
  }
  const standing = readStanding(doc);
  if (Number.isFinite(standing.rep)) {
    let knownFactions = ctx.readings.factions;
    if (!knownFactions) {
      knownFactions = [];
    }
    const otherFactions = knownFactions.filter((card) => card.name !== faction);
    let favor = null;
    if (Number.isFinite(standing.favor)) {
      favor = standing.favor;
    }
    const thisFaction = {
      name: faction,
      rep: standing.rep,
      favor,
      joined: true,
      invited: false,
    };
    ctx.readings.factions = [...otherFactions, thisFaction];
  }
  const workButton = findButton(doc, WORK_BUTTON[type]);
  if (!workButton) {
    return failResult(`noWork=${type}`);
  }
  ctx.step("start");
  click(workButton);
  const unfocused = await settleFocus(ctx, data.focus === true);
  if (unfocused === null) {
    return failResult("noWorkPage");
  }
  const doing = { kind: "faction", target: faction, type };
  ctx.readings.work = { type: "FACTION", faction, focused: !unfocused };
  return {
    ok: true,
    why: `work=${faction} type=${type}`,
    result: { doing, focus: !unfocused },
    stay: data.focus === true,
  };
}

/** The company's Work button is up, or a dialog drew. */
function hiredOrAnswered(doc) {
  const workButton = findButton(doc, "Work");
  if (workButton) {
    return workButton;
  }
  return openModals(doc).length;
}

async function companyWork(ctx, data) {
  const doc = ctx.pageDocument;
  let company = "";
  if (data.company) {
    company = String(data.company);
  }
  if (!(await openLocation(ctx, company))) {
    return failResult(`noCompany=${company}`);
  }
  ctx.step("desk");
  if (!findButton(doc, "Work")) {
    let want = "Software";
    if (data.apply) {
      want = String(data.apply);
    } else if (data.type) {
      want = String(data.type);
    }
    const jobButtons = findButtonsStarting(doc, "Apply").concat(findButtonsStarting(doc, "Pitch"));
    const apply = jobButtons.find((button) => !button.disabled && flattenSpaces(button.textContent).includes(want));
    if (!apply) {
      return failResult(`noJob=${want}`);
    }
    click(apply);
    await waitUntil(ctx.sleep, () => hiredOrAnswered(doc), 40);
    const said = openModals(doc).map((modal) => flattenSpaces(modal.textContent)).join(" ");
    const box = openModals(doc).pop();
    if (box) {
      let closeButton = box.querySelector(".MuiIconButton-root");
      if (!closeButton) {
        closeButton = findButton(box, "OK");
      }
      if (!closeButton) {
        closeButton = box;
      }
      click(closeButton);
    }
    const hired = await waitUntil(ctx.sleep, () => findButton(doc, "Work"), 20);
    if (!hired) {
      return failResult(`notHired said=${said.slice(0, 60).replace(/\s+/g, "_")}`);
    }
  }
  click(findButton(doc, "Work"));
  const unfocused = await settleFocus(ctx, data.focus === true);
  if (unfocused === null) {
    return failResult("noWorkPage");
  }
  ctx.readings.work = { type: "COMPANY", company, focused: !unfocused };
  let jobType = "";
  if (data.type) {
    jobType = String(data.type);
  }
  const doing = { kind: "company", target: company, type: jobType };
  return {
    ok: true,
    why: `work=${company}`,
    result: { doing, focus: !unfocused },
    stay: data.focus === true,
  };
}

/** Gym "Train Strength (", university "Study Computer Science (free)" / "Take X course (". */
export function classLabel(course) {
  let courseName = "";
  if (course) {
    courseName = String(course);
  }
  const gym = GYM_STAT[courseName.toLowerCase()];
  if (gym) {
    return `Train ${gym}`;
  }
  if (courseName === "Computer Science") {
    return "Study Computer Science";
  }
  return `Take ${courseName} course`;
}

export async function doClass(ctx, data) {
  const doc = ctx.pageDocument;
  let venue = "";
  if (data.venue) {
    venue = String(data.venue);
  }
  if (!venue || !data.course) {
    return failResult("badArgs");
  }
  if (graftOnScreen(doc)) {
    return failResult("grafting");
  }
  if (!(await openLocation(ctx, venue))) {
    return failResult(`noVenue=${venue}`);
  }
  const label = classLabel(data.course);
  const courseButton = await waitUntil(ctx.sleep, () => findButtonStarting(doc, label), 20);
  if (!courseButton) {
    return failResult(`noCourse=${data.course}`);
  }
  ctx.step("class");
  click(courseButton);
  // classes earn no focus bonus: always give the page back
  if ((await settleFocus(ctx, false)) === null) {
    return failResult("noWorkPage");
  }
  ctx.readings.work = { type: "CLASS" };
  const doing = { kind: "class", target: venue, type: String(data.course) };
  return { ok: true, why: `class=${data.course}`, result: { doing } };
}

export async function doCrime(ctx, data) {
  const doc = ctx.pageDocument;
  let name = "";
  if (data.name) {
    name = String(data.name);
  }
  if (!name) {
    return failResult("badArgs");
  }
  if (graftOnScreen(doc)) {
    return failResult("grafting");
  }
  function crimeButton() {
    const buttons = findButtonsStarting(doc, `${name} (`);
    const found = buttons.find((button) => /chance of success\)$/.test(flattenSpaces(button.textContent)));
    if (found) {
      return found;
    }
    return null;
  }
  if (!crimeButton() && !(await openLocation(ctx, "The Slums"))) {
    return failResult("noSlums");
  }
  const startButton = await waitUntil(ctx.sleep, crimeButton, 20);
  if (!startButton) {
    return failResult(`noCrime=${name}`);
  }
  ctx.step("crime");
  click(startButton);
  const unfocused = await settleFocus(ctx, data.focus === true);
  if (unfocused === null) {
    return failResult("noWorkPage");
  }
  ctx.readings.work = { type: "CRIME", crime: name, focused: !unfocused };
  const doing = { kind: "crime", target: name, type: name };
  return {
    ok: true,
    why: `crime=${name}`,
    result: { doing },
    stay: data.focus === true,
  };
}

/** read {what: ["factions", "work", "queue"]}: readings only. */
export async function doRead(ctx, data) {
  const doc = ctx.pageDocument;
  let what = [];
  if (Array.isArray(data.what)) {
    what = data.what.map(String);
  }
  const missed = [];
  for (const wanted of what) {
    ctx.checkpoint();
    if (wanted === "factions") {
      ctx.step("factions");
      const factionsShown = await openPage(
        ctx.sleep,
        doc,
        "Factions",
        () => factionsDrawn(doc)
      );
      if (factionsShown) {
        noteFactions(ctx);
      } else {
        missed.push(wanted);
      }
    } else if (wanted === "work") {
      const overview = readOverviewWork(doc);
      if (overview.known) {
        ctx.readings.work = overview.work;
      } else {
        missed.push(wanted);
      }
    } else if (wanted === "queue") {
      ctx.step("queue");
      await openPage(
        ctx.sleep,
        doc,
        "Augmentations",
        () => readAugQueue(doc)
      );
      const queue = readAugQueue(doc);
      if (queue) {
        ctx.readings.queue = queue;
      } else {
        missed.push(wanted);
      }
    } else {
      missed.push(wanted);
    }
  }
  let why = `read=${what.length}`;
  if (missed.length) {
    why = `missed=${missed.join(",")}`;
  }
  return { ok: missed.length < what.length || what.length === 0, why, result: {} };
}

/** stockPage: the forecast marks of the Stock Market page (the bought 4S Market Data), as the page shows them to a player:
 * result {at: the read's time, rows: {SYM: +marks | -marks}}. The brain hands it to the stock lobe (jobs.js). */
export async function doStockPage(ctx) {
  ctx.step("stockPage");
  const forecastShown = await openPage(
    ctx.sleep,
    ctx.pageDocument,
    "Stock Market",
    () => readStockRows(ctx.pageDocument)
  );
  if (!forecastShown) {
    return failResult("noForecast");
  }
  return { ok: true, why: "read", result: { at: ctx.now(), rows: readStockRows(ctx.pageDocument) } };
}
