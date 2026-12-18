import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { parseCsv, scoreTeams, toCsv } from "../src/index.js";

const read = (path) => parseCsv(readFileSync(new URL(path, import.meta.url), "utf8")).slice(1);
const marks = (rows) => rows.map(([judge, team, score, superLike]) => ({ judge, team, score, superLike: Boolean(superLike) }));

test("matches the database function Hack Western ran at the event", () => {
  const { teams } = scoreTeams(marks(read("../examples/scores.csv").map((r) => [r[0], r[1], Number(r[2]), r[3]])));
  const expected = new Map(read("./expected-from-original.csv").map(([t, q, f]) => [t, [Number(q), Number(f)]]));
  assert.equal(teams.length, 89);
  assert.equal(expected.size, 89);
  for (const t of teams) {
    const [corrected, final] = expected.get(t.team);
    assert.ok(Math.abs(t.corrected - corrected) < 1e-6, `${t.team} corrected`);
    assert.ok(Math.abs(t.final - final) < 1e-5, `${t.team} final`);
  }
  assert.equal(teams.filter((t) => t.final === 10).length, 9); // top 10% of 89
});

test("a strict judge is corrected and a strong team keeps its lead", () => {
  const { teams, judges } = scoreTeams(
    marks([
      ["A", "1", 5], ["B", "1", 5], ["C", "1", 3],
      ["A", "2", 7], ["B", "2", 7], ["C", "2", 5],
      ["A", "3", 9], ["B", "3", 9], ["C", "3", 7],
    ]),
  );
  assert.deepEqual(teams.map((t) => t.team), ["3", "2", "1"]);
  assert.ok(judges.find((j) => j.judge === "C").offset < -0.5);
});

test("super likes break ties, and teams still level share a rank", () => {
  const { teams } = scoreTeams(
    marks([
      ["A", "low", 2], ["B", "low", 2],
      ["A", "x", 8], ["B", "x", 8],
      ["A", "y", 8], ["B", "y", 8, "yes"],
      ["A", "z", 8], ["B", "z", 8],
    ]),
  );
  assert.deepEqual(teams.map((t) => [t.rank, t.team]), [[1, "y"], [2, "x"], [2, "z"], [4, "low"]]);
});

test("refuses to compare judges who share no teams", () => {
  assert.throws(() => scoreTeams(marks([["A", "1", 5], ["B", "2", 9]])), /share no teams/);
});

test("every team level: all get 5", () => {
  const { teams } = scoreTeams(marks([["A", "1", 6], ["A", "2", 6]]));
  assert.deepEqual(teams.map((t) => [t.rank, t.final]), [[1, 5], [1, 5]]);
});

test("CSV keeps quotes and commas, and text can't run as a formula", () => {
  assert.deepEqual(parseCsv('a,"b, ""c"""\r\n1,2\n'), [["a", 'b, "c"'], ["1", "2"]]);
  assert.equal(toCsv([["=SUM(A1)", -1.5, "x,y"]]), `'=SUM(A1),-1.5,"x,y"\n`);
});
