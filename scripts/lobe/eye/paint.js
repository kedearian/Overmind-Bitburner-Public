// lobe/eye/paint.js: the Eye's frame as React elements through the game's React, with its
// look and drill-down. 0 GB.
// Collapsed: one bar as wide as the overview: the breathing ◉ EYE, the flashing ▶ WIN when the daemon is
// open (a feat banner flashes the same way for a minute), a status dot a card (a click opens that card),
// "N to watch" (a click opens Status), the HUD figures, the amber infil switch.
// Expanded: title + a swarm tagline (or WIN THE NODE), NEXT STEP, one strip of figure tiles, buttons (the
// ones that act, a rule, the switches), then the sidebar (Status, Overview, each group's cards with its
// watch count, Everything) and the picked pane; a card with pages shows tabs, a long card scrolls.
// Layout: a card body is a two-column grid (label | content). An isLabelValue or meter line takes a cell each, so
// every label in a card shares one column and the values line up without a padded string; prose,
// heroes and RAM bars span both; a run of `cells` lines is one table (widgets.js). Labels and chrome wear
// the UI font (--f-ui), figures and prose the game's monospace (--f-mono), so padded text still aligns.
// Gotchas: one root a dock (dock.js el.osEyeRoot); React keeps the DOM and the scroll. Never write `.hack`
// (bills ns.hack): theme keys go through brackets. Every handler is wrapped: a throw stays in the dock. The
// infil switch keeps one fixed amber hex. A value never flashes on a tick; only a tab or pane switch animates.

import { lineElements, makeElement, fadeColor } from "/lobe/eye/widgets.js";
import { dotColor } from "/lobe/eye/frame.js";

/**
 * The Eye's own palette, a CRT phosphor (one cohesive scheme, not the game theme's raw RGB). Phosphor
 * green is the swarm and its chrome; one muted accent a family at one brightness: gold money (amber its warning),
 * cyan info, lime hacking, violet charisma, mint-white reputation, coral combat, red faults. The infil amber (P3 phosphor) is fixed.
 */
export const PALETTE = {
  primarylight: "#7dffb2",
  primary: "#3fe08a",
  secondary: "#9db8ac",
  success: "#3fe08a",
  warning: "#f2b84b",
  error: "#ff5a45",
  // the sidebar groups, spread round the wheel (no purple on DOMINION, EVOLUTION apart from OVERVIEW's green):
  // overview green, harvest gold, dominion crimson rose, evolution electric indigo, swarm cyan
  dominion: "#ff5c93",
  evolution: "#8c8cff",
  info: "#5cc8e8",
  infolight: "#9ce2f5",
  money: "#ffd166",
  hack: "#b4f05a",
  combat: "#ff9e80",
  cha: "#c39bec",
  rep: "#e4f7ea",
  hp: "#ff5a45",
  disabled: "#5f8a7a",
  backgroundprimary: "#030806",
  backgroundsecondary: "#06100b",
  well: "#0c1812",
  button: "#12231b",
  black: "#000",
  infil: "#ffb000", // infil: the P3 amber phosphor of old terminals
  // prey0..11: one hue per hacking target at one saturation and lightness, far apart on the wheel so a slice names its host
  prey0: "#62da9e",
  prey1: "#629eda",
  prey2: "#dab262",
  prey3: "#b262da",
  prey4: "#94da62",
  prey5: "#da629e",
  prey6: "#62d0da",
  prey7: "#da8a62",
  prey8: "#7662da",
  prey9: "#dada62",
  prey10: "#62da62",
  prey11: "#da62d0",
};
/** Widths: sidebar 14ch, detail 64ch; dock.js EXPANDED_WIDTH adds them up. */
export const SIDEBAR_WIDTH_CHARS = 14;
/** The UI font for labels and chrome; figures keep the game's monospace. */
export const UI_FONT = 'ui-sans-serif, system-ui, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif';
/** Status pill words. */
const WORD = {
  ok: "ok",
  warn: "watch",
  off: "off",
  error: "fault",
};

/** A colour for a palette key: always the Eye's palette (one scheme whatever the game theme), else primary. */
export function colorOf(key) {
  if (PALETTE[key]) {
    return PALETTE[key];
  }
  return PALETTE["primary"];
}

/** The palette as CSS custom properties on the root: --c-<key>, --c-bg, the two fonts. */
export function themeCssVariables(font) {
  const out = {};
  for (const key of Object.keys(PALETTE)) {
    out[`--c-${key}`] = colorOf(key);
  }
  out["--c-bg"] = colorOf("backgroundprimary");
  if (font) {
    out["--f-mono"] = font;
  } else {
    out["--f-mono"] = "monospace";
  }
  out["--f-ui"] = UI_FONT;
  return out;
}

const PRIMARY = "var(--c-primary)";
const PRIMARY_LIGHT = "var(--c-primarylight)";
const DISABLED = "var(--c-disabled)";
const BACKGROUND = "var(--c-bg)";
/** The dock's one <style>, only what the Eye draws. Colours are vars. */
export const EYE_CSS = `
.os-eye { --r: 10px; --rs: 6px; position: relative; box-sizing: border-box; line-height: 1.3; font-family: var(--f-mono); font-variant-numeric: tabular-nums; color: ${PRIMARY}; background: ${fadeColor(BACKGROUND, 88)}; backdrop-filter: blur(10px); border: 1px solid ${fadeColor(PRIMARY, 22)}; border-top: none; border-radius: 0 0 14px 14px; box-shadow: 0 14px 34px ${fadeColor("var(--c-black)", 55)}, 0 0 0 1px ${fadeColor(PRIMARY, 6)} inset; }
.os-eye * { box-sizing: border-box; }
.os-eye-open { display: flex; flex-direction: column; height: 100%; overflow: hidden; }
/* the CRT: faint scanlines over the whole dock, never in the way of a click */
.os-eye::after { content: ""; position: absolute; inset: 0; z-index: 5; pointer-events: none; border-radius: inherit; background: repeating-linear-gradient(0deg, ${fadeColor("var(--c-black)", 16)} 0 1px, transparent 1px 3px); mix-blend-mode: multiply; }
.os-eye-progress { display: flex; align-items: center; gap: 10px; margin-top: -2px; }
.os-eye-progress-track { flex: 1 1 auto; height: 4px; border-radius: 2px; background: ${fadeColor(PRIMARY_LIGHT, 12)}; overflow: hidden; }
.os-eye-progress-fill { display: block; height: 100%; border-radius: 2px; background: linear-gradient(90deg, ${fadeColor(PRIMARY_LIGHT, 55)}, ${PRIMARY_LIGHT} 60%, ${fadeColor(PRIMARY_LIGHT, 55)}) 0 0 / 200% 100%; box-shadow: 0 0 8px ${PRIMARY_LIGHT}; transition: width 900ms cubic-bezier(0.2, 0.8, 0.2, 1); animation: os-eye-shimmer 3.5s linear infinite; }
.os-eye-progress-text { font-family: var(--f-ui); font-size: 0.74em; letter-spacing: 0.06em; color: ${PRIMARY_LIGHT}; white-space: nowrap; }
.os-eye-ui, .os-eye-bar-name, .os-eye-bar-label, .os-eye-title, .os-eye-tagline, .os-eye-collapse, .os-eye-callout, .os-eye-chip-label, .os-eye-btn, .os-eye-side, .os-eye-card-title, .os-eye-pill, .os-eye-card-sum, .os-eye-tab, .os-eye-k, .os-eye-rule, .os-eye-tile-name, .os-eye-tile-sum, .os-eye-bar-warn, .os-eye-banner, .os-eye-banner-sub, .os-eye-win, .os-eye-switch, .os-eye-legend-total, .os-eye-meter-label { font-family: var(--f-ui); }
/* ---- the folded bar ---- */
.os-eye-bar { display: flex; flex-wrap: wrap; align-items: center; gap: 2px 10px; padding: 4px 11px 5px; cursor: pointer; color: ${PRIMARY_LIGHT}; transition: background 160ms; }
.os-eye-bar:hover { background: ${fadeColor(PRIMARY_LIGHT, 8)}; }
.os-eye-bar-name { font-weight: 700; letter-spacing: 0.12em; font-size: 0.92em; }
.os-eye-iris { display: inline-block; color: var(--c-iris, ${PRIMARY_LIGHT}); animation: os-eye-breathe 4s ease-in-out infinite; }
.os-eye-bar-item { display: inline-flex; align-items: baseline; gap: 0.5ch; }
.os-eye-bar-label { font-size: 0.72em; text-transform: uppercase; letter-spacing: 0.08em; color: ${DISABLED}; }
.os-eye-bar-warn { font-weight: 700; font-size: 0.78em; padding: 0 8px; border-radius: 999px; color: ${BACKGROUND}; background: var(--c-warning); cursor: pointer; }
.os-eye-dots { display: flex; flex-wrap: wrap; align-items: center; gap: 4px; }
.os-eye-bar .os-eye-dot { width: 8px; height: 8px; cursor: pointer; transition: transform 160ms; }
.os-eye-bar .os-eye-dot:hover { transform: scale(1.7); }
/* ---- the head ---- */
.os-eye-head { display: flex; flex-direction: column; gap: 7px; padding: 8px 12px 9px; border-bottom: 1px solid ${fadeColor(PRIMARY_LIGHT, 18)}; background: linear-gradient(180deg, ${fadeColor(PRIMARY, 9)}, transparent); }
.os-eye-titlebar { display: flex; align-items: baseline; gap: 10px; }
.os-eye-title { font-weight: 700; letter-spacing: 0.14em; font-size: 0.92em; color: ${PRIMARY_LIGHT}; }
.os-eye-tagline { margin-left: auto; color: ${DISABLED}; font-style: italic; font-size: 0.9em; animation: os-eye-in 600ms both; }
.os-eye-collapse { cursor: pointer; padding: 0 7px; border-radius: var(--rs); color: ${PRIMARY_LIGHT}; transition: background 160ms; }
.os-eye-collapse:hover { background: ${fadeColor(PRIMARY_LIGHT, 14)}; }
.os-eye-callout { display: grid; grid-template-columns: max-content 1fr; column-gap: 10px; align-items: baseline; border-left: 3px solid var(--c-call); background: ${fadeColor("var(--c-call)", 9)}; padding: 5px 10px; border-radius: 0 var(--r) var(--r) 0; }
.os-eye-callout-tag { grid-row: 1 / span 2; align-self: start; font-size: 0.66em; font-weight: 700; letter-spacing: 0.14em; text-transform: uppercase; color: ${BACKGROUND}; background: var(--c-call); padding: 2px 7px; border-radius: 999px; margin-top: 2px; }
.os-eye-callout-main { font-weight: 600; font-size: 1.02em; color: var(--c-call); }
.os-eye-callout-sub { color: ${DISABLED}; font-size: 0.86em; }
.os-eye-chips { display: flex; flex-wrap: wrap; gap: 4px 6px; }
.os-eye-chip { display: flex; flex-direction: column; justify-content: center; min-width: 7ch; padding: 2px 9px 3px; border-radius: var(--rs); background: ${fadeColor("var(--c-chip)", 6)}; border-left: 2px solid ${fadeColor("var(--c-chip)", 45)}; }
.os-eye-chip-label { font-size: 0.66em; color: ${DISABLED}; text-transform: uppercase; letter-spacing: 0.1em; line-height: 1.2; }
.os-eye-chip-value { font-weight: 700; color: var(--c-chip); line-height: 1.2; white-space: nowrap; }
.os-eye-chip-sub { font-family: var(--f-ui); font-size: 0.64em; color: ${DISABLED}; line-height: 1.2; white-space: nowrap; }
.os-eye-chip-meter { display: block; height: 3px; margin: 2px 0 1px; border-radius: 2px; background: ${fadeColor("var(--c-chip)", 18)}; overflow: hidden; }
.os-eye-chip-meter > span { display: block; height: 100%; background: var(--c-chip); transition: width 700ms cubic-bezier(0.2, 0.8, 0.2, 1); }
.os-eye-buttons { display: flex; flex-wrap: wrap; align-items: center; gap: 4px; }
.os-eye-btn { font-size: 0.74em; font-weight: 700; letter-spacing: 0.08em; text-transform: uppercase; padding: 3px 10px; border-radius: var(--rs); cursor: pointer; color: var(--c-sec); border: 1px solid ${fadeColor("var(--c-sec)", 45)}; background: ${fadeColor("var(--c-sec)", 8)}; transition: background 160ms, transform 120ms, box-shadow 160ms; }
.os-eye-btn:hover { background: ${fadeColor("var(--c-sec)", 20)}; transform: translateY(-1px); box-shadow: 0 3px 10px ${fadeColor("var(--c-black)", 40)}; }
.os-eye-btn:active { transform: translateY(0) scale(0.98); }
.os-eye-btn-arm { border-style: dashed; }
.os-eye-btn-armed { animation: os-eye-arm 900ms ease-out infinite; border-style: solid; }
.os-eye-btn-gap { flex: 0 0 1px; align-self: stretch; margin: 2px 6px; background: ${fadeColor(PRIMARY_LIGHT, 30)}; }
/* ---- panes ---- */
.os-eye-panes { display: flex; flex: 1 1 auto; min-height: 0; }
.os-eye-side { flex: 0 0 auto; width: calc(${SIDEBAR_WIDTH_CHARS}ch + 30px); overflow-y: auto; overflow-x: hidden; padding: 8px 6px 8px 0; border-right: 1px solid ${fadeColor(PRIMARY_LIGHT, 16)}; font-size: 0.9em; }
.os-eye-group { display: flex; align-items: center; padding: 10px 10px 3px 12px; color: var(--c-group, ${DISABLED}); font-weight: 700; font-size: 0.74em; text-transform: uppercase; letter-spacing: 0.16em; cursor: pointer; opacity: 0.85; transition: opacity 160ms; }
.os-eye-group:hover, .os-eye-group.os-eye-on { opacity: 1; }
.os-eye-group-n { font-size: 0.9em; margin-left: 7px; padding: 0 6px; border-radius: 999px; color: ${BACKGROUND}; background: var(--c-warning); letter-spacing: 0; }
.os-eye-nav { display: flex; align-items: center; gap: 8px; padding: 3px 10px 3px 9px; margin: 1px 0; border-left: 3px solid transparent; border-radius: 0 var(--rs) var(--rs) 0; color: var(--c-item); cursor: pointer; white-space: nowrap; overflow: hidden; transition: background 160ms, border-color 160ms, transform 160ms; }
.os-eye-nav:hover { background: ${fadeColor(PRIMARY_LIGHT, 9)}; transform: translateX(2px); }
.os-eye-nav.os-eye-st-warn, .os-eye-nav.os-eye-st-error { text-decoration: underline; text-underline-offset: 3px; text-decoration-color: ${fadeColor("currentColor", 50)}; }
.os-eye-st-off { font-style: italic; opacity: 0.8; }
.os-eye-nav.os-eye-on { border-left-color: ${PRIMARY_LIGHT}; background: ${fadeColor(PRIMARY_LIGHT, 16)}; font-weight: 700; transform: none; }
.os-eye-dot { flex: 0 0 auto; display: inline-block; width: 7px; height: 7px; border-radius: 50%; background: var(--c-dot); }
.os-eye-dot-none { background: transparent; }
.os-eye-dot-warn, .os-eye-dot-error { animation: os-eye-pulse 1.8s ease-out infinite; }
.os-eye-detail { flex: 1 1 auto; min-width: 0; overflow-y: auto; overflow-x: hidden; padding: 8px; display: flex; flex-direction: column; gap: 10px; scrollbar-gutter: stable; animation: os-eye-pane 340ms cubic-bezier(0.2, 0.8, 0.2, 1) both; }
/* ---- cards ---- */
.os-eye-card { border: 1px solid ${fadeColor("var(--c-sec)", 20)}; border-left: 3px solid ${fadeColor("var(--c-sec)", 70)}; border-radius: var(--r); padding: 6px 10px 8px; background: linear-gradient(180deg, ${fadeColor("var(--c-sec)", 7)}, ${fadeColor("var(--c-sec)", 3)}); animation: os-eye-in 380ms cubic-bezier(0.2, 0.8, 0.2, 1) both; animation-delay: calc(var(--i, 0) * 50ms); transition: border-color 160ms, box-shadow 160ms; }
.os-eye-card-idle { padding: 3px 10px; opacity: 0.6; cursor: pointer; background: transparent; }
.os-eye-card-idle .os-eye-card-head { border-bottom: none; margin-bottom: 0; padding-bottom: 0; }
.os-eye-card-idle:hover { opacity: 1; }
.os-eye-card:hover { border-color: ${fadeColor("var(--c-sec)", 34)}; border-left-color: var(--c-sec); box-shadow: 0 6px 18px ${fadeColor("var(--c-black)", 35)}; }
.os-eye-card-head { display: flex; flex-wrap: wrap; align-items: baseline; gap: 0 9px; padding-bottom: 4px; margin-bottom: 6px; border-bottom: 1px solid ${fadeColor("var(--c-sec)", 18)}; }
.os-eye-card-title { font-weight: 700; letter-spacing: 0.08em; font-size: 0.88em; color: var(--c-sec); }
.os-eye-pill { display: inline-flex; align-items: center; gap: 5px; font-size: 0.68em; font-weight: 700; padding: 0 8px 0 6px; border-radius: 999px; color: var(--c-dot); border: 1px solid ${fadeColor("var(--c-dot)", 45)}; background: ${fadeColor("var(--c-dot)", 10)}; text-transform: uppercase; letter-spacing: 0.08em; }
.os-eye-pill::before { content: ""; width: 6px; height: 6px; border-radius: 50%; background: var(--c-dot); }
.os-eye-card-sum { color: ${DISABLED}; font-size: 0.88em; }
.os-eye-card-nav { display: flex; flex-wrap: wrap; align-items: center; gap: 3px; margin: 0 0 7px; padding: 2px; border-radius: var(--rs); background: ${fadeColor("var(--c-sec)", 6)}; width: max-content; max-width: 100%; }
.os-eye-tab { cursor: pointer; padding: 1px 9px; border-radius: 5px; color: ${DISABLED}; font-size: 0.74em; font-weight: 700; letter-spacing: 0.08em; text-transform: uppercase; transition: background 260ms ease, color 260ms ease, box-shadow 260ms ease; }
.os-eye-tab:hover { color: var(--c-sec); background: ${fadeColor("var(--c-sec)", 10)}; }
.os-eye-tab-on { color: ${BACKGROUND}; background: var(--c-sec); box-shadow: 0 2px 10px ${fadeColor("var(--c-sec)", 45)}, 0 0 0 1px ${fadeColor("var(--c-sec)", 60)}; }
.os-eye-tab-on:hover { color: ${BACKGROUND}; background: var(--c-sec); }
.os-eye-tab-sep { display: none; }
.os-eye-card-body { display: grid; grid-template-columns: max-content minmax(0, 1fr); column-gap: 12px; row-gap: 2px; align-items: baseline; }
.os-eye-span { grid-column: 1 / -1; min-width: 0; }
.os-eye-line { white-space: pre-wrap; overflow-wrap: anywhere; }
.os-eye-k { color: ${DISABLED}; font-size: 0.86em; letter-spacing: 0.02em; white-space: nowrap; }
.os-eye-v { min-width: 0; white-space: pre-wrap; overflow-wrap: anywhere; transition: color 400ms ease; }
/* the tab wipe: one animated --wipe drives the reveal and the scan line, so the line rides the edge exactly;
   it ends a trail's width past the edge, so at rest the trail sits outside the clip whatever the fade does */
@property --wipe { syntax: "<length-percentage>"; inherits: true; initial-value: calc(100% + 80px); }
.os-eye-page { position: relative; --wipe: calc(100% + 80px); clip-path: inset(-4px max(0%, calc(100% - var(--wipe))) -4px -4px); animation: os-eye-wipe 560ms cubic-bezier(0.3, 0.8, 0.3, 1) both; }
.os-eye-page::after { content: ""; position: absolute; top: -3px; bottom: -3px; left: calc(var(--wipe) - 72px); width: 72px; pointer-events: none; background: linear-gradient(90deg, transparent, ${fadeColor(PRIMARY_LIGHT, 10)} 35%, ${fadeColor(PRIMARY_LIGHT, 30)} 80%, ${PRIMARY_LIGHT} calc(100% - 2px), ${PRIMARY_LIGHT}); box-shadow: 8px 0 14px -6px ${PRIMARY_LIGHT}; opacity: 0; animation: os-eye-line 560ms linear both; } /* the phosphor trail: terminal green whatever the card */
.os-eye-rule { display: flex; align-items: center; gap: 8px; margin: 4px 0 1px; color: ${DISABLED}; font-size: 0.72em; font-weight: 700; letter-spacing: 0.14em; text-transform: uppercase; }
.os-eye-rule::before, .os-eye-rule::after { content: ""; flex: 1 1 auto; height: 1px; background: ${fadeColor(DISABLED, 30)}; }
.os-eye-rule::before { flex: 0 0 10px; }
.os-eye-table { display: grid; column-gap: 1.4ch; row-gap: 1px; margin: 2px 0; width: max-content; max-width: 100%; }
.os-eye-cell { white-space: nowrap; }
.os-eye-cell-wrap { white-space: normal; } /* a long text cell wraps between words; a short one (time, figure, name) never does */
.os-eye-cell-r { text-align: right; font-variant-numeric: tabular-nums; }
.os-eye-table-head .os-eye-cell-h { font-family: var(--f-ui); font-size: 0.72em; letter-spacing: 0.1em; text-transform: uppercase; padding-bottom: 2px; border-bottom: 1px solid ${fadeColor(DISABLED, 30)}; }
/* ---- the status board ---- */
.os-eye-board { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; }
.os-eye-tile { display: flex; flex-direction: column; gap: 1px; padding: 5px 9px; border-left: 3px solid var(--c-dot); border-radius: 0 var(--rs) var(--rs) 0; background: ${fadeColor("var(--c-dot)", 6)}; cursor: pointer; min-width: 0; transition: background 160ms, transform 160ms; }
.os-eye-tile:hover { background: ${fadeColor("var(--c-dot)", 16)}; transform: translateY(-1px); }
.os-eye-tile-name { font-weight: 700; font-size: 0.8em; letter-spacing: 0.08em; color: var(--c-item); }
.os-eye-tile-sum { color: ${DISABLED}; font-size: 0.84em; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
/* ---- meters, RAM bars, heroes ---- */
.os-eye-meter { display: flex; align-items: center; gap: 1ch; min-width: 0; }
.os-eye-meter-label { color: ${DISABLED}; font-size: 0.86em; white-space: nowrap; }
.os-eye-track { display: inline-block; flex: 0 0 auto; width: 18ch; height: 0.55em; border-radius: 0.3em; overflow: hidden; position: relative; }
.os-eye-fill { display: block; height: 100%; border-radius: 0.3em; transition: width 700ms cubic-bezier(0.2, 0.8, 0.2, 1); box-shadow: 0 0 6px currentColor; }
.os-eye-meter-text { flex: 1 1 auto; min-width: 0; white-space: pre-wrap; overflow-wrap: anywhere; }
.os-eye-ram-row { display: flex; align-items: center; gap: 1ch; margin: 3px 0 4px; }
.os-eye-ram { flex: 1 1 auto; display: flex; gap: 2px; height: 1em; border-radius: 5px; overflow: hidden; background: ${fadeColor(DISABLED, 10)}; }
.os-eye-ram-seg { min-width: 3px; height: 100%; transition: flex 700ms cubic-bezier(0.2, 0.8, 0.2, 1); }
.os-eye-legend-total { color: ${DISABLED}; font-size: 0.86em; }
.os-eye-hero { display: flex; flex-wrap: wrap; align-items: baseline; gap: 0 1ch; margin: 1px 0 3px; }
.os-eye-hero-pct { font-size: 2.1em; font-weight: 700; line-height: 1.05; letter-spacing: -0.02em; }
/* ---- WIN, banners ---- */
.os-eye-switch { cursor: pointer; white-space: nowrap; font-weight: 700; font-size: 0.8em; letter-spacing: 0.06em; }
.os-eye-win { cursor: pointer; font-weight: 700; letter-spacing: 0.1em; padding: 1px 10px; border-radius: var(--rs); white-space: nowrap; color: ${BACKGROUND}; background: var(--c-error); border: 1px solid var(--c-error); animation: os-eye-win-flash 1s steps(1, end) infinite; }
.os-eye-banner { --c-flash: ${PRIMARY_LIGHT}; font-weight: 700; letter-spacing: 0.08em; padding: 1px 10px; border-radius: var(--rs); white-space: normal; text-align: center; line-height: 1.25; min-width: 0; overflow-wrap: anywhere; border: 1px solid var(--c-flash); animation: os-eye-win-flash 1s steps(1, end) infinite; }
.os-eye-win-head, .os-eye-banner-head { margin-left: auto; }
.os-eye-banner-head, .os-eye-banner-bar { flex: 0 1 auto; min-width: 0; max-width: 100%; } /* a long line wraps in its room, never past the edge */
.os-eye-banner-stack { display: inline-flex; flex-direction: column; align-items: flex-end; min-width: 0; }
.os-eye-banner-sub { color: ${DISABLED}; font-style: italic; font-size: 0.8em; white-space: normal; text-align: right; }
/* ---- motion ---- */
@keyframes os-eye-win-flash { 0% { color: ${BACKGROUND}; background: var(--c-flash, var(--c-error)); } 50% { color: var(--c-flash, var(--c-error)); background: ${fadeColor("var(--c-flash, var(--c-error))", 14)}; } }
@keyframes os-eye-breathe { 0%, 100% { opacity: 0.75; text-shadow: 0 0 2px var(--c-iris, ${PRIMARY_LIGHT}); } 50% { opacity: 1; text-shadow: 0 0 10px var(--c-iris, ${PRIMARY_LIGHT}), 0 0 2px var(--c-iris, ${PRIMARY_LIGHT}); } }
@keyframes os-eye-in { from { opacity: 0; transform: translateY(5px); } to { opacity: 1; transform: none; } }
@keyframes os-eye-shimmer { from { background-position: 200% 0; } to { background-position: 0 0; } }
@keyframes os-eye-pane { from { opacity: 0; transform: translateY(8px); } to { opacity: 1; transform: none; } }
@keyframes os-eye-wipe { 0% { --wipe: 0%; filter: brightness(1.7); } 75% { filter: none; } 100% { --wipe: calc(100% + 80px); } }
@keyframes os-eye-line { 0%, 80% { opacity: 1; } 100% { opacity: 0; } }
@keyframes os-eye-pulse { 0% { box-shadow: 0 0 0 0 ${fadeColor("var(--c-dot)", 70)}; } 70%, 100% { box-shadow: 0 0 0 5px transparent; } }
@keyframes os-eye-arm { 0% { box-shadow: 0 0 0 0 ${fadeColor("var(--c-error)", 60)}; } 100% { box-shadow: 0 0 0 7px transparent; } }
@media (prefers-reduced-motion: reduce) {
  .os-eye-page::after { display: none; }
  .os-eye-win, .os-eye-banner, .os-eye-iris, .os-eye-detail, .os-eye-card, .os-eye-page, .os-eye-page::after, .os-eye-dot, .os-eye-btn-armed, .os-eye-tagline,
  .os-eye-progress-fill { animation: none; }
  .os-eye-fill, .os-eye-ram-seg, .os-eye-nav, .os-eye-btn, .os-eye-tile, .os-eye-v, .os-eye-tab, .os-eye-progress-fill { transition: none; }
}
.os-eye-side::-webkit-scrollbar, .os-eye-detail::-webkit-scrollbar { width: 7px; }
.os-eye-side::-webkit-scrollbar-thumb, .os-eye-detail::-webkit-scrollbar-thumb { background: ${fadeColor(PRIMARY_LIGHT, 22)}; border-radius: 4px; }
.os-eye-side::-webkit-scrollbar-thumb:hover, .os-eye-detail::-webkit-scrollbar-thumb:hover { background: ${fadeColor(PRIMARY_LIGHT, 40)}; }
`;

/** The pane a ui.pane names this frame: a card key, overview, status, everything or group:<key>; else overview. */
export function resolvePane(frame, pane) {
  let name = "overview";
  if (pane) {
    name = String(pane);
  }
  if (name === "overview" || name === "status" || name === "everything") {
    return name;
  }
  if (name.startsWith("group:") && frame.groups.some((group) => `group:${group.key}` === name)) {
    return name;
  }
  if (frame.cards.some((card) => card.key === name)) {
    return name;
  }
  return "overview";
}

/**
 * A card body's lines as grid children: a run of `cells` lines with one span count becomes one table (the
 * first row its head when every cell is dim); the rest go through widgets.js lineElements (one cell, or label +
 * content). A `rule` line is a titled divider.
 */
/** A table cell longer than this may wrap between words; shorter ones (a time, a figure, a host) stay on one line. */
const WRAP_CH = 16;
export function cardBodyElements(lines, colorFor, onPress) {
  const out = [];
  let table = null;
  lines.forEach((line, index) => {
    if (line && line.cells && Array.isArray(line.spans)) {
      if (!table || table.columnCount !== line.spans.length) {
        table = { columnCount: line.spans.length, rows: [], at: index };
        out.push(table);
      }
      table.rows.push([line, index]);
      return;
    }
    table = null;
    if (line && line.rule) {
      const ruleProps = { key: `r${index}`, className: "os-eye-rule os-eye-span" };
      const ruleText = String(line.spans[0][0]).replace(/[─]/g, "").trim();
      out.push(makeElement("div", ruleProps, ruleText));
    } else {
      out.push(...lineElements(
        line,
        index,
        colorFor,
        onPress
      ));
    }
  });
  return out.map((item) => {
    if (!item || !item.rows) {
      return item;
    }
    return tableEl(item, colorFor);
  });
}

/** One table cell's class: right-aligned when the text starts with a space and is short, head on the head row, wrap when long. */
function cellClass(text, isHeadRow) {
  let className = "os-eye-cell";
  if (/^\s/.test(text) && text.trim().length <= WRAP_CH) {
    className += " os-eye-cell-r";
  }
  if (isHeadRow) {
    className += " os-eye-cell-h";
  }
  if (text.trim().length > WRAP_CH) {
    className += " os-eye-cell-wrap";
  }
  return className;
}

/** A run of `cells` lines as one grid table. */
function tableEl(table, colorFor) {
  const firstRow = table.rows[0][0];
  let head = false;
  if (firstRow.spans.every(([, colorKey]) => colorKey === "disabled") && table.rows.length > 1) {
    head = true;
  }
  const cells = [];
  table.rows.forEach(([line, lineIndex], rowIndex) => {
    line.spans.forEach(([text, colorKey], cellIndex) => {
      const cell = makeElement("span", {
        key: `${lineIndex}.${cellIndex}`,
        className: cellClass(text, head && rowIndex === 0),
        title: line.tip,
        style: { color: colorFor(colorKey) },
      }, text.trim());
      // whitespace text between cells: no grid item, the text still reads as a row
      let between = " ";
      if (cellIndex === line.spans.length - 1) {
        between = "\n";
      }
      cells.push(cell, between);
    });
  });
  let tableClass = "os-eye-table os-eye-span";
  if (head) {
    tableClass += " os-eye-table-head";
  }
  // auto columns fit the card: a long text cell wraps between words, short ones hold
  const tableProps = {
    key: `t${table.at}`,
    className: tableClass,
    "data-table": table.at,
    style: { gridTemplateColumns: `repeat(${table.columnCount}, auto)` },
  };
  return makeElement("div", tableProps, ...cells);
}

/** A card with nothing to say (off, one page, two lines at most) folds to its head in a list pane; a click opens it. */
export function isIdleCard(card) {
  if (card.status !== "off") {
    return false;
  }
  if (Array.isArray(card.pages) && card.pages.length) {
    return false;
  }
  let lineCount = 0;
  if (Array.isArray(card.lines)) {
    lineCount = card.lines.length;
  }
  return lineCount <= 2;
}

/** The whole Eye as one React element. ui = {expanded, pane, page}; hooks = {onPress, onToggle, onPick, onUi}. */
export function buildEyeElement(frame, buttons, ui, hooks, font) {
  function colorFor(key) {
    return colorOf(key);
  }

  function callSafely(handler, ...args) {
    try {
      if (handler) {
        handler(...args);
      }
    } catch {
      // a handler throw stays here
    }
  }

  // a click handler that stops the event, then calls the handler
  function stopThen(handler) {
    return (event) => {
      try {
        if (event && event.stopPropagation) {
          event.stopPropagation();
        }
      } catch {
        // fine
      }
      callSafely(handler);
    };
  }

  // the saved tab picks, or none
  function savedPages() {
    if (ui.page) {
      return ui.page;
    }
    return {};
  }

  const infilButton = buttons.find((button) => button.key === "infilAuto");
  let infilOn = true;
  if (infilButton) {
    infilOn = /ON/.test(infilButton.label);
  }

  function winButton(extraClass, text) {
    const props = {
      key: "win",
      className: `os-eye-win ${extraClass}`,
      "data-key": "win",
      title: "the world daemon is open: press twice to breach",
      onClick: stopThen(() => callSafely(hooks.onPress, "win")),
    };
    return makeElement("span", props, text);
  }

  function flashEl(key, extraClass) {
    const props = {
      key: key,
      className: `os-eye-banner ${extraClass}`,
      "data-eye": "banner",
      title: frame.banner.title,
    };
    return makeElement("span", props, frame.banner.text);
  }

  function bannerEl(extraClass, stack = false) {
    if (!frame.banner) {
      return null;
    }
    // open head: our dim aside sits under the flash; the slim bar keeps one line
    if (stack && frame.banner.sub) {
      const stackProps = { key: "banner", className: `os-eye-banner-stack ${extraClass}` };
      const flash = flashEl("flash", "");
      const sub = makeElement("span", { key: "sub", className: "os-eye-banner-sub" }, frame.banner.sub);
      return makeElement(
        "span",
        stackProps,
        flash,
        sub
      );
    }
    return flashEl("banner", extraClass);
  }

  function infilSwitch() {
    let switchColor;
    let nowWord;
    let nextWord;
    let text;
    if (infilOn) {
      switchColor = colorFor("infil");
      nowWord = "on";
      nextWord = "off";
      text = "infil ● ON";
    } else {
      switchColor = fadeColor(colorFor("infil"), 60);
      nowWord = "off";
      nextWord = "on";
      text = "infil ○ OFF";
    }
    const props = {
      key: "infil",
      className: "os-eye-switch",
      "data-key": "infilAuto",
      style: { color: switchColor },
      title: `auto infiltration is ${nowWord}: click to turn it ${nextWord}`,
      onClick: stopThen(() => callSafely(hooks.onPress, "infilAuto")),
    };
    return makeElement("span", props, text);
  }

  function dotEl(key, status, title, onClick) {
    let className = "os-eye-dot os-eye-dot-none";
    let dotColorValue = "transparent";
    if (status) {
      className = `os-eye-dot os-eye-dot-${status}`;
      dotColorValue = colorFor(dotColor(status));
    }
    const props = {
      key: key,
      className: className,
      title: title,
      onClick: onClick,
      style: { "--c-dot": dotColorValue },
    };
    return makeElement("span", props);
  }

  // the iris breathes in the swarm's green; amber while a card wants watching
  function irisEl(key) {
    let irisColor = "primarylight";
    if (frame.need > 0) {
      irisColor = "warning";
    }
    const props = {
      key: key,
      className: "os-eye-iris",
      style: { "--c-iris": colorFor(irisColor) },
    };
    return makeElement("span", props, "◉");
  }

  // from the bar, a dot or the count opens the Eye on that card (or Status): pick first, then unfold
  function openFromBar(key) {
    return stopThen(() => {
      callSafely(hooks.onPick, key);
      callSafely(hooks.onToggle);
    });
  }

  const rootStyle = themeCssVariables(font);
  const styleEl = makeElement("style", { key: "css", className: "os-eye-style" }, EYE_CSS);

  if (!ui.expanded) {
    const nameEl = makeElement(
      "span",
      { key: "name", className: "os-eye-bar-name" },
      irisEl("i"),
      " EYE"
    );
    let alertEl;
    if (frame.winReady) {
      alertEl = winButton("os-eye-win-bar", "▶ WIN");
    } else {
      alertEl = bannerEl("os-eye-banner-bar");
    }
    const barCards = frame.cards.filter((card) => card.group !== "overview");
    const dots = barCards.map((card) => {
      const dotTitle = `${card.short}: ${card.summary} (click to open)`;
      return dotEl(
        card.key,
        card.status,
        dotTitle,
        openFromBar(card.key)
      );
    });
    const dotsEl = makeElement("span", { key: "dots", className: "os-eye-dots" }, ...dots);
    let needEl = null;
    if (frame.need > 0) {
      const needProps = {
        key: "need",
        className: "os-eye-bar-warn",
        "data-pane": "status",
        title: "open the status board",
        onClick: openFromBar("status"),
      };
      needEl = makeElement("span", needProps, `${frame.need} to watch`);
    }
    let staleEl = null;
    if (frame.stale) {
      staleEl = makeElement("span", { key: "stale", style: { color: colorFor("warning") } }, frame.bar.split(" · ")[0]);
    }
    const hudEls = frame.hud.map((row, i) => {
      const label = makeElement("span", { className: "os-eye-bar-label" }, row.label);
      let noteText = "";
      if (row.note) {
        noteText = ` ${row.note}`;
      }
      const valueProps = {
        key: "v",
        className: "os-eye-v",
        style: { color: colorFor(row.color) },
      };
      const value = makeElement("span", valueProps, `${row.value}${noteText}`);
      const itemProps = {
        key: `hud${i}`,
        className: "os-eye-bar-item",
        title: row.title,
      };
      return makeElement(
        "span",
        itemProps,
        label,
        " ",
        value
      );
    });
    const barProps = {
      key: "bar",
      className: "os-eye-bar",
      title: "click to open the overmind's eye",
      onClick: () => {
        return callSafely(hooks.onToggle);
      },
    };
    const barChildren = [nameEl, alertEl, dotsEl, needEl, staleEl, ...hudEls, infilSwitch()];
    const bar = makeElement("div", barProps, ...barChildren);
    return makeElement(
      "div",
      { className: "os-eye", style: rootStyle },
      styleEl,
      bar
    );
  }

  const pane = resolvePane(frame, ui.pane);

  // a tile: label, value (its note too unless a meter tells the same), an optional meter, an optional dim sub-line
  function hasMeter(chip) {
    return typeof chip.meter === "number" && Number.isFinite(chip.meter);
  }

  function chipEl(chip, i) {
    const label = makeElement("span", { key: "l", className: "os-eye-chip-label" }, chip.label);
    let noteText = "";
    if (chip.note && !hasMeter(chip)) {
      noteText = ` ${chip.note}`;
    }
    const value = makeElement("span", { key: "v", className: "os-eye-chip-value os-eye-v" }, `${chip.value}${noteText}`);
    let meter = null;
    if (hasMeter(chip)) {
      const fill = makeElement("span", { style: { width: `${(chip.meter * 100).toFixed(1)}%` } });
      meter = makeElement("span", { key: "m", className: "os-eye-chip-meter" }, fill);
    }
    let sub = null;
    if (chip.sub) {
      sub = makeElement("span", { key: "s", className: "os-eye-chip-sub" }, ` ${chip.sub}`);
    }
    const chipProps = {
      key: `c${i}`,
      className: "os-eye-chip",
      title: chip.title,
      style: { "--c-chip": colorFor(chip.color) },
    };
    return makeElement(
      "span",
      chipProps,
      label,
      " ",
      value,
      meter,
      sub
    );
  }

  // the HUD rows the open head adds after the KPI chips: not income (a chip), not beat (the progress strip), not
  // win while the gate is open (the WIN button)
  function showInHead(row) {
    if (row.label === "beat") {
      return false;
    }
    if (frame.winReady && row.label === "win") {
      return false;
    }
    return !frame.chips.some((chip) => chip.label === row.label);
  }

  const winRow = buttons.find((button) => button.key === "win");

  // a button that acts (two-press or the install stop), as against a switch
  function actsNow(button) {
    if (button.arm) {
      return true;
    }
    return button.key === "killInstall";
  }

  // the title bar: title, then WIN, a banner or the tagline, then the fold arrow
  const titleEl = makeElement(
    "span",
    { key: "title", className: "os-eye-title" },
    irisEl("i"),
    ` ${frame.title}`
  );
  let titleSideEl;
  if (frame.winReady) {
    let winText = "▶ WIN THE NODE";
    if (winRow && /\?$/.test(winRow.label)) {
      winText = "▶ CONFIRM WIN?";
    }
    titleSideEl = winButton("os-eye-win-head", winText);
  } else if (frame.banner) {
    titleSideEl = bannerEl("os-eye-banner-head", true);
  } else {
    const taglineProps = {
      key: `tag-${frame.tagline}`,
      className: "os-eye-tagline",
      title: "One mind, every node.",
    };
    let tagline = "One mind, every node.";
    if (frame.tagline) {
      tagline = frame.tagline;
    }
    titleSideEl = makeElement("span", taglineProps, tagline);
  }
  const foldProps = {
    key: "fold",
    className: "os-eye-collapse",
    title: "collapse the eye (Esc)",
    onClick: () => {
      return callSafely(hooks.onToggle);
    },
  };
  const foldEl = makeElement("span", foldProps, "▴");
  const titleBar = makeElement(
    "div",
    { key: "tb", className: "os-eye-titlebar" },
    titleEl,
    titleSideEl,
    foldEl
  );

  let progressEl = null;
  if (frame.progress) {
    const progressProps = {
      key: "prog",
      className: "os-eye-progress",
      "data-eye": "progress",
      title: frame.progress.title,
    };
    const fillWidth = `${(frame.progress.fillFraction * 100).toFixed(1)}%`;
    const fill = makeElement("span", { className: "os-eye-progress-fill", style: { width: fillWidth } });
    const track = makeElement("span", { key: "t", className: "os-eye-progress-track" }, fill);
    const text = makeElement("span", { key: "x", className: "os-eye-progress-text" }, frame.progress.text);
    progressEl = makeElement(
      "div",
      progressProps,
      track,
      text
    );
  }

  // the headline first, then one strip of figure tiles (showInHead), then the buttons:
  // the ones that act on the left, a rule, the switches; the INFIL button is the switch here, the amber
  // toggle stays on the folded bar
  const nextTag = makeElement("span", { key: "tag", className: "os-eye-callout-tag" }, "next step");
  const nextMain = makeElement("div", { key: "main", className: "os-eye-callout-main" }, frame.next.main);
  const nextSub = makeElement("div", { key: "sub", className: "os-eye-callout-sub" }, frame.next.sub);
  const nextProps = {
    key: "next",
    className: "os-eye-callout",
    style: { "--c-call": colorFor(frame.next.color) },
  };
  const nextEl = makeElement(
    "div",
    nextProps,
    nextTag,
    nextMain,
    nextSub
  );

  const headTiles = [...frame.chips, ...frame.hud.filter(showInHead)];
  const statsEl = makeElement("div", { key: "stats", className: "os-eye-chips" }, ...headTiles.map(chipEl));

  function buttonWithGap(button, i) {
    let gap = null;
    if (i > 0 && !actsNow(button) && actsNow(buttons[i - 1])) {
      gap = makeElement("span", { key: `gap:${button.key}`, className: "os-eye-btn-gap" });
    }
    let className = "os-eye-btn";
    if (button.arm) {
      className += " os-eye-btn-arm";
    }
    if (button.arm && /\?$/.test(button.label)) {
      className += " os-eye-btn-armed";
    }
    let colorKey = button.color;
    if (button.key === "infilAuto") {
      colorKey = "infil";
    }
    const props = {
      key: button.key,
      className: className,
      "data-key": button.key,
      title: button.title,
      style: { "--c-sec": colorFor(colorKey) },
      onClick: stopThen(() => callSafely(hooks.onPress, button.key)),
    };
    let text = button.label;
    if (button.status) {
      text = `${button.label} [${button.status}]`;
    }
    return [gap, makeElement("button", props, text)];
  }

  const buttonEls = buttons.map(buttonWithGap).flat();
  const buttonsEl = makeElement("div", { key: "btns", className: "os-eye-buttons" }, ...buttonEls);
  const headChildren = [titleBar, progressEl, nextEl, statsEl, buttonsEl];
  const head = makeElement("div", { key: "head", className: "os-eye-head" }, ...headChildren);

  // a card's group, or the first group when its group is gone
  function groupOfCard(card) {
    const group = frame.groups.find((each) => each.key === card.group);
    if (group) {
      return group;
    }
    return frame.groups[0];
  }

  function sidebarEntry(key, status, name, color, hint) {
    let className = "os-eye-nav";
    if (pane === key) {
      className += " os-eye-on";
    }
    if (status) {
      className += ` os-eye-st-${status}`;
    }
    const props = {
      key: `e-${key}`,
      "data-pane": key,
      title: hint,
      className: className,
      style: { "--c-item": color },
      onClick: () => {
        return callSafely(hooks.onPick, key);
      },
    };
    const dot = dotEl("d", status, hint);
    const nameEl = makeElement("span", { key: "n" }, name);
    return makeElement(
      "div",
      props,
      dot,
      nameEl
    );
  }

  // Status first: one tile a card, the whole swarm at a glance
  const side = [];
  side.push(sidebarEntry(
    "status",
    null,
    "Status",
    colorFor("info"),
    "SWARM STATUS: one tile a card"
  ));
  side.push(sidebarEntry(
    "overview",
    null,
    "Overview",
    colorFor("primarylight"),
    "THE BRAIN, BONEYARD"
  ));
  const overviewCards = frame.cards.filter((card) => card.group === "overview");
  for (const card of overviewCards) {
    const hint = `${card.title}\n${card.summary}`;
    side.push(sidebarEntry(
      card.key,
      card.status,
      ` ${card.short}`,
      colorFor("primarylight"),
      hint
    ));
  }
  const otherGroups = frame.groups.filter((group) => group.key !== "overview");
  for (const group of otherGroups) {
    const watch = group.cards.filter((card) => card.status === "warn" || card.status === "error").length;
    let groupClass = "os-eye-group";
    if (pane === `group:${group.key}`) {
      groupClass += " os-eye-on";
    }
    let watchText = "";
    if (watch) {
      watchText = ` · ${watch} to watch`;
    }
    const groupProps = {
      key: `g-${group.key}`,
      className: groupClass,
      "data-group": group.key,
      title: `every ${group.label} card${watchText}`,
      style: { "--c-group": colorFor(group.color) },
      onClick: () => {
        return callSafely(hooks.onPick, `group:${group.key}`);
      },
    };
    let watchEl = null;
    if (watch) {
      watchEl = makeElement("span", { key: "n", className: "os-eye-group-n", "data-watch": group.key }, String(watch));
    }
    side.push(makeElement(
      "div",
      groupProps,
      group.label,
      watchEl
    ));
    for (const card of group.cards) {
      const hint = `${card.title}\n${card.summary}`;
      side.push(sidebarEntry(
        card.key,
        card.status,
        card.short,
        colorFor(group.color),
        hint
      ));
    }
  }
  side.push(makeElement("div", { key: "g-end", className: "os-eye-group" }, " "));
  const everythingHint = "every card, one after another";
  side.push(sidebarEntry(
    "everything",
    null,
    "Everything",
    colorFor("primarylight"),
    everythingHint
  ));

  function cardHead(card) {
    const title = makeElement("span", { key: "t", className: "os-eye-card-title" }, card.title);
    let word = card.status;
    if (WORD[card.status]) {
      word = WORD[card.status];
    }
    const pill = makeElement("span", { key: "p", className: "os-eye-pill" }, word);
    const summary = makeElement("span", { key: "s", className: "os-eye-card-sum" }, card.summary);
    return makeElement(
      "div",
      { key: "head", className: "os-eye-card-head" },
      title,
      pill,
      summary
    );
  }

  // a divider line naming a page or a sub
  function ruleLine(label) {
    return { spans: [[`  ─ ${label} ─`, "disabled"]], rule: true };
  }

  // a page's lines; a page with subs gives each sub's lines under its rule
  function pageLines(page) {
    if (Array.isArray(page.subs) && page.subs.length) {
      return page.subs.flatMap((sub) => [ruleLine(sub.label), ...sub.lines]);
    }
    return page.lines;
  }

  function cardStyle(card, index) {
    return {
      "--c-sec": colorFor(groupOfCard(card).color),
      "--c-dot": colorFor(dotColor(card.status)),
      "--i": index,
    };
  }

  function cardElement(card, index, options = {}) {
    if (options.fold && isIdleCard(card)) {
      const idleProps = {
        key: `s-${card.key}`,
        className: "os-eye-card os-eye-card-idle",
        "data-card": card.key,
        "data-idle": "1",
        title: `${card.title}: ${card.summary} (click to open)`,
        onClick: () => {
          return callSafely(hooks.onPick, card.key);
        },
        style: cardStyle(card, index),
      };
      return makeElement("div", idleProps, cardHead(card));
    }
    let pages = null;
    if (Array.isArray(card.pages) && card.pages.length) {
      pages = card.pages;
    }
    let pageKey = "";
    if (pages) {
      const wantedPage = savedPages()[card.key];
      if (wantedPage && pages.some((page) => page.key === wantedPage)) {
        pageKey = wantedPage;
      } else {
        pageKey = pages[0].key;
      }
    }
    // a page with subs (CORP's INDUSTRY: one per division) picks a sub the same way, on its own key
    let shownPage = null;
    if (pages) {
      shownPage = pages.find((page) => page.key === pageKey);
    }
    let subs = null;
    if (shownPage && Array.isArray(shownPage.subs) && shownPage.subs.length && !options.all) {
      subs = shownPage.subs;
    }
    const subSlot = `${card.key}:${pageKey}`;
    let subKey = "";
    if (subs) {
      const wantedSub = savedPages()[subSlot];
      if (wantedSub && subs.some((sub) => sub.key === wantedSub)) {
        subKey = wantedSub;
      } else {
        subKey = subs[0].key;
      }
    }
    let lines;
    if (!pages) {
      lines = card.lines;
    } else if (options.all) {
      lines = pages.flatMap((page) => [ruleLine(page.label), ...pageLines(page)]);
    } else if (subs) {
      lines = subs.find((sub) => sub.key === subKey).lines;
    } else {
      lines = shownPage.lines;
    }
    const nav = [];
    if (pages && pages.length > 1 && !options.all) {
      pages.forEach((page, i) => {
        if (i) {
          nav.push(makeElement("span", { key: `sep${i}`, className: "os-eye-tab-sep" }, " · "));
        }
        let tabClass = "os-eye-tab";
        if (page.key === pageKey) {
          tabClass = "os-eye-tab os-eye-tab-on";
        }
        const tabProps = {
          key: `t-${page.key}`,
          className: tabClass,
          "data-page": page.key,
          title: `show ${page.label}`,
          onClick: () => {
            return callSafely(hooks.onUi, { page: { ...savedPages(), [card.key]: page.key } });
          },
        };
        nav.push(makeElement("span", tabProps, page.label));
      });
    }
    const subNav = [];
    if (subs) {
      subs.forEach((sub, i) => {
        if (i) {
          subNav.push(makeElement("span", { key: `ss${i}`, className: "os-eye-tab-sep" }, " · "));
        }
        let tabClass = "os-eye-tab";
        if (sub.key === subKey) {
          tabClass = "os-eye-tab os-eye-tab-on";
        }
        const tabProps = {
          key: `st-${sub.key}`,
          className: tabClass,
          "data-sub": sub.key,
          title: `show ${sub.label}`,
          onClick: () => {
            return callSafely(hooks.onUi, { page: { ...savedPages(), [subSlot]: sub.key } });
          },
        };
        subNav.push(makeElement("span", tabProps, sub.label));
      });
    }
    const headEl = cardHead(card);
    let navEl = null;
    if (nav.length) {
      navEl = makeElement("div", { key: "nav", className: "os-eye-card-nav" }, ...nav);
    }
    let subNavEl = null;
    if (subNav.length) {
      subNavEl = makeElement("div", { key: "subnav", className: "os-eye-card-nav" }, ...subNav);
    }
    // keyed on the tab (and sub-tab) shown: a switch remounts the body and its slide-in plays; a tick does not
    let bodyKey = `${pageKey}:${subKey}`;
    if (options.all) {
      bodyKey = "all";
    }
    const bodyChildren = cardBodyElements(lines, colorFor, (key) => callSafely(hooks.onPress, key));
    const bodyEl = makeElement("div", { key: `body:${bodyKey}`, className: "os-eye-card-body os-eye-page" }, ...bodyChildren);
    const cardProps = {
      key: `s-${card.key}`,
      className: "os-eye-card",
      "data-card": card.key,
      style: cardStyle(card, index),
    };
    return makeElement(
      "div",
      cardProps,
      headEl,
      navEl,
      subNavEl,
      bodyEl
    );
  }

  function statusBoard() {
    let boardDot = "success";
    let watchText = "";
    if (frame.need) {
      boardDot = "warning";
      watchText = ` · ${frame.need} to watch`;
    }
    const title = makeElement("span", { key: "t", className: "os-eye-card-title" }, "SWARM STATUS :: EVERY CARD");
    const summary = makeElement("span", { key: "s", className: "os-eye-card-sum" }, `${frame.cards.length} cards${watchText}`);
    const boardHead = makeElement(
      "div",
      { key: "head", className: "os-eye-card-head" },
      title,
      summary
    );
    const tileCards = frame.cards.filter((card) => card.group !== "overview");
    const tiles = tileCards.map((card) => {
      const tileProps = {
        key: `b-${card.key}`,
        className: `os-eye-tile os-eye-st-${card.status}`,
        "data-pane": card.key,
        title: `${card.title}\n${card.summary}`,
        style: {
          "--c-dot": colorFor(dotColor(card.status)),
          "--c-item": colorFor(groupOfCard(card).color),
        },
        onClick: () => {
          return callSafely(hooks.onPick, card.key);
        },
      };
      const name = makeElement("span", { className: "os-eye-tile-name" }, card.short);
      const summaryEl = makeElement("span", { className: "os-eye-tile-sum" }, card.summary);
      return makeElement(
        "div",
        tileProps,
        name,
        summaryEl
      );
    });
    const tilesEl = makeElement("div", { key: "board", className: "os-eye-board" }, ...tiles);
    const boardProps = {
      key: "s-status",
      className: "os-eye-card",
      style: { "--c-sec": colorFor("info"), "--c-dot": colorFor(boardDot) },
    };
    return makeElement(
      "div",
      boardProps,
      boardHead,
      tilesEl
    );
  }

  // in a list pane the idle cards fold and sink below the live ones
  function listCards(cards, options = {}) {
    const liveCards = cards.filter((card) => !isIdleCard(card));
    const idleCards = cards.filter(isIdleCard);
    const ordered = [...liveCards, ...idleCards];
    return ordered.map((card, i) => cardElement(card, i, { ...options, fold: true }));
  }

  let body;
  if (pane === "overview") {
    body = listCards(frame.cards.filter((card) => card.group === "overview"));
  } else if (pane === "status") {
    body = [statusBoard()];
  } else if (pane === "everything") {
    body = listCards(frame.cards, { all: true });
  } else if (pane.startsWith("group:")) {
    body = listCards(frame.cards.filter((card) => `group:${card.group}` === pane));
  } else {
    body = frame.cards.filter((card) => card.key === pane).map((card) => cardElement(card, 0));
  }
  const sideEl = makeElement("div", { key: "side", className: "os-eye-side", "data-eye": "sidebar" }, ...side);
  const detailEl = makeElement("div", { key: `detail-${pane}`, className: "os-eye-detail", "data-eye": "detail" }, ...body);
  const panes = makeElement(
    "div",
    { key: "panes", className: "os-eye-panes" },
    sideEl,
    detailEl
  );
  return makeElement(
    "div",
    { className: "os-eye os-eye-open", style: rootStyle },
    styleEl,
    head,
    panes
  );
}

/**
 * Render the frame into the dock's React root (el.osEyeRoot, dock.js). Re-renders only when
 * what shows changes; React keeps the DOM, the scroll and a chart's hover. True when it rendered.
 */
export function paint(el, frame, buttons, ui, hooks, font) {
  const shown = [
    ui,
    frame.bar,
    frame.hud,
    frame.chips,
    frame.next,
    frame.cards,
    buttons,
    frame.title,
    frame.tagline,
    frame.progress,
    frame.winReady,
    frame.banner,
  ];
  const key = JSON.stringify(shown);
  if (el.osEyeKey === key) {
    return false;
  }
  el.osEyeKey = key;
  el.osEyeRoot.render(buildEyeElement(
    frame,
    buttons,
    ui,
    hooks,
    font
  ));
  return true;
}
