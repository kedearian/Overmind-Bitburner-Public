// plan/solve/code.js: the bit, string and grid half of the contract solvers.
// plan/solve/math.js keys them by type; each takes the contract's data, returns the answer.
// Gotchas: Hamming and RLE are ported from the game source byte for byte (the checker wants
// its exact layout, not any valid one); LZ encode is the game's own DP and draws Math.random
// on ties like the game does; square root rounds, never floors.
// Pure, 0 GB. No local named after an ns call.

// Extended Hamming, game layout: data bits MSB first, parity bits reversed, overall bit last.
export function hammingEncode(number) {
  const encoded = [0];
  const dataBits = number
    .toString(2)
    .split("")
    .reverse()
    .map(Number);
  let remaining = dataBits.length;
  for (let i = 1; remaining > 0; i++) {
    // (i & (i - 1)) is 0 only when i is a power of two, which holds a parity bit
    if ((i & (i - 1)) !== 0) {
      remaining--;
      encoded[i] = dataBits[remaining];
    } else {
      encoded[i] = 0;
    }
  }
  let parity = 0;
  for (let i = 0; i < encoded.length; i++) {
    if (encoded[i]) {
      parity ^= i;
    }
  }
  const parityBits = parity
    .toString(2)
    .split("")
    .reverse()
    .map(Number);
  for (let i = 0; i < parityBits.length; i++) {
    if (parityBits[i]) {
      encoded[2 ** i] = 1;
    } else {
      encoded[2 ** i] = 0;
    }
  }
  let setBitCount = 0;
  for (let i = 0; i < encoded.length; i++) {
    if (encoded[i]) {
      setBitCount++;
    }
  }
  if (setBitCount % 2 === 0) {
    encoded[0] = 0;
  } else {
    encoded[0] = 1;
  }
  return encoded.join("");
}

// Extended Hamming code decode, correcting the single flipped bit the contract may have introduced.
export function hammingDecode(encoded) {
  let errorPosition = 0;
  const bits = [];
  for (let i = 0; i < encoded.length; i++) {
    const bit = parseInt(encoded[i], 10);
    bits[i] = bit;
    if (bit) {
      errorPosition ^= i;
    }
  }
  if (errorPosition) {
    if (bits[errorPosition]) {
      bits[errorPosition] = 0;
    } else {
      bits[errorPosition] = 1;
    }
  }
  let dataBits = "";
  for (let i = 1; i < bits.length; i++) {
    if ((i & (i - 1)) !== 0) {
      dataBits += bits[i]; // not a power of two, so not a parity bit
    }
  }
  return parseInt(dataBits, 2);
}

// Any valid 2-coloring, or [] when the graph is not bipartite. Breadth-first per part.
export function twoColorGraph(vertexCount, edges) {
  const adjacency = Array.from({ length: vertexCount }, () => []);
  for (const [first, second] of edges) {
    adjacency[first].push(second);
    adjacency[second].push(first);
  }
  const color = new Array(vertexCount).fill(-1);
  for (let start = 0; start < vertexCount; start++) {
    if (color[start] !== -1) {
      continue;
    }
    color[start] = 0;
    const queue = [start];
    for (let head = 0; head < queue.length; head++) {
      const vertex = queue[head];
      for (const neighbour of adjacency[vertex]) {
        if (color[neighbour] === -1) {
          if (color[vertex] === 0) {
            color[neighbour] = 1;
          } else {
            color[neighbour] = 0;
          }
          queue.push(neighbour);
        } else if (color[neighbour] === color[vertex]) {
          return [];
        }
      }
    }
  }
  return color;
}

// Run-length encode, ported from the game source.
export function rleEncode(plain) {
  if (plain.length === 0) {
    return "";
  }
  let output = "";
  let count = 1;
  for (let i = 1; i < plain.length; i++) {
    if (count < 9 && plain[i] === plain[i - 1]) {
      count++;
      continue;
    }
    output += String(count) + plain[i - 1];
    count = 1;
  }
  output += String(count) + plain[plain.length - 1];
  return output;
}

// LZ decode. The format is fully determined by its own chunk headers, so this is exact.
export function lzDecode(compressed) {
  let plain = "";
  for (let i = 0; i < compressed.length; ) {
    const literalLength = compressed.charCodeAt(i) - 0x30;
    if (literalLength < 0 || literalLength > 9 || i + 1 + literalLength > compressed.length) {
      return null;
    }
    plain += compressed.substring(i + 1, i + 1 + literalLength);
    i += 1 + literalLength;
    if (i >= compressed.length) {
      break;
    }
    const backLength = compressed.charCodeAt(i) - 0x30;
    if (backLength < 0 || backLength > 9) {
      return null;
    }
    if (backLength === 0) {
      i += 1;
      continue;
    }
    if (i + 1 >= compressed.length) {
      return null;
    }
    const backOffset = compressed.charCodeAt(i + 1) - 0x30;
    if (backOffset < 1 || backOffset > 9 || backOffset > plain.length) {
      return null;
    }
    for (let j = 0; j < backLength; j++) {
      plain += plain[plain.length - backOffset];
    }
    i += 2;
  }
  return plain;
}

// Stores the candidate in state[offset][length] when it is shorter; a tie is a coin flip.
function keepShortest(state, offset, length, candidate) {
  const current = state[offset][length];
  if (current === null || candidate.length < current.length) {
    state[offset][length] = candidate;
  } else if (candidate.length === current.length && Math.random() < 0.5) {
    state[offset][length] = candidate;
  }
}

// LZ compress to minimum length: the game's DP, best encoding per (offset, chunk length).
export function lzEncode(plain) {
  let currentState = Array.from({ length: 10 }, () => new Array(10).fill(null));
  let nextState = Array.from({ length: 10 }, () => new Array(10).fill(null));
  currentState[0][1] = "";
  for (let i = 1; i < plain.length; i++) {
    for (const row of nextState) {
      row.fill(null);
    }
    const character = plain[i];
    // Extend or close out a literal chunk.
    for (let length = 1; length <= 9; length++) {
      const built = currentState[0][length];
      if (built === null) {
        continue;
      }
      if (length < 9) {
        keepShortest(
          nextState,
          0,
          length + 1,
          built,
        );
      } else {
        keepShortest(
          nextState,
          0,
          1,
          built + "9" + plain.substring(i - 9, i) + "0",
        );
      }
      for (let offset = 1; offset <= Math.min(9, i); offset++) {
        if (plain[i - offset] === character) {
          keepShortest(
            nextState,
            offset,
            1,
            built + String(length) + plain.substring(i - length, i),
          );
        }
      }
    }
    // Extend or close out a backreference chunk.
    for (let offset = 1; offset <= 9; offset++) {
      for (let length = 1; length <= 9; length++) {
        const built = currentState[offset][length];
        if (built === null) {
          continue;
        }
        if (plain[i - offset] === character) {
          if (length < 9) {
            keepShortest(
              nextState,
              offset,
              length + 1,
              built,
            );
          } else {
            keepShortest(
              nextState,
              offset,
              1,
              built + "9" + String(offset) + "0",
            );
          }
        }
        keepShortest(
          nextState,
          0,
          1,
          built + String(length) + String(offset),
        );
        for (let newOffset = 1; newOffset <= Math.min(9, i); newOffset++) {
          if (plain[i - newOffset] === character) {
            keepShortest(
              nextState,
              newOffset,
              1,
              built + String(length) + String(offset) + "0",
            );
          }
        }
      }
    }
    // Swap the two tables so the next step reads what this step wrote.
    const finishedState = nextState;
    nextState = currentState;
    currentState = finishedState;
  }
  let result = null;
  function consider(candidate) {
    if (result === null || candidate.length < result.length) {
      result = candidate;
    } else if (candidate.length === result.length && Math.random() < 0.5) {
      result = candidate;
    }
  }
  for (let length = 1; length <= 9; length++) {
    const built = currentState[0][length];
    if (built !== null) {
      consider(built + String(length) + plain.substring(plain.length - length));
    }
  }
  for (let offset = 1; offset <= 9; offset++) {
    for (let length = 1; length <= 9; length++) {
      const built = currentState[offset][length];
      if (built !== null) {
        consider(built + String(length) + String(offset));
      }
    }
  }
  if (result === null) {
    return "";
  }
  return result;
}

export function caesarCipher(text, shift) {
  function shiftLetter(character) {
    if (character === " ") {
      return character;
    }
    return String.fromCharCode(((character.charCodeAt(0) - 65 - shift + 26) % 26) + 65);
  }
  return [...text].map(shiftLetter).join("");
}

export function vigenereCipher(text, key) {
  function shiftLetter(character, index) {
    if (character === " ") {
      return character;
    }
    return String.fromCharCode(((character.charCodeAt(0) - 2 * 65 + key.charCodeAt(index % key.length)) % 26) + 65);
  }
  return [...text].map(shiftLetter).join("");
}

// Floor of the integer square root of a non-negative BigInt, by Newton's method.
function bigIntSqrtFloor(value) {
  if (value < 2n) {
    return value;
  }
  const bitLength = value.toString(2).length;
  let guess = 2n ** BigInt(Math.ceil(bitLength / 2));
  for (;;) {
    const nextGuess = (guess + value / guess) / 2n;
    if (nextGuess >= guess) {
      return guess;
    }
    guess = nextGuess;
  }
}

// The square root of a BigInt, rounded to the nearest integer rather than floored.
export function roundedBigIntSqrt(value) {
  const floorRoot = bigIntSqrtFloor(value);
  if (value - floorRoot * floorRoot <= floorRoot) {
    return floorRoot;
  }
  return floorRoot + 1n;
}

export function countPrimesInRange(low, high) {
  const lowest = Math.max(2, low);
  if (lowest > high) {
    return 0;
  }
  const sieve = new Uint8Array(high + 1); // 1 marks composite
  for (let i = 2; i * i <= high; i++) {
    if (!sieve[i]) {
      for (let j = i * i; j <= high; j += i) {
        sieve[j] = 1;
      }
    }
  }
  let count = 0;
  for (let i = lowest; i <= high; i++) {
    if (!sieve[i]) {
      count++;
    }
  }
  return count;
}

// Corners of the largest all-zero rectangle: zero-run heights per column, each row a histogram.
export function largestZeroRectangle(grid) {
  const rowCount = grid.length;
  const columnCount = grid[0].length;
  const heights = Array.from({ length: rowCount }, () => new Array(columnCount).fill(0));
  for (let column = 0; column < columnCount; column++) {
    let zeroRun = 0;
    for (let rowIndex = 0; rowIndex < rowCount; rowIndex++) {
      if (grid[rowIndex][column] === 0) {
        zeroRun = zeroRun + 1;
      } else {
        zeroRun = 0;
      }
      heights[rowIndex][column] = zeroRun;
    }
  }
  let bestArea = 0;
  let bestTop = 0;
  let bestLeft = 0;
  let bestBottom = 0;
  let bestRight = 0;
  for (let rowIndex = 0; rowIndex < rowCount; rowIndex++) {
    const row = heights[rowIndex];
    for (let column = 0; column < columnCount; column++) {
      const height = row[column];
      if (height === 0) {
        continue;
      }
      let left = column;
      while (left - 1 >= 0 && row[left - 1] >= height) {
        left--;
      }
      let right = column;
      while (right + 1 < columnCount && row[right + 1] >= height) {
        right++;
      }
      const area = (right - left + 1) * height;
      if (area > bestArea) {
        bestArea = area;
        bestLeft = left;
        bestRight = right;
        bestTop = rowIndex - height + 1;
        bestBottom = rowIndex;
      }
    }
  }
  return [
    [bestTop, bestLeft],
    [bestBottom, bestRight],
  ];
}
