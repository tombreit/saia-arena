// SPDX-FileCopyrightText: Thomas Breitner
//
// SPDX-License-Identifier: EUPL-1.2

// Win shares, by the Bradley-Terry model, from win counts per pair of models:
//   { a, b, winsA, winsB, ties, bad }
// Ties count as half a win for both. "Both bad" says nothing about the order of
// two models and does not count.

/** Votes { a, b, result } as win counts per pair, with a < b. */
export function countPairs(votes) {
  const pairs = new Map();
  for (const { a, b, result } of votes) {
    const [first, second] = a < b ? [a, b] : [b, a];
    const key = `${first} ${second}`;
    if (!pairs.has(key)) pairs.set(key, { a: first, b: second, winsA: 0, winsB: 0, ties: 0, bad: 0 });
    const pair = pairs.get(key);
    if (result === "tie") pair.ties += 1;
    else if (result === "bad") pair.bad += 1;
    else if ((result === "a" ? a : b) === first) pair.winsA += 1;
    else pair.winsB += 1;
  }
  return [...pairs.values()];
}

/**
 * One entry per model, best first: { id, games, share, low, high }.
 *
 * share is the part of its votes that a model would win if it met all others equally
 * often, from 0 to 1. Every model also gets one virtual tie against an average
 * opponent, which keeps the strength of an unbeaten model finite. low and high are the
 * 95 % interval, from the curvature of the likelihood: few votes give a wide interval.
 */
export function rate(pairs) {
  const ids = [...new Set(pairs.flatMap(({ a, b }) => [a, b]))].sort();
  const index = new Map(ids.map((id, i) => [id, i]));
  const n = ids.length;
  const games = Array.from({ length: n }, () => new Float64Array(n)); // between each two models
  const points = ids.map(() => 0); // one for a win, a half for a tie

  for (const { a, b, winsA, winsB, ties } of pairs) {
    const [i, j] = [index.get(a), index.get(b)];
    games[i][j] += winsA + winsB + ties;
    games[j][i] += winsA + winsB + ties;
    points[i] += winsA + ties / 2;
    points[j] += winsB + ties / 2;
  }

  const { strength, covariance } = solve(points, games);
  const rowMeans = covariance.map(mean);
  const overall = mean(rowMeans);

  const rated = ids.map((id, i) => {
    const others = strength.filter((_, j) => j !== i);
    const shareAt = (own) => mean(others.map((other) => chance(own - other)));
    // Of the distance to the average of all; to the average of the others it is n / (n - 1) times as far.
    const variance = covariance[i][i] - 2 * rowMeans[i] + overall;
    const margin = 1.96 * Math.sqrt(Math.max(0, variance)) * (n / (n - 1));
    return {
      id,
      games: sum(games[i]),
      share: shareAt(strength[i]),
      low: shareAt(strength[i] - margin),
      high: shareAt(strength[i] + margin),
    };
  });
  return rated.sort((x, y) => y.share - x.share || x.id.localeCompare(y.id));
}

const sum = (values) => values.reduce((total, value) => total + value, 0);
const mean = (values) => sum(values) / values.length;
const chance = (difference) => 1 / (1 + Math.exp(-difference));

/** Newton's method for the most likely log-strengths, and their covariance. */
function solve(points, games) {
  const n = points.length;
  let strength = points.map(() => 0);
  let covariance = [];
  for (let round = 0; round < 100; round += 1) {
    const gradient = [];
    const information = strength.map((own, i) => {
      const row = new Float64Array(n);
      const even = chance(own); // the virtual tie
      gradient[i] = points[i] + 0.5 - even;
      row[i] = even * (1 - even);
      for (let j = 0; j < n; j += 1) {
        if (!games[i][j]) continue;
        const win = chance(own - strength[j]);
        gradient[i] -= games[i][j] * win;
        row[i] += games[i][j] * win * (1 - win);
        row[j] -= games[i][j] * win * (1 - win);
      }
      return row;
    });
    covariance = invert(information);
    const step = covariance.map((row) => sum(row.map((value, j) => value * gradient[j])));
    const largest = Math.max(0, ...step.map(Math.abs));
    if (largest < 1e-9) break;
    // Far from the solution a full step can overshoot.
    strength = strength.map((value, i) => value + step[i] * Math.min(1, 1 / largest));
  }
  return { strength, covariance };
}

/** Gauss-Jordan without pivoting: the information matrix is strictly diagonally dominant. */
function invert(matrix) {
  const n = matrix.length;
  const rows = matrix.map((row, i) => [...row, ...row.map((_, j) => (i === j ? 1 : 0))]);
  for (let i = 0; i < n; i += 1) {
    const pivot = rows[i][i];
    rows[i] = rows[i].map((value) => value / pivot);
    for (let r = 0; r < n; r += 1) {
      const factor = rows[r][i];
      if (r !== i && factor) rows[r] = rows[r].map((value, k) => value - factor * rows[i][k]);
    }
  }
  return rows.map((row) => row.slice(n));
}
