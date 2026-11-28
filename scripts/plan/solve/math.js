// plan/solve/math.js: the contract solver table and the number half of the solvers.
// solverFor(type) hands drone/solve.js one function per contract type, keyed by the game's
// CodingContractName string values (Enums.ts); buildSolvers(names) takes ns.enums too.
// Every solver is fuzzed against the game's own generators (tools/test-solver.mjs).
// Gotchas: sanitize and math expressions are the game's exhaustive searches (the checker counts
// results); no local named after an ns call (run, hack, share): the RAM walk would bill it.
// Pure, 0 GB.

import {
  hammingEncode,
  hammingDecode,
  twoColorGraph,
  rleEncode,
  lzDecode,
  lzEncode,
  caesarCipher,
  vigenereCipher,
  roundedBigIntSqrt,
  countPrimesInRange,
  largestZeroRectangle,
} from "/plan/solve/code.js";
import { largestPrimeFactor } from "/plan/dnet/solve-data.js";

// src/CodingContract/Enums.ts: the one place a type name is typed out.
export const CONTRACT = {
  FindLargestPrimeFactor: "Find Largest Prime Factor",
  SubarrayWithMaximumSum: "Subarray with Maximum Sum",
  TotalWaysToSum: "Total Ways to Sum",
  TotalWaysToSumII: "Total Ways to Sum II",
  SpiralizeMatrix: "Spiralize Matrix",
  ArrayJumpingGame: "Array Jumping Game",
  ArrayJumpingGameII: "Array Jumping Game II",
  MergeOverlappingIntervals: "Merge Overlapping Intervals",
  GenerateIPAddresses: "Generate IP Addresses",
  AlgorithmicStockTraderI: "Algorithmic Stock Trader I",
  AlgorithmicStockTraderII: "Algorithmic Stock Trader II",
  AlgorithmicStockTraderIII: "Algorithmic Stock Trader III",
  AlgorithmicStockTraderIV: "Algorithmic Stock Trader IV",
  MinimumPathSumInATriangle: "Minimum Path Sum in a Triangle",
  UniquePathsInAGridI: "Unique Paths in a Grid I",
  UniquePathsInAGridII: "Unique Paths in a Grid II",
  ShortestPathInAGrid: "Shortest Path in a Grid",
  SanitizeParenthesesInExpression: "Sanitize Parentheses in Expression",
  FindAllValidMathExpressions: "Find All Valid Math Expressions",
  HammingCodesIntegerToEncodedBinary: "HammingCodes: Integer to Encoded Binary",
  HammingCodesEncodedBinaryToInteger: "HammingCodes: Encoded Binary to Integer",
  Proper2ColoringOfAGraph: "Proper 2-Coloring of a Graph",
  CompressionIRLECompression: "Compression I: RLE Compression",
  CompressionIILZDecompression: "Compression II: LZ Decompression",
  CompressionIIILZCompression: "Compression III: LZ Compression",
  EncryptionICaesarCipher: "Encryption I: Caesar Cipher",
  EncryptionIIVigenereCipher: "Encryption II: Vigenère Cipher",
  SquareRoot: "Square Root",
  TotalPrimesInRange: "Total Number of Primes",
  LargestRectangleInAMatrix: "Largest Rectangle in a Matrix",
};

// Wraps a two-argument solver so it takes the contract's two-part data array.
function spreadTwo(solver) {
  return function (data) {
    return solver(data[0], data[1]);
  };
}

// LZ decode answers "" when the data cannot be decoded.
function solveLzDecompression(data) {
  const plain = lzDecode(data);
  if (plain === null || plain === undefined) {
    return "";
  }
  return plain;
}

function solveSquareRoot(data) {
  return roundedBigIntSqrt(data).toString();
}

// Enum key -> solver.
const SOLVE = {
  FindLargestPrimeFactor: largestPrimeFactor,
  SubarrayWithMaximumSum: maxSubarraySum,
  TotalWaysToSum: totalWaysToSum,
  TotalWaysToSumII: spreadTwo(totalWaysToSumWithSet),
  SpiralizeMatrix: spiralOrder,
  ArrayJumpingGame: canReachEnd,
  ArrayJumpingGameII: minJumpsToEnd,
  MergeOverlappingIntervals: mergeIntervals,
  GenerateIPAddresses: generateIpAddresses,
  AlgorithmicStockTraderI: maxProfitOneTransaction,
  AlgorithmicStockTraderII: maxProfitUnlimitedTransactions,
  AlgorithmicStockTraderIII: maxProfitTwoTransactions,
  AlgorithmicStockTraderIV: spreadTwo(maxProfitKTransactions),
  MinimumPathSumInATriangle: minTrianglePathSum,
  UniquePathsInAGridI: spreadTwo(uniquePathsNoObstacles),
  UniquePathsInAGridII: uniquePathsWithObstacles,
  ShortestPathInAGrid: shortestGridPath,
  SanitizeParenthesesInExpression: sanitizeParentheses,
  FindAllValidMathExpressions: spreadTwo(findAllValidMathExpressions),
  HammingCodesIntegerToEncodedBinary: hammingEncode,
  HammingCodesEncodedBinaryToInteger: hammingDecode,
  Proper2ColoringOfAGraph: spreadTwo(twoColorGraph),
  CompressionIRLECompression: rleEncode,
  CompressionIILZDecompression: solveLzDecompression,
  CompressionIIILZCompression: lzEncode,
  EncryptionICaesarCipher: spreadTwo(caesarCipher),
  EncryptionIIVigenereCipher: spreadTwo(vigenereCipher),
  SquareRoot: solveSquareRoot,
  TotalPrimesInRange: spreadTwo(countPrimesInRange),
  LargestRectangleInAMatrix: largestZeroRectangle,
};

/** {typeName: (data) => answer} keyed by `names` (CONTRACT or ns.enums.CodingContractName). */
export function buildSolvers(names = CONTRACT) {
  // Object.fromEntries makes an own key for every name, even "__proto__"
  const pairs = [];
  for (const enumKey of Object.keys(SOLVE)) {
    pairs.push([names[enumKey], SOLVE[enumKey]]);
  }
  return Object.fromEntries(pairs);
}

const TABLE = buildSolvers();

/** The solver for a contract type string, or null: an unknown type is skipped, never guessed. */
export function solverFor(type) {
  if (Object.hasOwn(TABLE, type)) {
    return TABLE[type];
  }
  return null;
}

function maxSubarraySum(numbers) {
  let best = numbers[0];
  let current = numbers[0];
  for (let i = 1; i < numbers.length; i++) {
    current = Math.max(numbers[i], current + numbers[i]);
    best = Math.max(best, current);
  }
  return best;
}

// Partitions of targetSum into at least two positive integers, order not counted twice.
function totalWaysToSum(targetSum) {
  const ways = new Array(targetSum + 1).fill(0);
  ways[0] = 1;
  for (let part = 1; part < targetSum; part++) {
    for (let total = part; total <= targetSum; total++) {
      ways[total] += ways[total - part];
    }
  }
  return ways[targetSum];
}

// Same, but parts must come from `allowedParts` and each may be reused any number of times.
function totalWaysToSumWithSet(targetSum, allowedParts) {
  const ways = new Array(targetSum + 1).fill(0);
  ways[0] = 1;
  for (const part of allowedParts) {
    for (let total = part; total <= targetSum; total++) {
      ways[total] += ways[total - part];
    }
  }
  return ways[targetSum];
}

function spiralOrder(matrix) {
  const output = [];
  let top = 0;
  let bottom = matrix.length - 1;
  let left = 0;
  let right = matrix[0].length - 1;
  while (top <= bottom && left <= right) {
    for (let column = left; column <= right; column++) {
      output.push(matrix[top][column]);
    }
    top++;
    if (top > bottom) {
      break;
    }
    for (let row = top; row <= bottom; row++) {
      output.push(matrix[row][right]);
    }
    right--;
    if (right < left) {
      break;
    }
    for (let column = right; column >= left; column--) {
      output.push(matrix[bottom][column]);
    }
    bottom--;
    if (bottom < top) {
      break;
    }
    for (let row = bottom; row >= top; row--) {
      output.push(matrix[row][left]);
    }
    left++;
  }
  return output;
}

// 1 if the last index is reachable, each element being the farthest jump from there.
function canReachEnd(jumpLengths) {
  let reach = 0;
  for (let i = 0; i < jumpLengths.length; i++) {
    if (i > reach) {
      return 0;
    }
    reach = Math.max(reach, i + jumpLengths[i]);
  }
  return 1;
}

// Fewest jumps to the last index, 0 when it cannot be reached. Standard greedy.
function minJumpsToEnd(jumpLengths) {
  const count = jumpLengths.length;
  let jumps = 0;
  let currentEnd = 0;
  let farthest = 0;
  for (let i = 0; i < count - 1; i++) {
    farthest = Math.max(farthest, i + jumpLengths[i]);
    if (i === currentEnd) {
      if (farthest === currentEnd) {
        return 0; // stuck, cannot move past here
      }
      jumps++;
      currentEnd = farthest;
      if (currentEnd >= count - 1) {
        break;
      }
    }
  }
  if (currentEnd >= count - 1) {
    return jumps;
  }
  return 0;
}

// Ascending order is required by the checker, which sorting by start already gives.
function mergeIntervals(intervals) {
  const copies = intervals.map(([start, end]) => [start, end]);
  const sorted = copies.sort((first, second) => first[0] - second[0]);
  const output = [];
  const firstInterval = sorted[0];
  let currentStart = firstInterval[0];
  let currentEnd = firstInterval[1];
  for (let i = 1; i < sorted.length; i++) {
    const start = sorted[i][0];
    const end = sorted[i][1];
    if (start <= currentEnd) {
      currentEnd = Math.max(currentEnd, end);
    } else {
      output.push([currentStart, currentEnd]);
      currentStart = start;
      currentEnd = end;
    }
  }
  output.push([currentStart, currentEnd]);
  return output;
}

// Every way to split the digit string into four octets 0-255 with no leading zero.
function generateIpAddresses(digits) {
  const output = [];
  for (let lengthA = 1; lengthA <= 3; lengthA++) {
    for (let lengthB = 1; lengthB <= 3; lengthB++) {
      for (let lengthC = 1; lengthC <= 3; lengthC++) {
        for (let lengthD = 1; lengthD <= 3; lengthD++) {
          if (lengthA + lengthB + lengthC + lengthD !== digits.length) {
            continue;
          }
          const octetA = digits.substring(0, lengthA);
          const octetB = digits.substring(lengthA, lengthA + lengthB);
          const octetC = digits.substring(lengthA + lengthB, lengthA + lengthB + lengthC);
          const octetD = digits.substring(lengthA + lengthB + lengthC, lengthA + lengthB + lengthC + lengthD);
          if ([octetA, octetB, octetC, octetD].every(isValidOctet)) {
            output.push(`${Number(octetA)}.${Number(octetB)}.${Number(octetC)}.${Number(octetD)}`);
          }
        }
      }
    }
  }
  return output;
}

function isValidOctet(octet) {
  if (octet.length > 1 && octet[0] === "0") {
    return false;
  }
  return Number(octet) <= 255;
}

function maxProfitOneTransaction(prices) {
  let minSoFar = Infinity;
  let best = 0;
  for (const price of prices) {
    minSoFar = Math.min(minSoFar, price);
    best = Math.max(best, price - minSoFar);
  }
  return best;
}

function maxProfitUnlimitedTransactions(prices) {
  let profit = 0;
  for (let i = 1; i < prices.length; i++) {
    profit += Math.max(0, prices[i] - prices[i - 1]);
  }
  return profit;
}

// At most two transactions. Tracks the best position in each of four states at once.
function maxProfitTwoTransactions(prices) {
  let hold1 = -Infinity;
  let hold2 = -Infinity;
  let release1 = 0;
  let release2 = 0;
  for (const price of prices) {
    release2 = Math.max(release2, hold2 + price);
    hold2 = Math.max(hold2, release1 - price);
    release1 = Math.max(release1, hold1 + price);
    hold1 = Math.max(hold1, -price);
  }
  return release2;
}

// At most transactionLimit transactions. Above half the length, unlimited transactions is optimal.
function maxProfitKTransactions(transactionLimit, prices) {
  const dayCount = prices.length;
  if (dayCount < 2) {
    return 0;
  }
  if (transactionLimit > dayCount / 2) {
    return maxProfitUnlimitedTransactions(prices);
  }
  const hold = new Array(transactionLimit + 1).fill(-Infinity);
  const release = new Array(transactionLimit + 1).fill(0);
  for (const price of prices) {
    for (let j = transactionLimit; j > 0; j--) {
      release[j] = Math.max(release[j], hold[j] + price);
      hold[j] = Math.max(hold[j], release[j - 1] - price);
    }
  }
  return release[transactionLimit];
}

function minTrianglePathSum(triangle) {
  const rowCount = triangle.length;
  const best = triangle[rowCount - 1].slice();
  for (let row = rowCount - 2; row >= 0; row--) {
    for (let column = 0; column <= row; column++) {
      best[column] = Math.min(best[column], best[column + 1]) + triangle[row][column];
    }
  }
  return best[0];
}

// Down-or-right paths across an open grid. Binomial coefficient, built by row DP.
function uniquePathsNoObstacles(rows, columns) {
  const row = new Array(rows).fill(1);
  for (let column = 1; column < columns; column++) {
    for (let i = 1; i < rows; i++) {
      row[i] += row[i - 1];
    }
  }
  return row[rows - 1];
}

function uniquePathsWithObstacles(grid) {
  const rowCount = grid.length;
  const columnCount = grid[0].length;
  const paths = grid.map((gridRow) => gridRow.slice());
  for (let row = 0; row < rowCount; row++) {
    for (let column = 0; column < columnCount; column++) {
      if (paths[row][column] === 1) {
        paths[row][column] = 0;
      } else if (row === 0 && column === 0) {
        paths[0][0] = 1;
      } else {
        let fromAbove = 0;
        if (row > 0) {
          fromAbove = paths[row - 1][column];
        }
        let fromLeft = 0;
        if (column > 0) {
          fromLeft = paths[row][column - 1];
        }
        paths[row][column] = fromAbove + fromLeft;
      }
    }
  }
  return paths[rowCount - 1][columnCount - 1];
}

// A UDLR path from the top-left to the bottom-right corner, "" if none exists.
function shortestGridPath(grid) {
  const height = grid.length;
  const width = grid[0].length;
  const distance = Array.from({ length: height }, () => new Array(width).fill(-1));
  const cameFrom = Array.from({ length: height }, () => new Array(width).fill(null));
  const directions = [
    [-1, 0, "U"],
    [1, 0, "D"],
    [0, -1, "L"],
    [0, 1, "R"],
  ];
  distance[0][0] = 0;
  const queue = [[0, 0]];
  for (let head = 0; head < queue.length; head++) {
    const [row, column] = queue[head];
    for (const [rowStep, columnStep, move] of directions) {
      const nextRow = row + rowStep;
      const nextColumn = column + columnStep;
      if (nextRow < 0 || nextRow >= height || nextColumn < 0 || nextColumn >= width) {
        continue;
      }
      if (grid[nextRow][nextColumn] === 1 || distance[nextRow][nextColumn] !== -1) {
        continue;
      }
      distance[nextRow][nextColumn] = distance[row][column] + 1;
      cameFrom[nextRow][nextColumn] = [row, column, move];
      queue.push([nextRow, nextColumn]);
    }
  }
  const targetRow = height - 1;
  const targetColumn = width - 1;
  if (distance[targetRow][targetColumn] === -1) {
    return "";
  }
  let path = "";
  let row = targetRow;
  let column = targetColumn;
  while (row !== 0 || column !== 0) {
    const [previousRow, previousColumn, move] = cameFrom[row][column];
    path = move + path;
    row = previousRow;
    column = previousColumn;
  }
  return path;
}

// Fewest-removal valid strings, deduped: the game's own exhaustive search (the checker counts).
function sanitizeParentheses(expression) {
  let extraOpen = 0;
  let extraClose = 0;
  for (const character of expression) {
    if (character === "(") {
      extraOpen++;
    } else if (character === ")") {
      if (extraOpen > 0) {
        extraOpen--;
      } else {
        extraClose++;
      }
    }
  }
  const results = [];
  const seen = new Set();
  function search(openBudget, closeBudget, pairBalance, index, built) {
    if (index === expression.length) {
      if (openBudget === 0 && closeBudget === 0 && pairBalance === 0 && !seen.has(built)) {
        seen.add(built);
        results.push(built);
      }
      return;
    }
    const character = expression[index];
    if (character === "(") {
      if (openBudget > 0) {
        search(
          openBudget - 1,
          closeBudget,
          pairBalance,
          index + 1,
          built,
        );
      }
      search(
        openBudget,
        closeBudget,
        pairBalance + 1,
        index + 1,
        built + character,
      );
    } else if (character === ")") {
      if (closeBudget > 0) {
        search(
          openBudget,
          closeBudget - 1,
          pairBalance,
          index + 1,
          built,
        );
      }
      if (pairBalance > 0) {
        search(
          openBudget,
          closeBudget,
          pairBalance - 1,
          index + 1,
          built + character,
        );
      }
    } else {
      search(
        openBudget,
        closeBudget,
        pairBalance,
        index + 1,
        built + character,
      );
    }
  }
  search(
    extraOpen,
    extraClose,
    0,
    0,
    "",
  );
  return results;
}

// Every +-* placement hitting `target` (no leading zeros); lastTerm lets * redo one term.
function findAllValidMathExpressions(digits, target) {
  const results = [];
  function search(path, position, runningTotal, lastTerm) {
    if (position === digits.length) {
      if (runningTotal === target) {
        results.push(path);
      }
      return;
    }
    for (let end = position; end < digits.length; end++) {
      if (end !== position && digits[position] === "0") {
        break; // no leading zero past the first digit
      }
      const value = parseInt(digits.substring(position, end + 1), 10);
      if (position === 0) {
        search(
          String(value),
          end + 1,
          value,
          value,
        );
      } else {
        search(
          `${path}+${value}`,
          end + 1,
          runningTotal + value,
          value,
        );
        search(
          `${path}-${value}`,
          end + 1,
          runningTotal - value,
          -value,
        );
        search(
          `${path}*${value}`,
          end + 1,
          runningTotal - lastTerm + lastTerm * value,
          lastTerm * value,
        );
      }
    }
  }
  search(
    "",
    0,
    0,
    0,
  );
  return results;
}
