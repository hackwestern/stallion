/** Spreadsheet rows for each output, shared by the command line and the web page. */

const round = (n) => Number(n.toFixed(2));

export const scheduleRows = (plan) => [
  ["Judge", ...plan[0].rounds.map((_, i) => `Round ${i + 1}`)],
  ...plan.map((p) => [p.judge, ...p.rounds.map((t) => t ?? "Free")]),
];

/** One row per visit, in round order, ready for scores to be typed in. */
export const scoresheetRows = (plan) => [
  ["round", "judge", "team", "score", "super_like"],
  ...plan[0].rounds.flatMap((_, r) =>
    plan.filter((p) => p.rounds[r] !== null).map((p) => [r + 1, p.judge, p.rounds[r], "", ""]),
  ),
];

export const resultRows = ({ teams }) => [
  ["Rank", "Team", "Final", "Super likes", "Corrected", "Plain average", "Judges"],
  ...teams.map((t) => [t.rank, t.team, round(t.final), t.superLikes, round(t.corrected), round(t.average), t.judges]),
];

export const judgeRows = ({ judges }) => [
  ["Judge", "Offset", "Teams scored"],
  ...[...judges].sort((a, b) => a.offset - b.offset).map((j) => [j.judge, round(j.offset), j.teams]),
];
