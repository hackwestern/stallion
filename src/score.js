/**
 * Correct scores for strict and generous judges, then rank the teams.
 *
 * Each judge is compared with the other judges who scored the same teams, and
 * how far they usually sit above or below them is taken off their scores.
 *
 * @param {{ judge: string, team: string, score: number, superLike?: boolean }[]} marks
 * @param {{ topFraction?: number, shrink?: number }} [options]
 *   topFraction: share of teams placed level at 10 (default 0.1).
 *   shrink: higher = smaller corrections for judges with few scores (default 1).
 * @returns {{
 *   teams: { rank: number, team: string, final: number, corrected: number, average: number, superLikes: number, judges: number }[],
 *   judges: { judge: string, offset: number, teams: number }[],
 * }} offset: points above (+) or below (-) the typical judge
 */
export function scoreTeams(marks, { topFraction = 0.1, shrink = 1 } = {}) {
  if (marks.length === 0) return { teams: [], judges: [] };

  // One score per judge and team; repeat visits are averaged.
  const pairs = new Map();
  const likes = new Map();
  for (const { judge, team, score, superLike } of marks) {
    if (!Number.isFinite(score)) throw new Error(`Bad score from ${judge} for ${team}.`);
    const key = JSON.stringify([judge, team]);
    const pair = pairs.get(key) ?? { judge, team, total: 0, n: 0 };
    pair.total += score;
    pair.n += 1;
    pairs.set(key, pair);
    if (superLike) likes.set(team, (likes.get(team) ?? new Set()).add(judge));
  }
  const scores = [...pairs.values()].map((p) => ({ judge: p.judge, team: p.team, x: p.total / p.n }));
  const byJudge = groupBy(scores, "judge");
  const byTeam = groupBy(scores, "team");
  assertLinked(byJudge, byTeam);

  const average = new Map([...byTeam].map(([t, s]) => [t, mean(s.map((m) => m.x))]));
  let quality = average;
  let offset = new Map([...byJudge.keys()].map((j) => [j, 0]));

  // Alternate until settled: judge offsets from team quality, then team
  // quality from scores with the offsets removed.
  for (let i = 0; i < 100; i++) {
    const raw = [...byJudge].map(([j, s]) => [
      j,
      s.reduce((sum, m) => sum + m.x - quality.get(m.team), 0) / (s.length + shrink),
    ]);
    const centre = mean(raw.map(([, b]) => b));
    offset = new Map(raw.map(([j, b]) => [j, b - centre]));
    const next = new Map([...byTeam].map(([t, s]) => [t, mean(s.map((m) => m.x - offset.get(m.judge)))]));
    const moved = Math.max(...[...next].map(([t, q]) => Math.abs(q - quality.get(t))));
    quality = next;
    if (moved < 1e-6) break;
  }

  const final = toFinal(quality, topFraction);
  const teams = [...byTeam.keys()]
    .map((team) => ({
      team,
      final: final.get(team),
      corrected: quality.get(team),
      average: average.get(team),
      superLikes: likes.get(team)?.size ?? 0,
      judges: byTeam.get(team).length,
    }))
    .sort((a, b) => b.final - a.final || b.superLikes - a.superLikes || a.team.localeCompare(b.team));

  let rank = 0;
  return {
    teams: teams.map((t, i) => {
      const prev = teams[i - 1];
      if (!prev || prev.final !== t.final || prev.superLikes !== t.superLikes) rank = i + 1;
      return { rank, ...t };
    }),
    judges: [...byJudge].map(([judge, s]) => ({ judge, offset: offset.get(judge), teams: s.length })),
  };
}

/** Scale to 0-10: an average team gets 5, the top `topFraction` all get 10. */
function toFinal(quality, topFraction) {
  const q = [...quality.values()].sort((a, b) => b - a);
  const mu = mean(q);
  const aboveAverage = q.filter((v) => v > mu + 1e-9).length;
  if (aboveAverage === 0) return new Map([...quality.keys()].map((t) => [t, 5]));
  const k = Math.min(Math.max(1, Math.ceil(topFraction * q.length - 1e-9)), aboveAverage);
  const scale = 5 / (q[k - 1] - mu);
  const clamp = (v) => Math.min(10, Math.max(0, v));
  // Rounded so that level teams compare as equal.
  return new Map([...quality].map(([t, v]) => [t, Number(clamp(5 + scale * (v - mu)).toFixed(6))]));
}

/** Judges can only be compared if shared teams link all of them together. */
function assertLinked(byJudge, byTeam) {
  const seen = new Set();
  const queue = [byJudge.keys().next().value];
  while (queue.length > 0) {
    const judge = queue.pop();
    if (seen.has(judge)) continue;
    seen.add(judge);
    for (const { team } of byJudge.get(judge)) {
      for (const m of byTeam.get(team)) if (!seen.has(m.judge)) queue.push(m.judge);
    }
  }
  if (seen.size < byJudge.size) {
    const missing = [...byJudge.keys()].filter((j) => !seen.has(j));
    throw new Error(`Some judges share no teams with the rest, so their scores can't be compared: ${missing.join(", ")}.`);
  }
}

const mean = (values) => values.reduce((a, b) => a + b, 0) / values.length;

function groupBy(items, key) {
  const groups = new Map();
  for (const item of items) groups.set(item[key], [...(groups.get(item[key]) ?? []), item]);
  return groups;
}
