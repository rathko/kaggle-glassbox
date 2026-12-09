// shakeup: how much of the public leaderboard order should survive onto the private board, if every team's
// score is one draw of its true solve rate on a fresh random set of tasks.
//
// The public board is the only data: its spread of solved counts is binomial noise plus real differences
// between teams. A beta-binomial fitted by moments splits the two (rho, the intra-class correlation; the share of
// one team's count variance that is real is n rho / (1 + (n - 1) rho)). Each simulation draws every team's true rate from its posterior
// given its OWN public count, Beta(alpha + count, beta + n - count), then a private count from that rate, and asks
// where the observed public top K land. Ties are broken by one random priority per team per simulation, shared by
// both boards, as Kaggle breaks ties by submission date on both. The fitted alpha and beta are plugged in as if
// known, so the bands understate the uncertainty for a small field.
//
// This is the noise-only story. A real board can shake up MORE (a public split that differs from the private
// one, teams that overfit the public tasks) or LESS (tasks of very uneven difficulty that every team shares).
import { mulberry32 } from "../stats/seeded-random";

export interface BetaFit {
  teams: number; mean: number;
  /** intra-class correlation by moments, unclipped: <= 0 means all noise, >= 1 means more spread than any beta-binomial */
  rho: number;
  /** share of the variance of one team's count that is its true rate: n rho / (1 + (n - 1) rho), 0 when rho <= 0 */
  realShare: number;
  alpha: number; beta: number;
}

/** Method-of-moments beta-binomial fit to solved counts out of n. rho <= 0 means the spread is all noise. */
export function fitBetaBinomial(counts: number[], n: number): BetaFit {
  const T = counts.length;
  if (T < 2) throw new RangeError("need at least two teams");
  if (!(n >= 1) || !Number.isSafeInteger(n)) throw new RangeError("tasks must be a positive whole number");
  if (counts.some((c) => !Number.isInteger(c) || c < 0 || c > n)) throw new RangeError(`every count must be a whole number in [0, ${n}]`);
  const m = counts.reduce((a, b) => a + b, 0) / T;
  const v = counts.reduce((a, c) => a + (c - m) ** 2, 0) / (T - 1);
  const mu = m / n;
  if (mu <= 0 || mu >= 1) throw new RangeError("the mean solve rate must be strictly between 0 and 1");
  const binom = n * mu * (1 - mu);
  const rho = n > 1 ? (v / binom - 1) / (n - 1) : 0;
  const r = Math.min(Math.max(rho, 1e-9), 0.999);
  const k = 1 / r - 1;
  const realShare = rho <= 0 ? 0 : Math.min(1, (n * rho) / (1 + (n - 1) * rho));
  return { teams: T, mean: mu, rho, realShare, alpha: mu * k, beta: (1 - mu) * k };
}

// Marsaglia-Tsang gamma, then beta = X / (X + Y)
function gamma(shape: number, rnd: () => number, g: () => number): number {
  if (shape < 1) return gamma(shape + 1, rnd, g) * Math.pow(1 - rnd(), 1 / shape);
  const d = shape - 1 / 3, c = 1 / Math.sqrt(9 * d);
  for (;;) {
    let x: number, v: number;
    do { x = g(); v = 1 + c * x; } while (v <= 0);
    v = v * v * v;
    const u = 1 - rnd();
    if (Math.log(u) < 0.5 * x * x + d - d * v + d * Math.log(v)) return d * v;
  }
}
const binomial = (n: number, p: number, rnd: () => number) => { let k = 0; for (let i = 0; i < n; i++) if (rnd() < p) k++; return k; };

export interface ShakeupResult {
  fit: BetaFit; tasksPublic: number; tasksPrivate: number; top: number; sims: number;
  /** how many of the public top K are also in the private top K: mean, median and 5th-95th percentile over simulations */
  retained: { mean: number; median: number; p05: number; p95: number };
  /** median private rank of the public top K, as a share of the field (0 = top): median and 5th-95th percentile */
  medianPrivateRankShare: { median: number; p05: number; p95: number };
}

export function simulateShakeup(counts: number[], opts: { tasksPublic: number; tasksPrivate: number; top?: number; sims?: number; seed?: number }): ShakeupResult {
  const fit = fitBetaBinomial(counts, opts.tasksPublic);
  const top = opts.top ?? 10, sims = opts.sims ?? 100;
  if (!Number.isSafeInteger(top) || top < 1) throw new RangeError("top must be a whole number, at least 1");
  if (!Number.isSafeInteger(sims) || sims < 1) throw new RangeError("sims must be a whole number, at least 1");
  const T = counts.length, K = Math.min(top, T);
  if (!(opts.tasksPrivate >= 1) || !Number.isSafeInteger(opts.tasksPrivate)) throw new RangeError("private tasks must be a positive whole number");
  const rnd = mulberry32(opts.seed ?? 20261205);
  let spare: number | null = null;
  const g = () => {
    if (spare !== null) { const s = spare; spare = null; return s; }
    const u = 1 - rnd(), v = rnd(), r = Math.sqrt(-2 * Math.log(u));
    spare = r * Math.sin(2 * Math.PI * v);
    return r * Math.cos(2 * Math.PI * v);
  };
  const retained: number[] = [], rankShare: number[] = [];
  const pub = new Float64Array(T), priv = new Float64Array(T);
  const order = (score: Float64Array) => Array.from({ length: T }, (_, i) => i).sort((a, b) => score[b]! - score[a]!);
  for (let s = 0; s < sims; s++) {
    for (let t = 0; t < T; t++) {
      const c = counts[t]!, x = gamma(fit.alpha + c, rnd, g), y = gamma(fit.beta + opts.tasksPublic - c, rnd, g), p = x / (x + y);
      // the fraction is the team's tie-break priority, the same on both boards: below one task, so it never
      // reorders different counts
      const prio = rnd() * 0.5;
      pub[t] = c + prio;
      priv[t] = binomial(opts.tasksPrivate, p, rnd) + prio;
    }
    const pubTop = order(pub).slice(0, K);
    const privOrder = order(priv), privRank = new Int32Array(T);
    privOrder.forEach((team, r) => { privRank[team] = r; });
    retained.push(pubTop.filter((t) => privRank[t]! < K).length);
    const ranks = pubTop.map((t) => privRank[t]!).sort((a, b) => a - b);
    const mid = (ranks.length - 1) / 2;
    rankShare.push((ranks[Math.floor(mid)]! + ranks[Math.ceil(mid)]!) / 2 / T);
  }
  const q = (xs: number[], p: number) => { const s = [...xs].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.max(0, Math.round(p * (s.length - 1))))]!; };
  const band = (xs: number[]) => ({ median: q(xs, 0.5), p05: q(xs, 0.05), p95: q(xs, 0.95) });
  const retainedMean = retained.reduce((a, b) => a + b, 0) / sims;
  return { fit, tasksPublic: opts.tasksPublic, tasksPrivate: opts.tasksPrivate, top: K, sims, retained: { mean: retainedMean, ...band(retained) }, medianPrivateRankShare: band(rankShare) };
}

export const FIELD_MAX_TEAMS = 1_000_000;

/** Parses "14x22,13x162,9" (count, optionally times how many teams) into one count per team. */
export function parseField(s: string): number[] {
  const groups: [number, number][] = [];
  let total = 0;
  for (const tok of s.split(",").map((t) => t.trim())) {
    if (tok === "") throw new RangeError("the field has an empty entry (check for a doubled or trailing comma)");
    const m = /^(\d+)(?:x(\d+))?$/.exec(tok);
    if (!m) throw new RangeError(`field entry "${tok}" must be a solved count, optionally as COUNTxTEAMS`);
    const c = Number(m[1]), k = m[2] === undefined ? 1 : Number(m[2]);
    if (k < 1) throw new RangeError(`field entry "${tok}": team multiplicity must be at least 1`);
    total += k;
    // checked on the running total, before anything is expanded
    if (total > FIELD_MAX_TEAMS) throw new RangeError(`the field has more than ${FIELD_MAX_TEAMS} teams`);
    groups.push([c, k]);
  }
  const out: number[] = [];
  for (const [c, k] of groups) for (let i = 0; i < k; i++) out.push(c);
  return out;
}
