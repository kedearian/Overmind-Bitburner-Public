// core/fmt.js: the one formatter. Pure, imports nothing, 0 GB.
// Values print the same everywhere and carry no spaces:
// money `$1.23b`, hours `4.91h`, durations `1h02m` `3m05s` `12.4s`, `12.3%`.
// null, undefined and NaN print "?" (unknown), never 0.

const SUFFIX = ["", "k", "m", "b", "t", "q", "Q", "s", "S", "o", "n"];

/** True for null, undefined, NaN and anything that is not a number. */
function isUnknown(value) {
  if (value === null || value === undefined) {
    return true;
  }
  if (typeof value !== "number") {
    return true;
  }
  return Number.isNaN(value);
}

/** Trim a fixed-point string: 1.50 -> 1.5, 2.00 -> 2. */
function trimZeros(text) {
  if (!text.includes(".")) {
    return text;
  }
  const noZeros = text.replace(/0+$/, "");
  return noZeros.replace(/\.$/, "");
}

/** A number as two digits: 5 -> "05". */
function twoDigits(number) {
  return String(number).padStart(2, "0");
}

/** 1234 -> 1.23k; below 1000 up to 2 decimals. */
export function formatNumber(value, digits = 2) {
  if (isUnknown(value)) {
    return "?";
  }
  if (!Number.isFinite(value)) {
    if (value > 0) {
      return "inf";
    }
    return "-inf";
  }
  let sign = "";
  if (value < 0) {
    sign = "-";
  }
  let amount = Math.abs(value);
  let suffixIndex = 0;
  const limit = 1000 - 0.5 * 10 ** -digits; // the least value that rounds to 1000 at `digits`
  while (amount >= limit && suffixIndex < SUFFIX.length - 1) {
    amount /= 1000;
    suffixIndex += 1;
  }
  if (amount >= 1000) {
    return sign + Math.abs(value).toExponential(digits); // past the last suffix: 3.95e+83
  }
  return sign + trimZeros(amount.toFixed(digits)) + SUFFIX[suffixIndex];
}

/** Dollars: $1.23b, -$5k. */
export function formatMoney(value) {
  if (isUnknown(value)) {
    return "?";
  }
  if (value < 0) {
    return `-$${formatNumber(-value)}`;
  }
  return `$${formatNumber(value)}`;
}

/** Hours from hours: 4.91h. */
export function formatHours(hourCount) {
  if (isUnknown(hourCount)) {
    return "?";
  }
  if (!Number.isFinite(hourCount)) {
    if (hourCount > 0) {
      return "inf";
    }
    return "-inf";
  }
  return `${Math.round(hourCount * 100) / 100}h`;
}

/** Milliseconds as 2d03h, 1h02m, 3m05s, 12.4s, 250ms. */
export function formatDuration(ms) {
  if (isUnknown(ms)) {
    return "?";
  }
  if (!Number.isFinite(ms)) {
    return "inf";
  }
  let sign = "";
  if (ms < 0) {
    sign = "-";
  }
  const absMs = Math.abs(ms);
  if (absMs < 1000) {
    return `${sign}${Math.round(absMs)}ms`;
  }
  const seconds = Math.round(absMs / 100) / 10; // seconds to one decimal, as printed
  if (seconds < 60) {
    return `${sign}${trimZeros(seconds.toFixed(1))}s`;
  }
  const totalSeconds = Math.round(absMs / 1000);
  const days = Math.floor(totalSeconds / 86400);
  const hourPart = Math.floor((totalSeconds % 86400) / 3600);
  const minutePart = Math.floor((totalSeconds % 3600) / 60);
  const secondPart = totalSeconds % 60;
  if (days > 0) {
    return `${sign}${days}d${twoDigits(hourPart)}h`;
  }
  if (hourPart > 0) {
    return `${sign}${hourPart}h${twoDigits(minutePart)}m`;
  }
  return `${sign}${minutePart}m${twoDigits(secondPart)}s`;
}

/**
 * Deep "near enough": numbers within `tol` of each other relative to the larger (0 matches only 0), everything else
 * strictly equal, objects and arrays key by key. brain/lobes.js setOrder uses it, so an order whose grants and prices
 * drift a hair each pass counts as the same order.
 */
export function nearlyEqual(first, second, tol = 0.05) {
  if (first === second) {
    return true;
  }
  if (typeof first === "number" && typeof second === "number") {
    if (!Number.isFinite(first) || !Number.isFinite(second)) {
      return false;
    }
    return Math.abs(first - second) <= tol * Math.max(Math.abs(first), Math.abs(second));
  }
  if (!first || !second) {
    return false;
  }
  if (typeof first !== "object" || typeof second !== "object") {
    return false;
  }
  if (Array.isArray(first) !== Array.isArray(second)) {
    return false;
  }
  const firstKeys = Object.keys(first);
  if (firstKeys.length !== Object.keys(second).length) {
    return false;
  }
  for (const key of firstKeys) {
    if (!(key in second)) {
      return false;
    }
    let same;
    if (isClockField(key, first[key]) || isClockField(key, second[key])) {
      same = first[key] === second[key];
    } else {
      same = nearlyEqual(first[key], second[key], tol);
    }
    if (!same) {
      return false;
    }
  }
  return true;
}

/** An epoch-ms field (a name that is at, touch or since, or ends in At; a value past 1e11): 5% of a clock is years, so a moved deadline compares exactly. */
export function isClockField(key, value) {
  if (typeof value !== "number") {
    return false;
  }
  if (!(value > 1e11)) {
    return false;
  }
  return /(^at|At|^touch|^since)$/.test(key);
}

/** A fraction as a percent: 0.123 -> 12.3%. */
export function formatPercent(fraction, digits = 1) {
  if (isUnknown(fraction)) {
    return "?";
  }
  if (!Number.isFinite(fraction)) {
    if (fraction > 0) {
      return "inf";
    }
    return "-inf";
  }
  return `${trimZeros((fraction * 100).toFixed(digits))}%`;
}
