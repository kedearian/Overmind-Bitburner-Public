// core/helpers.js: small value helpers shared by the home-side scripts. Pure, imports nothing, 0 GB.

/** True for a number that is not NaN or an infinity. */
export function isFiniteNumber(value) {
  return typeof value === "number" && Number.isFinite(value);
}

/** The value when it is a finite number, else the fallback (0 when no fallback is given). */
export function finiteNumberOr(value, fallback = 0) {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }
  return fallback;
}

/** The value when it is a finite number, else the fallback (null when no fallback is given). */
export function finiteOrNull(value, fallback = null) {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }
  return fallback;
}

/** The value when it is a finite number, else the fallback as given. */
export function finiteOrFallback(value, fallback) {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }
  return fallback;
}

/** The value as a number; 0 when that number is 0 or NaN. */
export function numberOrZero(value) {
  const number = Number(value);
  if (number) {
    return number;
  }
  return 0;
}

/** The value as a number; 1 when that number is 0 or NaN. */
export function numberOrOne(value) {
  const number = Number(value);
  if (number) {
    return number;
  }
  return 1;
}

/** The value as a number; the fallback when that number is 0 or NaN. */
export function numberOrIfFalsy(value, fallback) {
  const number = Number(value);
  if (number) {
    return number;
  }
  return fallback;
}

/** The value when it is truthy, else the fallback. */
export function valueOrIfFalsy(value, fallback) {
  if (value) {
    return value;
  }
  return fallback;
}

/** The value unless it is null or undefined, else the fallback. */
export function valueOrIfMissing(value, fallback) {
  if (value === null || value === undefined) {
    return fallback;
  }
  return value;
}

/** The value when it is truthy, else 0. */
export function zeroIfFalsy(value) {
  if (value) {
    return value;
  }
  return 0;
}

/** The value when it is truthy, else an empty object. */
export function objectOrEmptyIfFalsy(value) {
  if (value) {
    return value;
  }
  return {};
}

/** The value as a string when it is truthy, else "". */
export function textOrEmptyIfFalsy(value) {
  if (value) {
    return String(value);
  }
  return "";
}

/** object[key] when the object is truthy, else the object itself. */
export function fieldIfTruthy(object, key) {
  if (object) {
    return object[key];
  }
  return object;
}

/** An error's message as a string, or the error itself as a string. */
export function errorText(err) {
  if (err && err.message) {
    return String(err.message);
  }
  return String(err);
}

/** An error's message when it has one, else the error itself (not turned into a string). */
export function messageOrError(err) {
  if (err && err.message) {
    return err.message;
  }
  return err;
}

/** The value when it is truthy, else a new empty list. */
export function listOrEmptyIfFalsy(value) {
  if (value) {
    return value;
  }
  return [];
}

/** The value when it is an array, else a new empty list. */
export function arrayOrEmpty(value) {
  if (Array.isArray(value)) {
    return value;
  }
  return [];
}

/** object[key], an empty object read in place of a falsy object. */
export function fieldOfOrEmpty(object, key) {
  if (!object) {
    const empty = {};
    return empty[key];
  }
  return object[key];
}

/** Number(object[key]) when the object exists; the fallback when the object is missing or the number is 0 or NaN. */
export function fieldNumberOrIfFalsy(object, key, fallback) {
  if (!object) {
    return fallback;
  }
  return numberOrIfFalsy(object[key], fallback);
}

/** Wall-clock milliseconds: performance.now where it exists, else Date.now. */
export function wallClock() {
  if (typeof performance !== "undefined" && performance && typeof performance.now === "function") {
    return performance.now();
  }
  return Date.now();
}
