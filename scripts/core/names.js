// core/names.js: the name tables, spelled as the game shows them (v3.0.1 enums).
// Scripts only ever see display names, so every name a script compares comes from here.
// Gotchas: AUGS holds only the special augs the code names (data/os-augs.txt has all).
// Enum KEYS never reach a script; compare display VALUES. Imports nothing, 0 GB.

/** Augs the code names directly (Augmentation/Enums.ts). CONGRUITY_IMPLANT lives here once. */
export const CONGRUITY_IMPLANT = "violet Congruity Implant"; // Enums.ts:93, entropy cure, gangs never sell it
export const AUGS = {
  NEUROFLUX: "NeuroFlux Governor", // Enums.ts:2
  RED_PILL: "The Red Pill", // Enums.ts:69
  CONGRUITY: CONGRUITY_IMPLANT,
  CASHROOT: "CashRoot Starter Kit", // Enums.ts:84
  NEURORECEPTOR: "Neuroreceptor Management Implant", // Enums.ts:43, focus-free work
  NEUROLINK: "BitRunners Neurolink", // Enums.ts:79
  SHADOW_SIMULACRUM: "The Shadow's Simulacrum", // Enums.ts:53
  BLADE_SIMULACRUM: "The Blade's Simulacrum", // Enums.ts:123, blade beside our work
  CIRCADIAN: "Unstable Circadian Modulator", // Enums.ts:81
  STANEK_GENESIS: "Stanek's Gift - Genesis", // Enums.ts:126
  STANEK_AWAKENING: "Stanek's Gift - Awakening", // Enums.ts:127
  STANEK_SERENITY: "Stanek's Gift - Serenity", // Enums.ts:128
  WKS_HARMONIZER: "SoA - phyzical WKS harmonizer", // Enums.ts:147
};

/** Shadows of Anarchy infiltration augs (Enums.ts:139-147). */
export const SHADOWS_OF_ANARCHY_AUGS = [
  "SoA - Might of Ares",
  "SoA - Wisdom of Athena",
  "SoA - Trickery of Hermes",
  "SoA - Beauty of Aphrodite",
  "SoA - Chaos of Dionysus",
  "SoA - Flood of Poseidon",
  "SoA - Hunt of Artemis",
  "SoA - Knowledge of Apollo",
  AUGS.WKS_HARMONIZER,
];

/** Backdoor host -> the faction it invites (SpecialServers.ts:4-8, FactionInfo.tsx inviteReqs). Not fulcrumassets: Fulcrum
 * Secret Technologies also needs a Fulcrum job and 400k company rep, which nothing works for, and its backdoor (hackDifficulty
 * 99, servers.ts) runs past the 120 s job deadline. */
export const BACKDOOR_FACTIONS = {
  "CSEC": "CyberSec",
  "avmnite-02h": "NiteSec",
  "I.I.I.I": "The Black Hand",
  "run4theh111z": "BitRunners",
};
export const WORLD_DAEMON = "w0r1d_d43m0n"; // SpecialServers.ts:11
export const GO_DAEMON = "????????????"; // Go/Enums.ts:9: the daemon's IPvGO name; its bonus is the hacking level (Go/effects/effect.ts:95-96)

/** Cities (Locations/Enums.ts:70-77), in enum order. */
export const CITIES = ["Aevum", "Chongqing", "Sector-12", "New Tokyo", "Ishima", "Volhaven"];
export const TRAVEL_PRICE = 200e3; // Constants.ts:28 TravelCost
/** The tech vendors a city has (the home RAM and cores page); Chongqing and New Tokyo have none. */
export const TECH_VENDORS = {
  Aevum: ["NetLink Technologies", "ECorp", "Fulcrum Technologies"],
  Ishima: ["Omega Software", "Storm Technologies"],
  "Sector-12": ["Alpha Enterprises"],
  Volhaven: ["CompuTek", "OmniTek Incorporated"],
  Chongqing: [],
  "New Tokyo": [],
};
/** The SF -1 exploits the Eye's SF -1 button collects (Exploits/Exploit.ts), in run order: the three ns calls, then the page.
 *  RealityAlteration and TrueRecursion need an outside debugger, so they stay out. */
export const EXPLOIT_CALLS = { UndocumentedFunctionCall: "exploit", Bypass: "bypass", INeedARainbow: "rainbow" };
// no EditSaveFile: it needs a save reload
export const EXPLOIT_NAMES = [
  ...Object.keys(EXPLOIT_CALLS),
  "Unclickable",
  "TimeCompression",
  "N00dles",
  "YoureNotMeantToAccessThis",
  "PrototypeTampering",
];

/**
 * Programs (Programs/Enums.ts:1-17): `opens` = ports it opens (NUKE roots, opens none),
 * `price` = dark web price (DarkWeb/DarkWebItems.ts:6-20), 0 = not sold there.
 */
export const PROGRAMS = {
  "NUKE.exe": { opens: 0, price: 0 },
  "BruteSSH.exe": { opens: 1, price: 500e3 },
  "FTPCrack.exe": { opens: 1, price: 1.5e6 },
  "relaySMTP.exe": { opens: 1, price: 5e6 },
  "HTTPWorm.exe": { opens: 1, price: 30e6 },
  "SQLInject.exe": { opens: 1, price: 250e6 },
  "DeepscanV1.exe": { opens: 0, price: 500e3 },
  "DeepscanV2.exe": { opens: 0, price: 25e6 },
  "ServerProfiler.exe": { opens: 0, price: 500e3 },
  "AutoLink.exe": { opens: 0, price: 1e6 },
  "Formulas.exe": { opens: 0, price: 5e9 },
  "b1t_flum3.exe": { opens: 0, price: 0 },
  "fl1ght.exe": { opens: 0, price: 0 },
  "DarkscapeNavigator.exe": { opens: 0, price: 50e6 }, // DarkNet/Constants.ts:8
  "STORM_SEED.exe": { opens: 0, price: 0 },
};
/** The five port crackers, cheapest first. */
export const PORT_OPENERS = ["BruteSSH.exe", "FTPCrack.exe", "relaySMTP.exe", "HTTPWorm.exe", "SQLInject.exe"];

/** Gyms by display name (LocationsMetadata.ts). Powerhouse is the best and in Sector-12. */
export const GYMS = {
  "Iron Gym": { city: "Sector-12", expMult: 1, costMult: 1 },
  "Crush Fitness Gym": { city: "Aevum", expMult: 2, costMult: 3 },
  "Millenium Fitness Gym": { city: "Volhaven", expMult: 4, costMult: 7 },
  "Snap Fitness Gym": { city: "Aevum", expMult: 5, costMult: 10 },
  "Powerhouse Gym": { city: "Sector-12", expMult: 10, costMult: 20 },
};

/** Gym stat -> the game's short code (Work/Enums.ts:18-23 GymType). */
export const GYM_TYPES = {
  strength: "str",
  defense: "def",
  dexterity: "dex",
  agility: "agi",
};

/** Faction work types (Work/Enums.ts:1-5 FactionWorkType values). */
export const WORK_TYPES = ["hacking", "field", "security"];

// Work each faction offers (Faction/FactionInfo.tsx offer*Work): h hacking, f field, s security.
const FACTION_WORK = {
  Illuminati: "hf",
  Daedalus: "hf",
  "The Covenant": "hf",
  ECorp: "hfs",
  MegaCorp: "hfs",
  "Bachman & Associates": "hfs",
  "Blade Industries": "hfs",
  NWO: "hfs",
  "Clarke Incorporated": "hfs",
  "OmniTek Incorporated": "hfs",
  "Four Sigma": "hfs",
  "KuaiGong International": "hfs",
  "Fulcrum Secret Technologies": "hs",
  BitRunners: "h",
  "The Black Hand": "hf",
  NiteSec: "h",
  CyberSec: "h",
  Aevum: "hfs",
  Chongqing: "hfs",
  Ishima: "hfs",
  "New Tokyo": "hfs",
  "Sector-12": "hfs",
  Volhaven: "hfs",
  "Speakers for the Dead": "hfs",
  "The Dark Army": "hf",
  "The Syndicate": "hfs",
  Silhouette: "hf",
  Tetrads: "fs",
  "Slum Snakes": "fs",
  Netburners: "h",
  "Tian Di Hui": "hs",
};
const WORK_BY_LETTER = { h: "hacking", f: "field", s: "security" };
/** Factions with no work at all (a faction with no FACTION_WORK row offers none either). */
export const NO_WORK = ["Shadows of Anarchy", "Bladeburners", "Church of the Machine God"];
/** The work types a faction offers, best known first. */
export function workTypes(faction) {
  let letters = FACTION_WORK[faction];
  if (!letters) {
    letters = "";
  }
  return letters.split("").map((letter) => WORK_BY_LETTER[letter]);
}
/** A corp bribe takes only a faction that offers work (Corporation/Actions.ts:660, the Bribe Factions menu's filter); membership is the caller's check. */
export function isBribable(faction) {
  if (typeof faction !== "string") {
    return false;
  }
  if (NO_WORK.includes(faction)) {
    return false;
  }
  return workTypes(faction).length > 0;
}

/** The six skills in the game's own keys, and the combat four. */
export const SKILLS = ["hacking", "strength", "defense", "dexterity", "agility", "charisma"];
export const COMBAT_SKILLS = ["strength", "defense", "dexterity", "agility"];

/** True when `name` is an aug in the aug table (data/os-augs.txt); no table: trust the name. */
export function isAug(table, name) {
  return !table || Object.prototype.hasOwnProperty.call(table, String(name));
}
/** Queue entries ({name} or a bare name) that name real augs: page text is not an aug. */
export function realAugs(table, list) {
  let entries = [];
  if (Array.isArray(list)) {
    entries = list;
  }
  return entries.filter((entry) => {
    let name = entry;
    if (entry && typeof entry === "object") {
      name = entry.name;
    }
    return isAug(table, name);
  });
}

/** Screen verbs with no page path: only their sing child runs them (lobe/screen/host.js answers apiOnly). */
export const API_ONLY_VERBS = new Set(["graft"]);
