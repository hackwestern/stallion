/** Spreadsheet rows for each output, shared by the command line and the web page. */

const round = (n) => Number(n.toFixed(2));

/**
 * When each round starts and when judging ends, as 24-hour "HH:MM".
 * @param {number} rounds
 * @param {string} start such as "10:00"
 * @param {number} minutes per round, including time to walk and finish scoring
 */
export function roundTimes(rounds, start, minutes) {
  const [, h, m] = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(start) ?? [];
  if (h === undefined) throw new Error('The start time must look like "10:00" or "14:30".');
  if (!(minutes > 0)) throw new Error("Minutes per round must be more than 0.");
  const at = (i) => {
    const total = Math.round(Number(h) * 60 + Number(m) + i * minutes) % 1440;
    return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
  };
  return { starts: Array.from({ length: rounds }, (_, i) => at(i)), end: at(rounds) };
}

/** Pass `starts` from roundTimes to put times in the headings. */
export const scheduleRows = (plan, starts) => [
  ["Judge", ...plan[0].rounds.map((_, i) => `Round ${i + 1}${starts ? ` (${starts[i]})` : ""}`)],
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
