// lobe/screen/dom-read.js: what the page says, read without clicking. 0 GB.
// The screen path's only rep, favor and work readings without SF4 (ns.getPlayer has no rep):
// Factions page cards ("20.123k rep", "0.305 favor"), the faction page standing rows, aug
// cards (Requirement rows with CheckBox icons), the overview's work panel, the Work page
// heading, graft signs. Also the Options Suppress switches (fewer modals beats any closer).
// Gotchas: the overview is react-draggable like a tail window: scope to the panel round
// #overview-hack-hook. Match aug titles exactly (16 names hold another). `.match`, never
// `/re/.exec` (bills ns.exec).

import { click, flattenSpaces, attemptOr, findByText, waitUntil, openPage, goToTerminal, parseAmount, setInput, OUR_WINDOWS_SELECTOR } from "/lobe/screen/dom-core.js";

/** Crimes.ts workName (the words after "You are attempting ") to the CrimeType name. */
export const CRIME_BY_WORK_NAME = {
  "to shoplift": "Shoplift",
  "to rob a store": "Rob Store",
  "to mug": "Mug",
  "larceny": "Larceny",
  "to deal drugs": "Deal Drugs",
  "to forge bonds": "Bond Forgery",
  "to traffic arms": "Traffick Arms",
  "homicide": "Homicide",
  "grand theft auto": "Grand Theft Auto",
  "to kidnap": "Kidnap",
  "to assassinate": "Assassination",
  "a heist": "Heist",
};

/** The crime a "You are attempting ..." line names, as its CrimeType name, or null for any other line. */
export function crimeFromLine(text) {
  const found = text.match(/^You are attempting (.+)$/);
  if (!found) {
    return null;
  }
  const crimeName = CRIME_BY_WORK_NAME[found[1]];
  if (crimeName === undefined) {
    return found[1];
  }
  return crimeName;
}

/** A graft shows on screen (overview "Grafting an Augmentation" or Work page "Stop grafting"); the terminal, tails and Eye never count. */
export function graftOnScreen(doc) {
  const panel = attemptOr(() => {
    const hook = doc.querySelector("#overview-hack-hook");
    if (hook === null || hook === undefined) {
      return undefined;
    }
    return hook.closest("[class*='react-draggable']");
  }, null);
  const texts = attemptOr(() => {
    const nodes = [...doc.querySelectorAll("p, span, div, button")];
    const gameNodes = nodes.filter((node) => !node.closest(OUR_WINDOWS_SELECTOR) || (panel && panel.contains(node)));
    return gameNodes.map((node) => flattenSpaces(node.textContent));
  }, []);
  return texts.some((text) => text === "Grafting an Augmentation" || text === "Stop grafting");
}

/** Rep and favor rows of a faction page ("Reputation: 18.750k"); NaN when not drawn. */
export function readStanding(doc) {
  const nodes = [...doc.querySelectorAll("p, div, span")].filter((node) => !node.closest(OUR_WINDOWS_SELECTOR));
  const texts = nodes.map((node) => flattenSpaces(node.textContent));
  function readRow(label) {
    const row = texts.find((text) => new RegExp(`^${label}:\\s*[\\d.]`).test(text));
    if (!row) {
      return NaN;
    }
    const amountText = row.replace(new RegExp(`^${label}:\\s*`), "").split(" ")[0];
    return parseAmount(amountText);
  }
  return { rep: readRow("Reputation"), favor: readRow("Favor") };
}

const OURS_BUT_OVERVIEW = "#terminal, [class*='-logs'], #os-eye-dock";

/** Focused work's Work page heading (h6), as {type, ...} or null. */
export function readFocusedHeading(doc) {
  const headings = attemptOr(() => {
    const nodes = [...doc.querySelectorAll("h6")].filter((node) => !node.closest(OUR_WINDOWS_SELECTOR));
    return nodes.map((node) => flattenSpaces(node.textContent));
  }, []);
  for (const heading of headings) {
    const factionWork = heading.match(/^You are currently (?:carrying out hacking contracts|carrying out field missions|performing security detail) for (.+)$/);
    if (factionWork) {
      return { type: "FACTION", faction: factionWork[1] };
    }
    const companyWork = heading.match(/^You are currently working as an? .+ at (.+)$/);
    if (companyWork) {
      return { type: "COMPANY", company: companyWork[1] };
    }
    const grafting = heading.match(/^You are currently working on grafting (.+)$/);
    if (grafting) {
      return { type: "GRAFTING", augmentation: grafting[1] };
    }
    if (/^You are currently working on coding /.test(heading)) {
      return { type: "CREATE_PROGRAM" };
    }
    if (/^You are currently (taking|studying|training) /.test(heading)) {
      return { type: "CLASS" };
    }
    const crime = crimeFromLine(heading);
    if (crime) {
      return { type: "CRIME", crime: crime };
    }
  }
  return null;
}

/**
 * Work in progress: {known, work}. known false = overview not drawn (say nothing, never
 * "no work"). Focused work lives on the Work page heading (focused: true).
 */
export function readOverviewWork(doc) {
  const unknown = { known: false, work: null };
  if (!doc) {
    return unknown;
  }
  const hook = attemptOr(() => doc.querySelector("#overview-hack-hook"), null);
  if (!hook) {
    return unknown;
  }
  const focused = readFocusedHeading(doc);
  if (focused) {
    return { known: true, work: { ...focused, focused: true } };
  }
  const panel = attemptOr(() => hook.closest("[class*='react-draggable']"), null);
  const texts = attemptOr(() => {
    let root = doc;
    let skipSelector = OUR_WINDOWS_SELECTOR;
    if (panel) {
      root = panel;
      skipSelector = OURS_BUT_OVERVIEW;
    }
    const nodes = [...root.querySelectorAll("p, span, div")].filter((node) => !node.closest(skipSelector));
    return nodes.map((node) => flattenSpaces(node.textContent));
  }, []);
  function firstMatch(pattern) {
    for (const text of texts) {
      const found = text.match(pattern);
      if (found) {
        return found;
      }
    }
    return null;
  }
  const faction = firstMatch(/^Working for (.+)$/);
  if (faction) {
    return { known: true, work: { type: "FACTION", faction: faction[1] } };
  }
  const company = firstMatch(/^Working at (.+)$/);
  if (company) {
    return { known: true, work: { type: "COMPANY", company: company[1] } };
  }
  for (const text of texts) {
    const crime = crimeFromLine(text);
    if (crime) {
      return { known: true, work: { type: "CRIME", crime: crime } };
    }
  }
  // CharacterOverview.tsx: header "Grafting an Augmentation", detail "Grafting <aug>"
  if (firstMatch(/^Grafting an Augmentation$/)) {
    let detail = null;
    for (const text of texts) {
      const found = text.match(/^Grafting (?!an Augmentation$)(.+)$/);
      if (found) {
        detail = found;
        break;
      }
    }
    const work = { type: "GRAFTING" };
    if (detail) {
      work.augmentation = detail[1];
    }
    return { known: true, work };
  }
  if (firstMatch(/^Creating a program$/)) {
    return { known: true, work: { type: "CREATE_PROGRAM" } };
  }
  if (firstMatch(/^You are (taking|studying|training|working out|attending) .+$/i)) {
    return { known: true, work: { type: "CLASS" } };
  }
  return { known: true, work: null };
}

/** One faction card as {name, rep, favor, joined, invited}, or null when it is not a faction card. */
function readFactionCard(card) {
  const labels = [...card.querySelectorAll("button")].map((button) => flattenSpaces(button.textContent));
  const joined = labels.includes("Details");
  const invited = labels.includes("Join!");
  if (!joined && !invited) {
    return null;
  }
  const title = card.querySelector("h6 span");
  let name = "";
  if (title) {
    name = flattenSpaces(title.textContent);
  }
  if (!name) {
    return null;
  }
  const rows = [...card.querySelectorAll("p, span, div")].map((node) => flattenSpaces(node.textContent));
  function readNumber(unit) {
    const row = rows.find((text) => new RegExp(`^[\\d.,]+[kmbtqQsSon]? ${unit}$`).test(text));
    if (!row) {
      return NaN;
    }
    return parseAmount(row.slice(0, -(unit.length + 1)));
  }
  const rep = readNumber("rep");
  const favor = readNumber("favor");
  let shownRep = null;
  if (Number.isFinite(rep)) {
    shownRep = rep;
  }
  let shownFavor = null;
  if (Number.isFinite(favor)) {
    shownFavor = favor;
  }
  return {
    name,
    rep: shownRep,
    favor: shownFavor,
    joined,
    invited: !joined && invited,
  };
}

/**
 * Factions page: [{name, rep, favor, joined, invited}]. Member cards carry Details/Augments
 * and the two rows; an invitation card carries "Join!" and no rows (rep/favor null).
 */
export function readFactionCards(doc) {
  const cards = [];
  const papers = attemptOr(() => [...doc.querySelectorAll('[class*="MuiPaper-root"]')].filter((paper) => !paper.closest(OUR_WINDOWS_SELECTOR)), []);
  for (const card of papers) {
    const row = attemptOr(() => readFactionCard(card), null);
    if (row) {
      cards.push(row);
    }
  }
  return cards;
}

/** A Requirement icon: true CheckBox, false CheckBoxOutlineBlank, null unknown. */
export function isBoxTicked(icon) {
  if (!icon) {
    return null;
  }
  let testId = attemptOr(() => icon.getAttribute("data-testid"), "");
  if (!testId) {
    testId = "";
  }
  testId = String(testId);
  if (testId === "CheckBoxIcon") {
    return true;
  }
  if (testId === "CheckBoxOutlineBlankIcon") {
    return false;
  }
  let pathData = attemptOr(() => icon.querySelector("path").getAttribute("d"), "");
  if (!pathData) {
    pathData = "";
  }
  pathData = String(pathData);
  if (pathData.startsWith("M19 5v14")) {
    return false;
  }
  if (pathData.includes("14.17")) {
    return true;
  }
  return null;
}

/** An aug card's rows: {money: {ok, value}, rep: {ok, value}, prereqsMissing}. */
export function readAugCard(card) {
  const result = { money: { ok: null, value: NaN }, rep: { ok: null, value: NaN }, prereqsMissing: 0 };
  if (!card) {
    return result;
  }
  const nodes = attemptOr(() => [...card.querySelectorAll("p, span, div")], []);
  for (const node of nodes) {
    const text = flattenSpaces(node.textContent);
    const missing = text.match(/^Missing (\d+) pre-requisite/);
    if (missing) {
      result.prereqsMissing = Math.max(result.prereqsMissing, Number(missing[1]));
    }
    const repRow = text.match(/^([\d.,]+[kmbtqQsSon]?) rep$/);
    let moneyRow = null;
    if (!repRow) {
      moneyRow = text.match(/^\$(-?[\d.,]+(?:e[+-]?\d+)?[kmbtqQsSon]?)$/);
    }
    if (!repRow && !moneyRow) {
      continue;
    }
    let row;
    let rowMatch;
    if (repRow) {
      row = result.rep;
      rowMatch = repRow;
    } else {
      row = result.money;
      rowMatch = moneyRow;
    }
    const value = parseAmount(rowMatch[1]);
    if (Number.isFinite(value)) {
      row.value = value;
    }
    const ticked = isBoxTicked(attemptOr(() => node.querySelector("svg"), null));
    if (ticked !== null) {
      row.ok = ticked;
    }
  }
  return result;
}

/** The level in a "NeuroFlux Governor - Level N" title, or null. Uses match, not RegExp exec: the RAM walk bills ns.exec. */
function neuroFluxLevel(text) {
  const found = text.match(/^NeuroFlux Governor - Level (\d+)$/);
  if (!found) {
    return null;
  }
  return Number(found[1]);
}

/** A queue row's aug name: "The Thr3ad of Ariadne" shows only its last level, as a roman numeral after the name. */
function queueRowName(text) {
  const found = text.match(/^(The Thr3ad of Ariadne) [IVXLCDM]+$/);
  if (!found) {
    return text;
  }
  return found[1];
}

/**
 * The queue as the Augmentations page lists it (PurchasedAugmentations.tsx: ListItemText
 * primaries; NeuroFlux and The Thread show only their last level): names, [] for "No Augmentations have
 * been purchased yet", null when the page is not drawn.
 */
export function readAugQueue(doc) {
  const pageText = attemptOr(() => flattenSpaces(doc.body.textContent), "");
  if (!pageText.includes("Purchased Augmentations")) {
    return null;
  }
  if (pageText.includes("No Augmentations have been purchased yet")) {
    return [];
  }
  // the page draws only the last queued NeuroFlux with its absolute level; the installed level
  // is the h5 card above it. One name per queued level, or every price after it reads 1.9^n low.
  return attemptOr(() => {
    const itemNodes = [...doc.querySelectorAll(".MuiListItemText-primary")].filter((node) => !node.closest(OUR_WINDOWS_SELECTOR));
    const items = itemNodes.map((node) => flattenSpaces(node.textContent)).filter(Boolean);
    const cardLevels = [...doc.querySelectorAll(".MuiTypography-h5")].map((node) => neuroFluxLevel(flattenSpaces(node.textContent)));
    let installedLevel = cardLevels.find((level) => level !== null);
    if (!installedLevel) {
      installedLevel = 0;
    }
    return items.flatMap((item) => {
      const level = neuroFluxLevel(item);
      if (level === null) {
        return [queueRowName(item)];
      }
      const queuedLevels = Math.max(1, level - installedLevel);
      return Array(queuedLevels).fill("NeuroFlux Governor");
    });
  }, null);
}

/**
 * The Stock Market page's forecast marks, shown with 4S Market Data: each ticker header reads "<name> <SYM> - <price> -
 * Volatility: <x>% - Price Forecast: " and a run of + or - (GAME StockMarket/ui/StockTickerHeaderText.tsx:37-45: the
 * sign is the stock's side, the count floor(otlkMag / 10) + 1). -> {SYM: +count | -count}; null when no header shows one.
 */
export function readStockRows(doc) {
  const rows = {};
  const headers = attemptOr(() => [...doc.querySelectorAll(".MuiListItemText-primary")].filter((node) => !node.closest(OUR_WINDOWS_SELECTOR)), []);
  for (const header of headers) {
    const found = header.textContent.match(/(\S+) -.* - Price Forecast: (\++|-+)$/); // not RegExp exec: the RAM walk bills ns.exec
    if (!found) {
      continue;
    }
    const symbol = found[1];
    const marks = found[2];
    if (marks[0] === "+") {
      rows[symbol] = marks.length;
    } else {
      rows[symbol] = -marks.length;
    }
  }
  if (Object.keys(rows).length) {
    return rows;
  }
  return null;
}

/** Options > System autosave slider: 0-600 s step 30; it is set to the top. */
export const AUTOSAVE_LABEL = "Autosave interval (s)";
export const AUTOSAVE_SECONDS = 600;

/** Options switches that take a modal off the screen (GameplayPage.tsx, SystemPage.tsx). */
export const SUPPRESS_SWITCHES = [
  { tab: "Gameplay", label: "Suppress travel confirmations", key: "travel" },
  { tab: "Gameplay", label: "Suppress augmentations confirmation", key: "augs" },
  { tab: "Gameplay", label: "Suppress faction invites", key: "invites" },
  { tab: "Gameplay", label: "Suppress story messages", key: "story" },
  { tab: "Gameplay", label: "Suppress TIX messages", key: "tix" },
  { tab: "Gameplay", label: "Suppress error modals", key: "errors" },
  {
    tab: "Gameplay",
    label: "Suppress bladeburner popup",
    key: "blade",
    optional: true,
  },
  { tab: "System", label: "Suppress Auto-Save Game Toast", key: "autosave" },
];

/** The checkbox inside an OptionSwitch's FormControlLabel, by its label text. */
export function findSwitchInput(doc, label) {
  const wanted = flattenSpaces(label).toLowerCase();
  const labels = [...doc.querySelectorAll("label")];
  const box = labels.find((labelNode) => !labelNode.closest(OUR_WINDOWS_SELECTOR) && flattenSpaces(labelNode.textContent).toLowerCase() === wanted);
  if (!box) {
    return null;
  }
  return box.querySelector('input[type="checkbox"]');
}

/** The autosave slider's label on the Options System tab, or null. */
function findAutosaveLabel(doc) {
  const nodes = [...doc.querySelectorAll("p, span")];
  const label = nodes.find((node) => !node.closest(OUR_WINDOWS_SELECTOR) && flattenSpaces(node.textContent) === AUTOSAVE_LABEL);
  if (label) {
    return label;
  }
  return null;
}

/**
 * Turn on every Suppress switch (plain checkbox clicks, no isTrusted check; they persist in
 * the save). {ok, switched: [keys turned on], missing: [labels], why}. Ends on the Terminal.
 */
export async function setSuppressions(sleep, doc) {
  const result = {
    ok: false,
    switched: [],
    missing: [],
    why: "",
  };
  try {
    const optionsOpen = await openPage(
      sleep,
      doc,
      "Options",
      () => findByText(doc, "Gameplay")
    );
    if (!optionsOpen) {
      result.why = "noOptions";
      return result;
    }
    const tabs = [...new Set(SUPPRESS_SWITCHES.map((entry) => entry.tab))];
    for (const tab of tabs) {
      click(findByText(doc, tab));
      const proof = SUPPRESS_SWITCHES.find((entry) => entry.tab === tab && !entry.optional);
      const tabShown = await waitUntil(sleep, () => findSwitchInput(doc, proof.label));
      if (!tabShown) {
        result.why = `noTab=${tab}`;
        return result;
      }
      const tabSwitches = SUPPRESS_SWITCHES.filter((entry) => entry.tab === tab);
      for (const entry of tabSwitches) {
        const input = findSwitchInput(doc, entry.label);
        if (!input) {
          if (!entry.optional) {
            result.missing.push(entry.label);
          }
          continue;
        }
        if (input.checked === true) {
          continue;
        }
        input.click();
        const turnedOn = await waitUntil(sleep, () => {
          const switchNow = findSwitchInput(doc, entry.label);
          if (switchNow === null || switchNow === undefined) {
            return false;
          }
          return switchNow.checked === true;
        }, 10);
        if (turnedOn) {
          result.switched.push(entry.key);
        } else {
          result.missing.push(entry.label);
        }
      }
    }
    // autosave at the slider's top, 600 s: the whole save serializes on the main thread each time
    // (SystemPage.tsx OptionsSlider: MUI commits on its hidden range input's change)
    click(findByText(doc, "System"));
    const sliderLabel = await waitUntil(sleep, () => findAutosaveLabel(doc), 10);
    let range = null;
    if (sliderLabel) {
      const sliderBox = sliderLabel.closest(".MuiBox-root");
      if (sliderBox) {
        range = sliderBox.querySelector('input[type="range"]');
      }
    }
    if (!range) {
      result.missing.push(AUTOSAVE_LABEL);
    } else if (Number(range.value) !== AUTOSAVE_SECONDS) {
      setInput(doc, range, AUTOSAVE_SECONDS);
      const moved = await waitUntil(sleep, () => Number(range.value) === AUTOSAVE_SECONDS, 10);
      if (moved) {
        result.switched.push("autosave600");
      } else {
        result.missing.push(AUTOSAVE_LABEL);
      }
    }
    result.ok = result.missing.length === 0;
    if (!result.ok) {
      result.why = `refused=${result.missing.length}`;
    }
    return result;
  } finally {
    goToTerminal(doc);
  }
}
