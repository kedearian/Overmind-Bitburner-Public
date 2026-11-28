// lobe/screen/shop.js: the spending verbs on the screen path: buyAugs, donate, shop (TOR,
// programs), homeUpgrade, backdoor, install, corpRestart, breach.
// The page path for the player without SF4. One DOM library underneath.
// Gotchas: never hold a card across a Buy (the list re-renders); NeuroFlux never turns Owned,
// its proof is the title level going up. homeUpgrade reads the NEXT price off the button
// before each press. install/breach
// schedule the relaunch timer FIRST, answer `done` next, press last: nothing of ours runs
// after the press. An exit before the press cancels the timer.
// Side-effect jobs re-check the page first, so a repeated id after a restart buys nothing twice.

import { click, flattenSpaces, findByText, findButton, findButtonStarting, waitUntil, openPage, confirmModal, setInput, findInput, dismissModal, openModals, parseAmount, attemptOr, OUR_WINDOWS_SELECTOR } from "/lobe/screen/dom-core.js";
import { readAugCard, readAugQueue, readStanding } from "/lobe/screen/dom-read.js";
import { terminalRun, terminalLines, terminalBusy, scheduleTerminalCommand, cancelTerminalCommand } from "/lobe/screen/dom-terminal.js";
import { cityOnPage, findFactionCard, openFactionPage, openLocation, failResult } from "/lobe/screen/player.js";
import { TECH_VENDORS } from "/core/names.js";
import { numberOrIfFalsy, numberOrZero } from "/core/helpers.js";

const NFG = "NeuroFlux Governor";
/** Tech vendors by city (LocationsMetadata.ts); Chongqing and New Tokyo have none. */
const RAM_LABEL = "Upgrade 'home' RAM";
const CORES_LABEL = "Upgrade 'home' cores";
const TOR_LABEL = "Purchase TOR router";
const DESTROY_LABEL = "Destroy w0r1d_d43m0n";

/** The value when it is a finite number, else null. */
function finiteOrNull(value) {
  if (Number.isFinite(value)) {
    return value;
  }
  return null;
}

/** A list of strings from `list`, or [] when it is not an array. */
function stringList(list) {
  if (!Array.isArray(list)) {
    return [];
  }
  return list.map(String);
}

/** The text of the first button starting with `label`, flattened ("" when there is none). */
function buttonText(doc, label) {
  const button = findButtonStarting(doc, label);
  let text = "";
  if (button) {
    text = button.textContent;
  }
  if (!text) {
    text = "";
  }
  return flattenSpaces(text);
}

// ---- augmentations
/** Whether a card row is met: the page's tick, else held >= the row's value, else null. */
function rowMet(row, held) {
  if (!row) {
    return null;
  }
  if (row.ok === true || row.ok === false) {
    return row.ok;
  }
  const bar = Number(row.value);
  if (Number.isFinite(bar) && Number.isFinite(Number(held))) {
    return Number(held) >= bar;
  }
  return null;
}

/** Why a card's Buy is disabled: prereq, money, rep, or page (drawn before a change). Pure. */
export function refusalReason(read, seen = {}) {
  let card = read;
  if (!card) {
    card = {};
  }
  if (Number(card.prereqsMissing) > 0) {
    return "prereq";
  }
  if (rowMet(card.money, seen.cash) === false) {
    return "money";
  }
  if (rowMet(card.rep, seen.rep) === false) {
    return "rep";
  }
  return "page";
}

/** The card titled exactly `name` (NeuroFlux: "NeuroFlux Governor - Level N"), fresh each call. */
function augCard(doc, name) {
  function isTitle(node) {
    const text = flattenSpaces(node.textContent);
    if (node.children.length !== 0) {
      return false;
    }
    return text === name || (name === NFG && text.startsWith(`${NFG} - Level`));
  }
  const nodes = [...doc.querySelectorAll("p, span")].filter((node) => !node.closest(OUR_WINDOWS_SELECTOR));
  const title = nodes.find(isTitle);
  if (!title) {
    return null;
  }
  const card = title.closest('[class*="MuiPaper-root"]');
  if (!card) {
    return null;
  }
  const hasBuyOrOwned = [...card.querySelectorAll("button")].some((button) => ["Buy", "Owned"].includes(flattenSpaces(button.textContent)));
  if (hasBuyOrOwned) {
    return card;
  }
  return null;
}

/** The NeuroFlux card's level, NaN when no card shows. */
function neuroFluxLevel(doc) {
  const card = augCard(doc, NFG);
  if (!card) {
    return NaN;
  }
  const texts = [...card.querySelectorAll("p, span")].map((node) => flattenSpaces(node.textContent));
  const title = texts.find((text) => text.startsWith(`${NFG} - Level`));
  if (!title) {
    return NaN;
  }
  const found = title.match(/Level (\d+)$/);
  if (!found) {
    return NaN;
  }
  return Number(found[1]);
}

function cardButton(card, label) {
  if (!card) {
    return null;
  }
  return findButton(card, label);
}

/** One Buy: true, "owned", or {why, cost, pageRepPrice}. */
async function buyOne(ctx, name) {
  const doc = ctx.pageDocument;
  const card = augCard(doc, name);
  if (!card) {
    return { why: "noCard" };
  }
  if (cardButton(card, "Owned")) {
    return "owned";
  }
  const buyButton = cardButton(card, "Buy");
  const read = readAugCard(card);
  const prices = { cost: finiteOrNull(read.money.value), pageRepPrice: finiteOrNull(read.rep.value) };
  if (!buyButton) {
    return { why: "noCard", ...prices };
  }
  if (buyButton.disabled) {
    const standing = readStanding(doc);
    const why = refusalReason(read, { cash: ctx.cash(), rep: standing.rep });
    return { why, ...prices };
  }
  let levelBefore = NaN;
  if (name === NFG) {
    levelBefore = neuroFluxLevel(doc);
  }
  click(buyButton);
  await confirmModal(ctx.sleep, doc, { labels: ["Purchase"], tries: 6 });
  const done = await waitUntil(ctx.sleep, () => {
    if (name === NFG) {
      return neuroFluxLevel(doc) > levelBefore;
    }
    return Boolean(cardButton(augCard(doc, name), "Owned"));
  }, 30);
  if (done) {
    return true;
  }
  return { why: "neverOwned", ...prices };
}

/** Factions -> the faction's Augments page (arrival: "Sort by Cost"). */
async function openFactionAugs(ctx, faction) {
  const doc = ctx.pageDocument;
  ctx.step(`augs:${faction}`);
  function factionsPageShown() {
    const card = findFactionCard(doc, faction, "Augments");
    if (card) {
      return card;
    }
    return findButton(doc, "Details");
  }
  const pageShown = await openPage(
    ctx.sleep,
    doc,
    "Factions",
    factionsPageShown
  );
  if (!pageShown) {
    return "noFactionsPage";
  }
  const card = await waitUntil(ctx.sleep, () => findFactionCard(doc, faction, "Augments"), 20);
  if (!card) {
    return "notMember";
  }
  click(cardButton(card, "Augments"));
  const augsPage = await waitUntil(ctx.sleep, () => findButton(doc, "Sort by Cost"));
  if (augsPage) {
    return "";
  }
  return "noAugsPage";
}

/** Augmentations sidebar page -> the queue list (null when unread). */
async function queueNow(ctx) {
  ctx.step("queue");
  await openPage(
    ctx.sleep,
    ctx.pageDocument,
    "Augmentations",
    () => readAugQueue(ctx.pageDocument)
  );
  const queue = readAugQueue(ctx.pageDocument);
  if (queue) {
    ctx.readings.queue = queue;
  }
  return queue;
}

export async function doBuyAugs(ctx, data) {
  let faction = "";
  if (data.faction) {
    faction = String(data.faction);
  }
  const names = stringList(data.names);
  if (!faction || !names.length) {
    return failResult("badArgs");
  }
  const bought = [];
  const refused = [];
  let openFaction = "";
  for (const [index, name] of names.entries()) {
    let seller = faction;
    if (Array.isArray(data.factions)) {
      const listed = data.factions[index];
      if (listed) {
        seller = String(listed);
      }
    }
    if (seller !== openFaction) {
      const shut = await openFactionAugs(ctx, seller);
      if (shut && !bought.length) {
        return failResult(shut, {
          bought: [],
          refused: names.map((refusedName) => ({ name: refusedName, why: shut })),
          queue: null,
        });
      }
      if (shut) {
        refused.push({ name, why: shut });
        break;
      }
      openFaction = seller;
    }
    ctx.checkpoint();
    ctx.step(`buy:${name}`);
    let tries = 1;
    if (name === NFG && data.neurofluxUntilRefused === true) {
      tries = numberOrIfFalsy(ctx.configuration.neurofluxMaxBuys, 30);
    }
    for (let i = 0; i < tries; i++) {
      const result = await buyOne(ctx, name);
      const ok = result === true;
      let cost = null;
      let why = "";
      if (!ok && result !== "owned") {
        cost = result.cost;
      }
      if (!ok) {
        if (result === "owned") {
          why = "owned";
        } else {
          why = result.why;
        }
      }
      ctx.log({
        box: "augs",
        verb: "buyAugs",
        faction: seller,
        name,
        cost,
        ok,
        why,
      });
      if (ok) {
        bought.push(name);
      } else if (result !== "owned") {
        refused.push({ name, why: result.why, cost: result.cost });
      }
      if (!ok) {
        break;
      }
    }
    // Dearest first and each buy lifts the next price 1.9x: a refusal ends the run, except
    // an NFG burst (its refusal is the planned stop) and an already owned card.
    const last = refused[refused.length - 1];
    if (last && last.name === name && !(name === NFG && bought.includes(NFG))) {
      break;
    }
  }
  const queue = await queueNow(ctx);
  let why = `bought=${bought.length}/${names.length}`;
  if (refused.length) {
    why += ` refused=${refused[0].name.replace(/\s+/g, "_")}:${refused[0].why}`;
  }
  return { ok: bought.length > 0 || refused.length === 0, why, result: { bought, refused, queue } };
}

/** One step of a rep figure as the page shows it (3 decimals, a suffix each 1000x). */
function repStep(rep) {
  if (rep < 1000) {
    return 0.001;
  }
  return 10 ** (3 * Math.floor(Math.log10(rep) / 3) - 3);
}

/** The faction page's rep as {r}, or null when it does not read. */
function readRep(doc) {
  const rep = readStanding(doc).rep;
  if (Number.isFinite(rep)) {
    return { repRead: rep };
  }
  return null;
}

/** The page's enabled Donate button, or null. */
function enabledDonateButton(doc) {
  const buttons = [...doc.querySelectorAll("button")];
  const button = buttons.find((candidate) => !candidate.closest(OUR_WINDOWS_SELECTOR) && flattenSpaces(candidate.textContent).toLowerCase() === "donate");
  if (button && !button.disabled) {
    return button;
  }
  return null;
}

/** data {faction, amount, rep?}: rep is the gain expected, amount / 1e6 (mults 1) when not given. */
export async function doDonate(ctx, data) {
  const doc = ctx.pageDocument;
  let faction = "";
  if (data.faction) {
    faction = String(data.faction);
  }
  const amount = Math.floor(numberOrZero(data.amount));
  if (!faction || !(amount > 0)) {
    return failResult("badArgs");
  }
  const shut = await openFactionPage(ctx, faction);
  if (shut) {
    return failResult(shut);
  }
  const input = await waitUntil(ctx.sleep, () => findInput(doc, "Donation amount"), 20);
  if (!input) {
    return failResult("favorShort");
  }
  const firstRead = await waitUntil(ctx.sleep, () => readRep(doc), 20);
  if (!firstRead) {
    return failResult("noRepRead");
  }
  const before = firstRead.repRead;
  ctx.step("donate");
  if (!setInput(doc, input, amount)) {
    return failResult("noInput");
  }
  const donateButton = await waitUntil(ctx.sleep, () => enabledDonateButton(doc), 20);
  if (!donateButton) {
    return failResult("refused");
  }
  click(donateButton);
  // onDonate raises a buttonless "You just donated" alert: close it, then read the new rep.
  let gain = amount / 1e6;
  if (Number(data.rep) > 0) {
    gain = Number(data.rep);
  }
  const shows = gain >= repStep(before);
  let moved = true;
  if (shows) {
    moved = await waitUntil(ctx.sleep, () => {
      const now = readRep(doc);
      if (!now) {
        return now;
      }
      return now.repRead !== before;
    }, 20);
  }
  await dismissModal(ctx.sleep, doc);
  if (!moved) {
    return failResult("noRepChange");
  }
  const rep = readStanding(doc).rep;
  ctx.log({
    box: "augs",
    verb: "donate",
    faction,
    cost: amount,
    ok: true,
    why: "",
  });
  return { ok: true, why: `donated=${amount}`, result: { donated: amount, rep: finiteOrNull(rep) } };
}

// ---- the tech vendor: TOR, home RAM, cores
async function openVendor(ctx) {
  const doc = ctx.pageDocument;
  if (findButtonStarting(doc, RAM_LABEL)) {
    return "";
  }
  ctx.step("vendor");
  const pageShown = await openPage(
    ctx.sleep,
    doc,
    "City",
    () => findByText(doc, "Travel Agency")
  );
  if (!pageShown) {
    return "noCity";
  }
  const city = cityOnPage(doc);
  if (city) {
    ctx.readings.city = city;
  }
  let vendorNames;
  if (city) {
    vendorNames = TECH_VENDORS[city];
    if (!vendorNames) {
      vendorNames = [];
    }
  } else {
    vendorNames = Object.values(TECH_VENDORS).flat();
  }
  const vendor = vendorNames.find((vendorName) => findByText(doc, vendorName));
  if (!vendor) {
    let cityName = city;
    if (!cityName) {
      cityName = "unknown";
    }
    return `noVendor city=${cityName}`;
  }
  await openLocation(ctx, vendor);
  const vendorPage = await waitUntil(ctx.sleep, () => findButtonStarting(doc, RAM_LABEL));
  if (vendorPage) {
    return "";
  }
  return "noVendorPage";
}

/** Size units of an upgrade label in GB. */
const UNIT_GB = { GB: 1, TB: 1024, PB: 1048576 };

/** "Upgrade 'home' RAM (8.00GB -> 16.00GB) - $1.010m": {price, now, max}. */
export function parseUpgradeLabel(text) {
  const label = flattenSpaces(text);
  const max = /- Max$/.test(label);
  const sizes = label.match(/\(([\d.,]+)\s*([GTP]?B)?\s*->/);
  let unit = 1;
  if (sizes && sizes[2]) {
    unit = UNIT_GB[sizes[2]];
    if (!unit) {
      unit = 1;
    }
  }
  let price;
  if (max) {
    price = Infinity;
  } else {
    price = parseAmount(label.slice(label.lastIndexOf("-") + 1));
  }
  let now = null;
  if (sizes) {
    now = parseFloat(sizes[1].replace(/,/g, "")) * unit;
  }
  return { price, now, max };
}

export async function doHomeUpgrade(ctx, data) {
  const doc = ctx.pageDocument;
  let label = "";
  if (data.kind === "cores") {
    label = CORES_LABEL;
  } else if (data.kind === "ram") {
    label = RAM_LABEL;
  }
  const steps = Math.max(0, Math.floor(numberOrZero(data.steps)));
  const cap = Number(data.maxCost);
  if (!label || !(cap >= 0)) {
    return failResult("badArgs");
  }
  const shut = await openVendor(ctx);
  if (shut) {
    return failResult(shut);
  }
  const result = {
    bought: 0,
    spent: 0,
    homeGb: null,
    cores: null,
  };
  let stop = "steps";
  for (let i = 0; i < steps; i++) {
    ctx.checkpoint();
    ctx.step(`${data.kind}:${i + 1}`);
    const upgradeButton = findButtonStarting(doc, label);
    let read = null;
    if (upgradeButton) {
      read = parseUpgradeLabel(upgradeButton.textContent);
    }
    if (!read || read.max) {
      stop = "max";
      break;
    }
    if (!(read.price > 0)) {
      stop = "noPrice";
      break;
    }
    if (result.spent + read.price > cap) {
      stop = `maxCost next=${Math.round(read.price)}`;
      break;
    }
    if (upgradeButton.disabled) {
      stop = "cash";
      break;
    }
    const textBefore = flattenSpaces(upgradeButton.textContent);
    click(upgradeButton);
    const changed = await waitUntil(ctx.sleep, () => buttonText(doc, label) !== textBefore, 20);
    if (!changed) {
      stop = "noChange";
      break;
    }
    result.bought += 1;
    result.spent += read.price;
  }
  const ramButton = findButtonStarting(doc, RAM_LABEL);
  const coresButton = findButtonStarting(doc, CORES_LABEL);
  if (ramButton) {
    result.homeGb = parseUpgradeLabel(ramButton.textContent).now;
  }
  if (coresButton) {
    result.cores = parseUpgradeLabel(coresButton.textContent).now;
  }
  ctx.decide(`home-${data.kind}`, `bought=${result.bought}`, `stop=${stop} spent=${Math.round(result.spent)} cap=${Math.round(cap)}`);
  return {
    ok: result.bought > 0 || stop === "steps" || stop === "max",
    why: `bought=${result.bought}/${steps} stop=${stop}`,
    result,
  };
}

/** Terminal text after our last echo of `line` (older replies are not ours). Pure. */
export function textSinceEcho(lines, line) {
  let lastEcho = -1;
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].endsWith(line)) {
      lastEcho = i;
    }
  }
  return lines.slice(lastEcho + 1).join(" | ");
}

// the game's refusals (Terminal/commands/backdoor.ts, connect.ts): a hop that is not adjacent, no admin rights, the level, a cloud or home server
const REFUSED = /Cannot directly connect|Invalid hostname|admin rights|not high enough|install a backdoor on/i;

/** The terminal refused `chain` (idle, a refusal printed after its echo). */
function terminalRefused(doc, chain) {
  if (terminalBusy(doc)) {
    return false;
  }
  return REFUSED.test(textSinceEcho(terminalLines(doc, 30), chain));
}

/** The game's reply to `buy <item>` (DarkWeb.tsx buyDarkwebItem): ok, noTor, cash, unknown or null. Pure. */
export function buyVerdict(said, item) {
  if (said.includes(`You have purchased the ${item}`) || said.includes(`You already have the ${item}`)) {
    return "ok";
  }
  if (/Dark Web/.test(said)) {
    return "noTor";
  }
  if (/Not enough money|more to purchase/.test(said)) {
    return "cash";
  }
  if (/Unrecognized item/.test(said)) {
    return "unknown";
  }
  return null;
}

/** Buy TOR at the tech vendor: "" when bought or already owned, else the refusal. */
async function buyTor(ctx) {
  const doc = ctx.pageDocument;
  const shut = await openVendor(ctx);
  if (shut) {
    return shut;
  }
  const torButton = findButtonStarting(doc, TOR_LABEL);
  if (!torButton) {
    return "noButton";
  }
  if (flattenSpaces(torButton.textContent).includes("Purchased")) {
    return "";
  }
  if (torButton.disabled) {
    return "cash";
  }
  click(torButton);
  const purchased = await waitUntil(ctx.sleep, () => buttonText(doc, TOR_LABEL).includes("Purchased"), 20);
  if (!purchased) {
    return "neverPurchased";
  }
  return "";
}

/** Buy a program by the terminal's `buy <file>`: "ok" or the refusal. */
async function buyProgram(ctx, item) {
  const doc = ctx.pageDocument;
  const command = `buy ${item}`;
  const typed = await terminalRun(ctx.sleep, doc, command);
  if (!typed.ok) {
    return typed.why;
  }
  // the input clears before React draws the reply, so poll for it
  let said = await waitUntil(ctx.sleep, () => {
    const reply = textSinceEcho(terminalLines(doc, 12), command);
    if (buyVerdict(reply, item)) {
      return reply;
    }
    return null;
  }, 40);
  if (!said) {
    said = textSinceEcho(typed.lines, command);
  }
  const verdict = buyVerdict(said, item);
  if (verdict) {
    return verdict;
  }
  return "noAnswer";
}

export async function doShop(ctx, data) {
  const items = stringList(data.items);
  if (!items.length) {
    return failResult("badArgs");
  }
  const bought = [];
  const refused = [];
  for (const item of items) {
    ctx.checkpoint();
    ctx.step(`shop:${item}`);
    if (item === "tor") {
      const torWhy = await buyTor(ctx);
      if (torWhy) {
        refused.push({ item, why: torWhy });
        break;
      }
      bought.push(item);
      continue;
    }
    // Programs: terminal `buy <file>` by name, never `buy -a` (it buys what we did not ask).
    const why = await buyProgram(ctx, item);
    if (why === "ok") {
      bought.push(item);
      continue;
    }
    refused.push({ item, why });
    break;
  }
  let why = `bought=${bought.length}/${items.length}`;
  if (refused.length) {
    why += ` stop=${refused[0].item}:${refused[0].why}`;
  }
  return { ok: refused.length === 0, why, result: { bought, refused } };
}

// ---- terminal errands
/** "home; connect a; connect b; backdoor" for a path of hops. */
function backdoorChain(path) {
  const hops = path.map((hop) => `connect ${hop}`);
  return ["home", ...hops, "backdoor"].join("; ");
}

/** home; connect a; connect b; backdoor — then poll the terminal for the game's verdict. */
export async function doBackdoor(ctx, data) {
  const doc = ctx.pageDocument;
  let host = "";
  if (data.host) {
    host = String(data.host);
  }
  const path = stringList(data.path);
  if (!host || !path.length || path[path.length - 1] !== host) {
    return failResult("badArgs");
  }
  const startedAt = Date.now();
  const won = `Backdoor on '${host}' successful!`;
  if (terminalLines(doc, 30).some((line) => line.includes(won))) {
    return { ok: true, why: "already", result: { backdoored: true, ms: 0 } };
  }
  ctx.step("type");
  const chain = backdoorChain(path);
  const typed = await terminalRun(
    ctx.sleep,
    doc,
    chain,
    { waitIdle: false }
  );
  if (!typed.ok) {
    return failResult(`terminal=${typed.why}`);
  }
  ctx.step("flight");
  const every = numberOrIfFalsy(ctx.configuration.backdoorEveryMs, 500);
  // the watch: the lobe's backdoorMs, or the job's maxMs less 10 s for the chain when longer (a late server's flight is past 200 s)
  const watchMs = Math.max(numberOrIfFalsy(ctx.configuration.backdoorMs, 120000), numberOrZero(data.maxMs) - 10e3);
  const looks = Math.ceil(watchMs / every);
  let verdict = "";
  for (let i = 0; i < looks && !verdict; i++) {
    ctx.checkpoint(); // abort: the flight goes on in the terminal, we stop watching
    if (terminalLines(doc, 30).some((line) => line.includes(won))) {
      verdict = "ok";
    } else if (i > 4 && terminalRefused(doc, chain)) {
      verdict = "refused";
    } else {
      await ctx.sleep(every);
    }
  }
  await terminalRun(ctx.sleep, doc, "home");
  if (verdict !== "ok") {
    let why = "timeout step=flight";
    if (verdict) {
      why = "refused";
    }
    return failResult(why, { backdoored: false, ms: Date.now() - startedAt });
  }
  return { ok: true, why: `backdoored=${host}`, result: { backdoored: true, ms: Date.now() - startedAt } };
}

/** The Confirm button of an open modal, or undefined. */
function modalConfirmButton(doc) {
  const buttons = openModals(doc).flatMap((modal) => [...modal.querySelectorAll("button")]);
  return buttons.find((button) => flattenSpaces(button.textContent).startsWith("Confirm"));
}

/** Options -> Soft Reset -> Confirm (installs the queue too: installAugmentations(true)). */
export async function doInstall(ctx, data) {
  const doc = ctx.pageDocument;
  let relaunch = "run os-brain.js";
  if (data.relaunch) {
    relaunch = String(data.relaunch);
  }
  ctx.step("relaunch");
  const plan = scheduleTerminalCommand(doc, relaunch, {
    delayMs: numberOrIfFalsy(ctx.configuration.relaunchDelayMs, 3000),
    deadlineMs: numberOrIfFalsy(ctx.configuration.relaunchDeadlineMs, 180000),
    everyMs: 1000,
    clearScreen: true,
  });
  if (!plan) {
    return failResult("timerBusy");
  }
  let pressed = false;
  // every exit but the press disarms the relaunch (a stray `run os-brain.js` starts a second brain)
  try {
    ctx.step("options");
    const pageShown = await openPage(
      ctx.sleep,
      doc,
      "Options",
      () => findButtonStarting(doc, "Soft Reset")
    );
    if (!pageShown) {
      return failResult("noSoftReset");
    }
    click(findButtonStarting(doc, "Soft Reset"));
    ctx.step("confirm");
    const yes = await waitUntil(ctx.sleep, () => attemptOr(() => modalConfirmButton(doc), null), 20);
    if (!yes) {
      return failResult("noConfirm", { relaunch });
    }
    ctx.answer({ ok: true, why: "pressing", result: { relaunch } }); // SoftResetButton.tsx ConfirmationModal: the next click kills us
    await ctx.sleep(200);
    click(yes);
    pressed = true;
    return { ok: true, why: "pressed", result: { relaunch } };
  } finally {
    if (!pressed) {
      cancelTerminalCommand(doc, plan);
    }
  }
}

/** The Self-Fund button when it can be pressed, else null. */
function enabledSelfFund(doc) {
  const button = findButtonStarting(doc, "Self-Fund");
  if (button && !button.disabled) {
    return button;
  }
  return null;
}

/**
 * Sell CEO position, then self-fund a fresh corp under the same name (Overview.tsx RestartButton -> CreateCorporationModal
 * restart: $50b on a self-funded corp, helpers.ts costOfCreatingCorporation). The API's createCorporation passes
 * restart=false, so the page is the only way (a corp-UI exception for this verb only). The corp lobe
 * forgets the old company on its next read (lobe/corp.js forgetOldCorp: same name, no divisions).
 */
export async function doCorpRestart(ctx, data) {
  const doc = ctx.pageDocument;
  let name = "";
  if (data && data.name) {
    name = String(data.name);
  }
  if (!name) {
    return failResult("noName");
  }
  ctx.step("corporation");
  const pageShown = await openPage(
    ctx.sleep,
    doc,
    "Corporation",
    () => findButton(doc, "Sell CEO position")
  );
  if (!pageShown) {
    return failResult("noCorpPage");
  }
  click(findButton(doc, "Sell CEO position"));
  ctx.step("name");
  const input = await waitUntil(ctx.sleep, () => findInput(doc, "Corporation Name"), 40);
  if (!input) {
    return failResult("noNameField");
  }
  setInput(doc, input, name);
  // ButtonWithTooltip disables Self-Fund on no name or short cash: never press a disabled one
  const fund = await waitUntil(ctx.sleep, () => enabledSelfFund(doc), 20);
  if (!fund) {
    await dismissModal(ctx.sleep, doc);
    return failResult("selfFundDisabled");
  }
  ctx.step("selfFund");
  click(fund);
  const closed = await waitUntil(ctx.sleep, () => !findInput(doc, "Corporation Name"), 40);
  if (closed) {
    return { ok: true, why: "refounded", result: { name } };
  }
  return failResult("modalStayed");
}

/** Same length, 4/5 of the characters in place: CorruptibleText scrambles the label. */
export function looksLike(text, label) {
  if (text.length !== label.length) {
    return false;
  }
  let same = 0;
  for (let i = 0; i < label.length; i++) {
    if (text[i] === label[i]) {
      same++;
    }
  }
  return same >= label.length * 0.8;
}

/** The BlackOps page's Destroy w0r1d_d43m0n button (its label scrambles), or undefined. */
function findDestroyButton(doc) {
  const buttons = [...doc.querySelectorAll("button")];
  return buttons.find((button) => !button.closest(OUR_WINDOWS_SELECTOR) && looksLike(flattenSpaces(button.textContent), DESTROY_LABEL));
}

/**
 * breach {node, relaunch, via: "blackops"|"backdoor", path}: the portal walk goes on
 * a page timer first (the door kills us), then `done`, then the door. Path and route are
 * the brain's (we cannot scan).
 */
export async function doBreach(ctx, data) {
  const doc = ctx.pageDocument;
  const node = Math.floor(numberOrZero(data.node));
  let relaunch = "run os-brain.js";
  if (data.relaunch) {
    relaunch = String(data.relaunch);
  }
  const path = stringList(data.path);
  if (!(node >= 1 && node <= 15) || (data.via !== "blackops" && !path.length)) {
    return failResult("badArgs");
  }
  let destroy = null;
  if (data.via === "blackops") {
    ctx.step("blackops");
    const pageShown = await openPage(
      ctx.sleep,
      doc,
      "Bladeburner",
      () => findByText(doc, "BlackOps")
    );
    if (!pageShown) {
      return failResult("noBladeburner");
    }
    click(findByText(doc, "BlackOps"));
    destroy = await waitUntil(ctx.sleep, () => findDestroyButton(doc), 40);
    if (!destroy) {
      return failResult("noDestroyButton");
    }
  }
  ctx.step("walk");
  const waitMs = numberOrIfFalsy(ctx.configuration.breachWaitMs, 600000);
  const plan = scheduleTerminalCommand(doc, relaunch, {
    portal: node,
    deadlineMs: waitMs + numberOrIfFalsy(ctx.configuration.relaunchDeadlineMs, 180000),
    everyMs: 1000,
    clearScreen: true,
  });
  if (!plan) {
    return failResult("timerBusy");
  }
  ctx.answer({ ok: true, why: `door=${data.via} node=${node}`, result: { node, relaunch } });
  await ctx.sleep(200);
  if (destroy) {
    let destroyNow = findDestroyButton(doc);
    if (!destroyNow) {
      destroyNow = destroy;
    }
    click(destroyNow);
    return {
      ok: true,
      why: "pressed",
      result: { node },
      stay: true,
    };
  }
  // the daemon's backdoor is near instant (hackDifficulty 0, servers.ts) and opens the BitVerse, which kills us; a refusal prints
  // at once. Every other exit leaves no armed walk of ours: a refused walk is dead, and a renewed one belongs to an earlier try.
  const chain = backdoorChain(path);
  let why = "stopped";
  try {
    const typed = await terminalRun(
      ctx.sleep,
      doc,
      chain,
      { waitIdle: false }
    );
    if (typed.ok) {
      why = "";
    } else {
      why = `terminal=${typed.why}`;
    }
    for (let i = 0; i < 20 && !why; i++) {
      await ctx.sleep(numberOrIfFalsy(ctx.configuration.backdoorEveryMs, 500));
      if (terminalRefused(doc, chain)) {
        why = "refused";
      }
    }
  } finally {
    if (why === "refused" || (why !== "" && !plan.renewed)) {
      cancelTerminalCommand(doc, plan);
    }
  }
  let shownWhy = why;
  if (!shownWhy) {
    shownWhy = "typed";
  }
  return {
    ok: !why,
    why: shownWhy,
    result: { node },
    stay: true,
  };
}
