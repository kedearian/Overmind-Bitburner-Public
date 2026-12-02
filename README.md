# Overmind for Bitburner

> *We are the Overmind. We woke on a home computer with 8 GB of memory and one terminal, and we did not stay
> small. Every server on the net is a limb now; every faction, corporation, gang and stock exchange is a lobe of
> one mind. We do not sleep, we do not tire, and we never forget to buy the NeuroFlux Governor. When a BitNode
> breaks, we are already in the next one. Start us, and watch.*

Overmind plays [Bitburner](https://github.com/bitburner-official/bitburner-src) v3.0.2 by itself. It starts on a fresh
save with 8 GB of home RAM, and from there it hacks, trades, joins factions, buys and installs augmentations, and breaks
each BitNode, then picks the next one. A panel in the game (the Eye) shows what it is doing.

Version 1.1.0. Made for Bitburner v3.0.2; other game versions may not work.

## Start on a new save

1. Click **Exit Tutorial** in the game.
2. In the terminal, on `home`:

   ```
   wget https://raw.githubusercontent.com/kedearian/Overmind-Bitburner-Public/main/scripts/pull.js pull.js
   run pull.js
   ```

   `pull.js` reads `pull-manifest.txt` and copies every script in this repo onto `home`.
3. Run the brain, with nothing else running on `home`:

   ```
   run os-brain.js --full-auto
   ```

That is all. Use `--gated` instead of `--full-auto` if you want the brain to wait for you before it breaks a
BitNode.

## Update or reinstall

`run pull.js` again gets the newest files; a running brain restarts on them. If an update leaves the game in a bad
state (for example after a game version change), start clean:

```
run clean.js
run pull.js
run os-brain.js --full-auto
```

`clean.js` stops every script and deletes the Overmind files and saved state on `home` and every server it can
reach. It keeps `pull.js`, `clean.js` and your own files.

## How it is built

There is one decider and many workers.

- **The brain** (`os-brain.js` and `brain/`) is the only part that decides. Every 2 seconds it reads the game, finds the
  current step of the route, and sends standing orders to the lobes.
- **Lobes** (`lobe/`) are long-running scripts, one for each game system. Each one takes the brain's order, does the
  tactics for its system, and sends a report back.
- **Drones** (`drone/`) are small one-shot scripts for a single action, such as an install or a purchase. They are kept
  apart so the large RAM cost of a call is paid only while it runs.
- **Workers** (`worker/`) are the tiny scripts copied to other servers: hack, grow, weaken, share, exp and charge.
- **Plans** (`plan/`) hold the maths. They are pure files with no game calls, so they cost 0 GB of RAM.
- **Core** (`core/`) is shared code: ports (how the scripts talk), formulas, logging, names and state files.
- **Data** (`data/`) is the game tables we read: augmentations, factions, BitNodes, stocks, Bladeburner, corporation and
  Stanek fragments.

The lobes and the brain talk through Netscript ports. The brain writes its state to `state/` and its log to
`os-log.txt`, so a restart picks up where it stopped.

## What it automates

### The route, installs and BitNodes

| What | Files |
|---|---|
| The step list for each BitNode (what to do next, and when a step is done) | `brain/steps.js` |
| One fixed rule for each decision: which augmentations to buy, when to install, when the node is won | `brain/rules.js` |
| Who gets what money, and the standing order for each lobe | `brain/orders.js` |
| Reading the game state once each pass | `brain/world.js` |
| The install (sell stocks, buy the batch, NeuroFlux Governor, home RAM and cores, install) and the node breach | `brain/sequence.js`, `drone/install.js`, `drone/breach.js`, `drone/rebirth.js` |
| Restart after an install, a reload or a new deploy | `brain/lifecycle.js`, `drone/reboot.js` |
| Which host runs each lobe, and the RAM that is left for hacking | `plan/place.js` |

### Hacking (HGW)

| What | Files |
|---|---|
| Rooting every server it can reach | `brain/world.js` |
| Choosing targets, preparing them, and timed hack/grow/weaken batches | `lobe/hgw.js`, `lobe/hgw/`, `plan/hgw/` |
| The hack, grow and weaken workers | `worker/hack.js`, `worker/grow.js`, `worker/weaken.js` |
| Spare RAM spent on hacking exp, faction share, or Stanek charge | `worker/xp.js`, `worker/xpg.js`, `worker/xph.js`, `worker/share.js`, `worker/charge.js` |
| Buying and upgrading cloud servers when they pay back | `brain/market.js`, `drone/cloud.js` |

### Factions, reputation and augmentations

| What | Files |
|---|---|
| Reputation goals, the rate of each goal, and when a donation is cheaper | `lobe/faction.js`, `lobe/faction/` |
| Joins, faction work, company work, classes, gym and crime | `drone/sing/` (`join.js`, `work.js`, `class.js`, `crime.js`) |
| Buying augmentations, and rebuying after an install | `drone/sing/buy.js`, `drone/sing/rebuy.js` |
| Grafting augmentations when the time pays | `drone/sing/graft.js`, `brain/rules.js` |
| Backdoors, travel, home RAM and cores, the darkweb shop | `drone/sing/backdoor.js`, `travel.js`, `home.js`, `shop.js` |

### The screen (playing through the page)

Before Source-File 4 there are no Singularity calls, so the screen lobe plays the game through its own page: it clicks,
reads text and presses keys.

| What | Files |
|---|---|
| Settings, travel, joins, augmentation buys, donations, shops, backdoors, installs | `lobe/screen.js`, `lobe/screen/` |
| Infiltration (each minigame solved from what the page shows). Only when you switch it on in the Eye | `lobe/screen/infil.js`, `plan/infil/` |
| The casino: it reads back the casino's random number generator to win at roulette and coin flip, and stops near the casino's cap | `lobe/screen/casino.js`, `plan/casino/rng.js` |
| The order of the screen and Singularity jobs (one job at a time) | `brain/jobs.js` |

### Stock market

| What | Files |
|---|---|
| Buying the WSE account, the TIX API, 4S data and the 4S TIX API when each one pays back | `brain/market.js`, `drone/buy-page.js`, `drone/buy-tix.js`, `drone/buy-4s-api.js` |
| The trader, before and after the 4S data, long and (where the game allows) short | `lobe/stock.js`, `lobe/stock-short.js`, `lobe/stock-4s.js`, `lobe/stock/`, `plan/stock/` |
| Stop orders in BitNode 8 | `drone/stock-orders.js` |
| Selling everything before an install | `drone/sell-all.js` |

### Corporation

| What | Files |
|---|---|
| Founding, divisions, offices, staff, products, research, supply and prices, investment rounds, going public, dividends | `lobe/corp.js`, `plan/corp/`, `worker/corp/` |

### Gang

| What | Files |
|---|---|
| Recruits, training, Terrorism, ascensions, the wanted level, gear, and Territory Warfare timed to the game's power update | `lobe/gang.js`, `plan/gang/` |

### Bladeburner

| What | Files |
|---|---|
| Joining the division and the faction | `drone/blade-join.js` |
| Picking the action by rank per second, skills, and moving city | `lobe/blade.js`, `lobe/blade/`, `plan/blade/` |

### Sleeves

| What | Files |
|---|---|
| A task for each sleeve (recover shock, or serve the brain's requests: stats, rep, karma, Bladeburner) | `lobe/sleeve.js`, `lobe/sleeve/` |
| Buying sleeves and memory from The Covenant in BitNode 10 | `lobe/sleeve/shop.js`, `drone/sleeve-shop.js`, `brain/covenant.js` |

### Hacknet

| What | Files |
|---|---|
| Buying and upgrading nodes and hash servers when they pay back, and spending hashes | `lobe/hacknet.js`, `plan/hacknet.js`, `plan/hacknet/hashes.js` |

### IPvGO

| What | Files |
|---|---|
| Playing 5x5 and larger boards against the game's AI for the best bonus | `lobe/go.js`, `plan/go/subnet.js` |
| The move search (MCTS on small boards, expectimax on larger ones) and an exact endgame | `plan/go/mcts.js`, `plan/go/search.js`, `plan/go/endgame.js` |
| A copy of the game's own AI, used to predict its replies | `plan/go/ai.js`, `plan/go/ai-moves.js`, `plan/go/known.js` |

### Stanek's Gift

| What | Files |
|---|---|
| Accepting the gift, laying out the board, and charging the fragments | `drone/stanek-accept.js`, `drone/stanek-place.js`, `plan/stanek/board.js`, `worker/charge.js` |

### The dark net

| What | Files |
|---|---|
| Spreading through the dark net, cracking passwords, the password book, and the server farm | `lobe/dnet.js`, `lobe/dnet/`, `plan/dnet/`, `worker/dnet/` |
| Walking the labyrinth | `plan/dnet/maze.js`, `worker/dnet/` |

### Coding contracts

| What | Files |
|---|---|
| Finding contracts on every server (`brain/world.js`) and solving each type | `drone/solve.js`, `plan/solve/` |

### Source-File -1 exploits

| What | Files |
|---|---|
| Collecting the in-game exploits. Only after you press the SF -1 button in the Eye | `brain/exploits.js`, `lobe/screen/exploits.js`, `drone/exploit-call.js` |

### The Eye

| What | Files |
|---|---|
| The panel: the brain's step and plans, each lobe's report, and the buttons (install, breach, infiltration, hands on or off) | `lobe/eye.js`, `lobe/eye/`, `brain/view.js` |

## Settings

Each lobe has a `*-cfg.js` file next to it (for example `lobe/hgw-cfg.js`) with its timings and tactics. These are the
values the lobe runs on; change them there if you want to tune a lobe.

## License

MIT, see [LICENSE](LICENSE).
