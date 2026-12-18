import { parseCsv } from "./csv.js";

/**
 * Read a score sheet: columns judge, team, score and (optional) super_like.
 * Rows with no score are visits that didn't happen; they are skipped and listed.
 *
 * @param {string} text CSV
 * @returns {{ marks: { judge: string, team: string, score: number, superLike: boolean }[], skipped: { row: number, judge: string, team: string }[] }}
 */
export function readScores(text) {
  const [head = [], ...rows] = parseCsv(text);
  const columns = head.map((h) => h.toLowerCase().replace(/[\s-]+/g, "_"));
  const [judge, team, score, like] = ["judge", "team", "score", "super_like"].map((c) => columns.indexOf(c));
  if (judge < 0 || team < 0 || score < 0) {
    throw new Error("The score sheet needs judge, team and score columns.");
  }
  const marks = [];
  const skipped = [];
  rows.forEach((r, i) => {
    const row = i + 2;
    if (!r[judge] || !r[team]) throw new Error(`Row ${row} needs a judge and a team.`);
    if (!r[score]) return skipped.push({ row, judge: r[judge], team: r[team] });
    if (!Number.isFinite(Number(r[score]))) throw new Error(`Row ${row}: "${r[score]}" is not a number.`);
    marks.push({
      judge: r[judge],
      team: r[team],
      score: Number(r[score]),
      superLike: like >= 0 && /^(1|y|yes|true|x|♥)$/i.test(r[like] ?? ""),
    });
  });
  if (marks.length === 0) throw new Error("The score sheet has no scores yet.");
  return { marks, skipped };
}

/** A sentence about visits with no score, or "" if there are none. */
export const skippedNote = (skipped) =>
  skipped.length === 0 ? "" : `${skipped.length} ${skipped.length === 1 ? "visit has" : "visits have"} no score and ${skipped.length === 1 ? "was" : "were"} skipped.`;

/** Read names from the first column, or one per line. A "team", "judge" or "name" heading is ignored. */
export function readNames(text) {
  const names = parseCsv(text).map((r) => r[0]).filter(Boolean);
  if (/^(teams?|judges?|names?)$/i.test(names[0] ?? "")) names.shift();
  const repeat = names.find((n, i) => names.indexOf(n) !== i);
  if (repeat) throw new Error(`"${repeat}" is listed twice.`);
  return names;
}
