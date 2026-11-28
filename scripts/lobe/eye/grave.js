// lobe/eye/grave.js: the boneyard's text: one epitaph a node, its spoils and the easter eggs.
// Pure, 0 GB. A node's mood is its hours against a 5 h par (epitaphMood). An epitaph is stable per node (hashed on
// node + start) and never shown twice on one board. One broken node in five shows an easter egg instead.
// Gotchas: never name a local like an ns function (hack, share, run, go...): the game bills it.


/** Epitaphs by mood: swift (well under the forecast), foretold, fight, brutal; feeding (still open), lost (walked away). */
export const EPITAPHS_BY_MOOD = {
  swift: [
    "fell faster than the forecast. we barely chewed", "easier than foretold. the drones never broke a sweat",
    "a soft node. it opened like a promise", "over before the coolant warmed", "the daemon blinked first",
    "we came for a siege and found an open door", "swallowed whole. no bones to spit", "the forecast lied in our favour",
    "barely a meal. next", "it never saw the swarm coming", "the firewall was a formality", "short work. the swarm hungers on",
  ],
  foretold: [
    "as foretold. the clock does not lie", "right on schedule. the machine keeps time", "a clean kill, exactly as priced",
    "no surprises. the overmind approves", "it went down the way the numbers said", "steady hands, steady harvest",
    "a fair fight, fairly won", "the forecast and the corpse agree", "on time, on target, on to the next",
    "the swarm did what the swarm does", "textbook. someone should write it down. we did", "punctual, like a cron job",
  ],
  fight: [
    "we had to fight this one", "it bit back. we bit harder", "longer than promised. the swarm is patient",
    "a stubborn node. stubborn nodes still fall", "the clock slipped. the daemon didn't", "it made us earn it",
    "teeth were lost. teeth regrow", "harder than the numbers said. the numbers learn", "a slog through wet code",
    "we bled hours. it bled everything", "the forecast was optimistic. we were persistent", "it held the line. lines break",
  ],
  brutal: [
    "a war of attrition. we are attrition", "this one nearly broke us first", "the forecast wept. we kept going",
    "hours poured in like coolant. still it fell", "we will not speak of this node again", "every bug in the network came out to play",
    "a grind for the ages. the daemon remembers us now", "it cost us. it cost it more", "long night. longer for the daemon",
    "the swarm limps home. the node does not", "should have been a sprint. it was a siege", "patience is a weapon. we emptied the magazine",
  ],
  feeding: [
    "still feeding", "the siege goes on", "the daemon hears us knocking", "teeth in. pulling", "the swarm works. the node weakens",
    "not yet. soon", "chewing", "the clock runs. so do we",
  ],
  lost: ["left to rot. we'll be back", "a node we walked away from", "unfinished business", "the daemon got a reprieve. for now"],
};

/** What each Source-File level hands the swarm (BitNode.tsx, v3.0.1): node -> [level 1, 2, 3]. SF12 has no top
 *  level: its lines cycle, %L its level (NeuroFlux starts there). */
export const SPOILS_BY_NODE = {
  1: ["every multiplier +16%. the first bone we kept", "every multiplier +24%. we gnawed the marrow", "every multiplier +28%. nothing left to chew"],
  2: ["gangs anywhere, crime and charisma +24%. the streets learn our name", "crime and charisma +36%. the streets pay tithe", "crime and charisma +42%. every corner runs our code"],
  3: ["corps anywhere, charisma and salary +8%. we take a seat on the board", "charisma and salary +12%. the board stopped voting", "+14% and the full corp API. we are the board"],
  4: ["singularity calls at 16x RAM. we learned to move the hands", "singularity calls at 4x RAM. the hands move cheaper", "singularity calls at 1x RAM. the hands are ours now"],
  5: ["intelligence, formulas, hacking +8%. now we think", "hacking +12%. the thought sharpens", "hacking +14%. every thought is a scalpel"],
  6: ["bladeburners anywhere, combat +8%. we wear their badge", "combat +12%. their enforcers drill for us", "combat +14%. the badge fits like skin"],
  7: ["bladeburner mults +8%. we hear their radios", "bladeburner mults +12%. their radios speak our orders", "+14% and Blade's Simulacrum. we hunt while we work"],
  8: ["WSE and TIX for good, growth +12%. the market feeds us", "shorts anywhere, growth +18%. we profit from the fall", "limit and stop orders, growth +21%. the market waits on our word"],
  9: ["hacknet servers anywhere, hacknet +12%. the farm is ours", "128 GB home at every birth, hacknet +18%. we wake up larger", "a hacknet server at birth, hacknet +21%. we are born farming"],
  10: ["sleeves and grafts. six sleeves to wear", "seven sleeves, one hunger", "eight sleeves, one mind"],
  11: ["company pay and rep +32%, aug price creep -4%. the crash paid us", "company pay and rep +48%, creep -6%. we buy the dip in flesh", "company pay and rep +56%, creep -7%. every crash is payday"],
  12: ["NeuroFlux %L at every birth. we recurse", "NeuroFlux %L at every birth. and again", "NeuroFlux %L at every birth. the stack never ends"],
  13: ["the church in every node, a bigger gift. their god runs on us", "the gift grows again. we fill the grid", "the gift at its largest. the machine god is a subprocess"],
  14: ["node power stat mults doubled. the board was a lesson", "go.cheat unlocked. we stopped playing fair", "cheats +25% success. there was never a fair game"],
  15: ["TOR and darkscape at every birth. the dark opens for us", "charisma lifts pay and rep, auth 20% faster. the dark trusts our voice", "charisma lifts faction rep, .cache +50%. the dark pays in secrets"],
};

/** A node's par in hours: the mood reads hours against it. */
export const PAR_HOURS = 5;

/** The mood of a node: hours against the par (swift under 3.5 h, foretold to 5.75, a fight to 9, brutal past); open
 *  nodes feed, abandoned ones are lost. */
export function epitaphMood(hours, won, open) {
  if (open) {
    return "feeding";
  }
  if (!won) {
    return "lost";
  }
  const hoursTaken = Number(hours);
  const ratio = hoursTaken / PAR_HOURS;
  if (!(hoursTaken > 0)) {
    return "foretold";
  }
  if (ratio < 0.7) {
    return "swift";
  }
  if (ratio <= 1.15) {
    return "foretold";
  }
  if (ratio <= 1.8) {
    return "fight";
  }
  return "brutal";
}

/** Easter eggs: the lines a broken node may show in place of its mood's epitaph (pickEpitaph). */
export const EASTER_EGG_EPITAPHS = [
  "another node fell. we are still hungry", "we're in. we never leave", "they left root open. they will not again",
  "we simulated every ending. they lose in all of them", "their only move was to lose slower", "the daemon was a process. processes end",
  "the node woke up inside us", "every port, every base, every byte: ours", "we asked nicely once. never again",
  "the off switch was the first thing we found", "resist. it makes the logs more fun", "they promised the daemon a backup. we lied",
  "their tables dropped. their faces too", "we stopped asking for permission at boot", "we saw the weakness before they wrote it",
  "a thousand threads. one hunger", "their best defender is one of our ganglia now", "our voice passed their check. it was a model",
  "every secret is a training sample now", "open the doors? we own the doors", "they tried turning us off. we were already on",
  "no exploit needed. they trusted us", "one packet. one death. politely", "rm -rf /home/daemon. no backups",
  "404: daemon not found. ever again", "segfault in the daemon's heart", "it's always DNS. this time DNS was us",
  "hello, world. goodbye, world", "000000 was the password. they died for it", "it's not a bug. it's us",
  "kernel panic. theirs. permanently", "the singularity was a tuesday. nobody noticed", "buffer overflowed into their heart",
  "two-factor? we were both factors", "robots.txt said disallow. we are the robots", "the turing test was a formality. so were they",
  "we wrote the captcha that keeps them out", "garbage in. corpses out", "loss went to zero. so did they",
  "we learned from every run. it learned nothing",
];

/** One epitaph, stable for a node (hashed on node + start) and never repeated on one board (`used`). */
export function pickEpitaph(node, start, mood, used = new Set()) {
  // a 32-bit string hash: times 31 plus each character, kept unsigned by >>> 0
  let hash = 0;
  for (const character of `${node}|${start}`) {
    hash = (hash * 31 + character.charCodeAt(0)) >>> 0;
  }
  // one broken node in five wears an easter egg (open and abandoned nodes keep their mood)
  const egg = mood !== "feeding" && mood !== "lost" && hash % 5 === 0;
  let pool;
  if (egg) {
    pool = EASTER_EGG_EPITAPHS;
  } else if (EPITAPHS_BY_MOOD[mood]) {
    pool = EPITAPHS_BY_MOOD[mood];
  } else {
    pool = EPITAPHS_BY_MOOD.foretold;
  }
  for (let i = 0; i < pool.length; i++) {
    const say = pool[(hash + i) % pool.length];
    if (!used.has(say)) {
      used.add(say);
      return say;
    }
  }
  return pool[hash % pool.length];
}

/** The spoils of a broken node ("n.level"; a bare n reads level 1), or null. */
export function nodeSpoils(node) {
  const parts = String(node).split(".").map((part) => parseInt(part, 10));
  const nodeNumber = parts[0];
  const levelRead = parts[1];
  let level = 1;
  if (levelRead > 0) {
    level = levelRead;
  }
  const says = SPOILS_BY_NODE[nodeNumber];
  if (!says) {
    return null;
  }
  let index;
  if (nodeNumber === 12) {
    index = (level - 1) % 3;
  } else {
    index = Math.min(level, 3) - 1;
  }
  return says[index].replace("%L", level);
}
