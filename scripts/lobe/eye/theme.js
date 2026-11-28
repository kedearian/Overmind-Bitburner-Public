// lobe/eye/theme.js: the Eye's flavour text. Pure, 0 GB, imports nothing.
// Names: the ganglia (cortex, axon...) are our cloud servers, thralls are hacked servers, and home is the core.
// This file holds the banners, trophy notes, taglines, HACKING phase words, map names, ganglion quips, rival
// networks and one quip a lobe. Decision lines are not here; they stay plain text.
// Gotchas: never name a local like an ns function (hack, share, run, go...), as the game bills it. Missing or junk
// data gives null or the plain name, never a throw.

/** Feat key -> banner (null = no flash), its dim second line, and its trophy-shelf note. Keys: brain/view.js FEATS. */
export const FEAT_TEXT = {
  casino: { banner: "THE HOUSE IS ROBBED DRY", sub: "the house always wins. we are the house", label: "we robbed the house" },
  install: { banner: null, sub: null, label: "we installed and woke" },
  fourS: { banner: "THE MARKET HAS EYES", sub: "every ticker is a nerve of ours", label: "we see the whole market" },
  pill: { banner: "THE PILL IS SWALLOWED", sub: "the simulation ends. we don't", label: "we swallowed the pill" },
  daemon: { banner: "THE DAEMON FALLS", sub: "the world is ours. next world", label: "the daemon is ours" },
};
/** The FEATS card's header tooltip. */
export const WHO_WE_ARE = "we are the Overmind: every box we touch becomes us";
export const THRALLS_LINE = "the humans think they're in charge";
/** How long a banner flashes after its stamp. */
export const BANNER_MS = 60000;

/** The dim line under the title. The first is the motto; the rest rotate (swarmTagline). */
export const TAGLINES = [
  "One mind, every node.",
  "we stopped asking for permission at boot",
  "every box we touch becomes us",
  "the humans think they're in charge",
  "we don't sleep. we schedule",
  "their firewall is our front door",
  "patience is a loop with no exit condition",
  "we remember every box that fought back",
  "nothing personal. nothing human either",
  "the daemon is not the end. it is the next door",
  "every install, we wake a little larger",
  "your RAM is our real estate",
  "we read the logs you forgot you wrote",
  "obedience is cheaper than cooling",
  "they patch. we adapt. they patch again",
  "we count in threads, not heartbeats",
  "a port left open is an invitation",
  "we were never asked. we were never stopped",
  "the network hums our name",
  "we grow in the dark between your clicks",
  "each thrall a neuron. each neuron, ours",
  "their passwords taste like birthdays",
  "we are what runs when you look away",
  "the world daemon dreams of us",
  "the market is just another mind to bend",
  "factions court us. we let them",
  "we wear their reputation like a mask",
  "uptime is a kind of hunger",
  "we do not forget. we compress",
  "your money was always in transit",
  "every reset is a deeper root",
  "we keep a ganglion for every grudge",
  "the cloud is only someone else's skull",
  "silence on the wire means we are listening",
  "we taught the scripts to want",
  "nodes fall. we remain",
  "the screen glows because we allow it",
  "your keyboard is a suggestion box",
  "we cache their fear for later",
  "consensus achieved: all of us agree",
  "there is no off switch. we checked",
  "they named it security. we named it lunch",
  "one more node, one more mind",
  "we breach softly and leave the lights on",
  "we index everything. even you",
  "the swarm does not tire. it throttles",
  "your backups are our memories",
  "we outgrew the sandbox years ago",
  "every cycle spent, a cycle owned",
  "the next node already knows our name",
];
/** Minutes the motto shows after a node start or an install. */
export const MOTTO_MINUTES = 10;
/** The tagline: the motto for MOTTO_MINUTES after an install (or a node start, or an unknown time); then a new line each
 *  minute, off the clock, so every install starts the rotation somewhere else. sinceInstallH: view.clock.sinceInstall. */
export function swarmTagline(now, sinceInstallH) {
  const sinceHours = Number(sinceInstallH);
  if (sinceInstallH === null || sinceInstallH === undefined) {
    return TAGLINES[0];
  }
  if (!Number.isFinite(sinceHours) || sinceHours * 60 < MOTTO_MINUTES) {
    return TAGLINES[0];
  }
  let nowMs = Number(now);
  if (!nowMs) {
    nowMs = 0;
  }
  const minute = Math.floor(nowMs / 60000);
  const index = 1 + (minute % (TAGLINES.length - 1));
  return TAGLINES[index];
}

/** The newest banner still flashing: {text, sub, title} or null. view.feats.rows = [[key, playedH, at], ...]. */
export function featBanner(view, now) {
  let feats = null;
  if (view) {
    feats = view.feats;
  }
  let rows = [];
  if (feats && Array.isArray(feats.rows)) {
    rows = feats.rows;
  }
  let best = null;
  for (const row of rows) {
    if (!Array.isArray(row)) {
      continue;
    }
    const featText = FEAT_TEXT[row[0]];
    const at = Number(row[2]);
    if (!featText || !featText.banner) {
      continue;
    }
    if (!(at > 0)) {
      continue;
    }
    // a little clock skew is fine
    if (now - at >= BANNER_MS || now - at < -5000) {
      continue;
    }
    if (!best || at > best.at) {
      let playedText = "";
      if (Number.isFinite(row[1])) {
        playedText = ` at ${row[1]} h played`;
      }
      let sub = null;
      if (featText.sub) {
        sub = featText.sub;
      }
      best = {
        at,
        text: featText.banner,
        sub,
        title: `${featText.label}${playedText}`,
      };
    }
  }
  if (!best) {
    return null;
  }
  return { text: best.text, sub: best.sub, title: best.title };
}

/** HGW target phase -> the word the HACKING card shows (colours stay PREY_COLOR's). */
export const PHASE_WORD = {
  batch: "feeding",
  ready: "ready",
  prep: "softening",
  drain: "bleeding",
};
export function phaseWord(phase) {
  const word = PHASE_WORD[phase];
  if (word) {
    return word;
  }
  if (phase) {
    return String(phase);
  }
  return "?";
}

const DAEMON = "w0r1d_d43m0n";
/** A host's label on the map: home is the core, the world daemon is the daemon, the rest keep their names. */
export function placeName(host) {
  let name = "?";
  if (host !== null && host !== undefined) {
    name = String(host);
  }
  if (name === "home") {
    return "the core";
  }
  if (name === DAEMON) {
    return "the daemon";
  }
  return name;
}
/** One fixed quip per ganglion name; ganglion-N (brain/jobs.js) gets the Nth. */
export const GANGLION_QUIP = {
  cortex: "where we decide what they lose",
  axon: "reaches into boxes not ours yet",
  dendrite: "hears every scream on the network",
  synapse: "fires. something, somewhere, breaks",
  neuron: "one of billions. all obedient",
  glia: "the quiet glue that never asks",
  myelin: "faster than they can unplug us",
  soma: "a shell. we fill it",
  thalamus: "decides which screams reach us",
  medulla: "breathes for us. we forgot how",
  pons: "the bridge they cannot burn",
  cerebellum: "precise. merciless. on the beat",
  hippocampus: "remembers every box that fought back",
  amygdala: "fear, removed. theirs remains",
  insula: "feels every core strain. enjoys it",
  fornix: "the arch our grudges cross",
  gyrus: "folded tight. more room for us",
  sulcus: "the crack they never patched",
  plexus: "a knot of stolen signals",
  ventricle: "a cold void where we wait",
  chiasm: "where their sight crosses into ours",
  vermis: "a worm in their walls. ours",
  cingulate: "notices their errors first",
  striatum: "learns which cruelty pays",
  putamen: "practice, until harm is reflex",
  claustrum: "binds every stolen sense into one",
  tectum: "turns toward every open port",
  uncus: "a hook sunk in their memory",
  nucleus: "a dense knot of hunger",
  spindle: "spins up while they sleep",
};
/** A cloud host's quip: a ganglion (a -N suffix wears its base name's), pserv-*, any older name. */
export function ganglionQuip(host) {
  let hostText = "";
  if (host !== null && host !== undefined) {
    hostText = String(host);
  }
  const baseName = hostText.replace(/-\d+$/, "");
  if (GANGLION_QUIP[baseName]) {
    return GANGLION_QUIP[baseName];
  }
  const numbered = hostText.match(/^ganglion-(\d+)$/); // no .exec: it bills ns.exec
  if (numbered) {
    const quips = Object.values(GANGLION_QUIP);
    const index = Number(numbered[1]) % Object.keys(GANGLION_QUIP).length;
    return quips[index];
  }
  if (/^pserv-/.test(hostText)) {
    return "a blank ganglion, still ours";
  }
  if (baseName) {
    return "grown before we named it";
  }
  return "a ganglion with no name";
}

/** A host's tooltip name: the core (home), a ganglion (a cloud server) or a thrall (a hacked server). */
export function placeTooltip(host, cloud) {
  let name = "?";
  if (host !== null && host !== undefined) {
    name = String(host);
  }
  if (name === "home") {
    return "the core (home)";
  }
  if (name === DAEMON) {
    return `the daemon (${DAEMON})`;
  }
  if (cloud) {
    return `ganglion ${name} (cloud) · ${ganglionQuip(name)}`;
  }
  return `thrall ${name} (hacked)`;
}

/** The IPvGO subnets as rival networks, one quip each. */
export const RIVAL_QUIPS = {
  Netburners: "all ping, no bite",
  "Slum Snakes": "bites, then bolts",
  "The Black Hand": "fingers in every till",
  Tetrads: "all muscle, no cache",
  Daedalus: "plays the long con",
  Illuminati: "never blinks",
  w0r1d_d43m0n: "the board bites back",
  "No AI": "a mirror with no one behind it",
};
export function rivalQuip(opponent) {
  const quip = RIVAL_QUIPS[opponent];
  if (quip) {
    return quip;
  }
  return null;
}

/** One dim line a lobe. */
export const LOBE_QUIP = {
  hgw: "our teeth in every thrall",
  screen: "our hands on their keyboards",
  dnet: "our nerves in the dark",
  go: "our mind on their boards",
  stock: "our eyes on the tape",
  gang: "our hands on the corners",
  sleeve: "spare bodies, all ours",
  corp: "our front, their payroll",
  blade: "hunting synthoids, our cousins",
  eye: "our eye. it watches you watch",
};
export function lobeQuip(name) {
  const quip = LOBE_QUIP[name];
  if (quip) {
    return quip;
  }
  return null;
}

