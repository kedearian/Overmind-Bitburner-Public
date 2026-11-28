// lobe/eye/widgets.js: the Eye's React pieces (meter, the HACKING RAM bar):
// one card line -> one element. 0 GB.
// Meters and RAM bars are CSS elements, not text glyphs. Lines stay plain data in pages.js; only this file knows React.
// Gotchas: React comes from the game (globalThis.React), read at call time so tests can fake it. No ns anywhere:
// React runs these outside the script. Colours are CSS vars set by paint.js.

/** Make one React element (React.createElement). */
export function makeElement(...args) {
  return globalThis.React.createElement(...args);
}

/** A colour faded to `percent` percent over transparent. */
export function fadeColor(color, percent) {
  return `color-mix(in srgb, ${color} ${percent}%, transparent)`;
}

/**
 * A meter: the label cell, then a cell with the rounded track in the faded colour, the fill and the figures. Two grid
 * cells (paint.js card body); the fill is keyed on its width so React keeps the element and CSS eases the change.
 */
export function meterElements(key, label, frac, color, text, title) {
  const known = typeof frac === "number" && Number.isFinite(frac);
  let fillWidth = 0;
  if (known) {
    fillWidth = (frac * 100).toFixed(1);
  }
  return [
    makeElement("span", { key: `${key}k`, className: "os-eye-meter-label", title }, label), " ",
    makeElement("div", { key, className: "os-eye-meter", title },
      makeElement("span", { className: "os-eye-track", style: { background: fadeColor(color, 18) } },
        makeElement("span", { className: "os-eye-fill", style: { width: `${fillWidth}%`, background: color, color } })),
      makeElement("span", { className: "os-eye-meter-text", style: { color } }, text)),
  ];
}

/** One RAM bar segment: its width is its share of the sum; free RAM is drawn faded. */
function segmentEl(segment, sum, colorOf) {
  const flex = `${(segment.ramGigabytes / Math.max(sum, 1e-9)).toFixed(4)} 1 0`;
  let background;
  if (segment.key === "free") {
    background = fadeColor(colorOf(segment.color), 30);
  } else {
    background = colorOf(segment.color);
  }
  let meaning = segment.meaning;
  if (!meaning) {
    meaning = "";
  }
  return makeElement("div", {
    key: segment.key,
    className: "os-eye-ram-seg",
    "data-seg": segment.key,
    title: `${segment.key}: ${meaning}`,
    style: { flex, background },
  });
}

/** The HACKING RAM bar: one flex segment a slice, in its colour, then the total. */
export function ramBarElement(key, segments, total, title, colorOf) {
  let sum = 0;
  for (let i = 0; i < segments.length; i++) {
    if (!(i in segments)) {
      continue;
    }
    if (segments[i].ramGigabytes > 0) {
      sum = sum + segments[i].ramGigabytes;
    }
  }
  const shown = segments.filter((segment) => segment.ramGigabytes > 0);
  return makeElement("div", { key, className: "os-eye-ram-row", title },
    makeElement("div", { className: "os-eye-ram" },
      ...shown.map((segment) => segmentEl(segment, sum, colorOf))),
    makeElement("span", { className: "os-eye-legend-total" }, total));
}

/** One value segment of a kv line: a choice tab when it has a press key, else plain coloured text. */
function valueSpan(segment, j, colorOf, onPress) {
  const [text, color, press, on] = segment;
  if (press) {
    let className = "os-eye-tab";
    if (on) {
      className = "os-eye-tab os-eye-tab-on";
    }
    return makeElement("span", {
      key: j,
      className,
      "data-key": press,
      onClick: () => {
        if (onPress) {
          return onPress(press);
        }
        return onPress;
      },
    }, text);
  }
  return makeElement("span", { key: j, style: { color: colorOf(color) } }, text);
}

/** One span of a prose or hero line; a hero line's first span is the big figure. */
function proseSpan(segment, j, hero, colorOf) {
  const [text, color] = segment;
  let className = undefined;
  if (hero && j === 0) {
    className = "os-eye-hero-pct";
  }
  return makeElement("span", { key: j, className, style: { color: colorOf(color) } }, text);
}

/**
 * One card line -> its grid children (paint.js card body: label column | content column). A kv or meter line is
 * a label cell and a content cell; a RAM bar, hero or prose line spans both. colorOf = theme key -> colour.
 * A kv segment [text, colour, key, on] with a key is a choice: a click calls onPress(key), on = the current one.
 */
export function lineElements(line, lineIndex, colorOf, onPress) {
  const key = `l${lineIndex}`;
  if (!line || typeof line !== "object") {
    let plain = line;
    if (plain === null || plain === undefined) {
      plain = "";
    }
    return [makeElement("div", { key, className: "os-eye-line os-eye-span" }, String(plain))];
  }
  let spans = [];
  if (Array.isArray(line.spans)) {
    spans = line.spans;
  }
  if (line.meter) {
    let label = "";
    if (spans[0]) {
      label = spans[0][0].trim();
    }
    const meterColor = colorOf(line.meter.color);
    let text = "";
    if (spans[1]) {
      text = spans[1][0];
    }
    return meterElements(
      key,
      label,
      line.meter.fillFraction,
      meterColor,
      text,
      line.tip
    );
  }
  if (line.ram) {
    const ramText = spans.map((span) => span[0]).join("");
    return [makeElement("div", { key, className: "os-eye-span" }, ramBarElement(
      "ram",
      line.ram,
      ramText,
      line.tip,
      colorOf
    ))];
  }
  if (line.isLabelValue && spans.length) {
    // the bare " " and "\n" are whitespace text between grid cells: no grid item, but the text reads "label value"
    return [
      makeElement("span", { key: `${key}k`, className: "os-eye-k", title: line.tip }, spans[0][0].trim()), " ",
      makeElement("span", { key: `${key}v`, className: "os-eye-v", title: line.tip },
        ...spans.slice(1).map((segment, j) => valueSpan(segment, j, colorOf, onPress))), "\n",
    ];
  }
  let lineClass = "os-eye-line os-eye-span";
  if (line.hero) {
    lineClass = "os-eye-hero os-eye-span";
  }
  return [makeElement("div", { key, className: lineClass, title: line.tip },
    ...spans.map((segment, j) => proseSpan(segment, j, line.hero, colorOf)))];
}
