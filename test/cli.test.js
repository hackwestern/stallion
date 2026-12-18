import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const cli = fileURLToPath(new URL("../bin/cli.js", import.meta.url));
const run = (...args) => spawnSync(process.execPath, [cli, ...args], { encoding: "utf8" });

test("a whole event: init, schedule, fill in scores, rank", () => {
  const dir = join(mkdtempSync(join(tmpdir(), "judging-")), "event");
  const [teams, judges, scores] = ["teams.csv", "judges.csv", "scores.csv"].map((f) => join(dir, f));
  assert.equal(run("init", dir).status, 0);

  const plan = run("schedule", "--teams", teams, "--judges", judges, "--scoresheet", scores, "--json");
  assert.equal(plan.status, 0, plan.stderr);
  assert.equal(JSON.parse(plan.stdout)[0].rounds.length, 6); // 10 teams x 3 visits / 5 judges

  const [head, ...rows] = readFileSync(scores, "utf8").trim().split("\n");
  assert.equal(rows.length, 30);
  // Higher team number = better score; the last visit never happened.
  const filled = rows.map((r, i) => {
    const [round, judge, team] = r.split(",");
    return [round, judge, team, i === 29 ? "" : team.replace("Team ", ""), ""].join(",");
  });
  writeFileSync(scores, [head, ...filled].join("\n"));

  const result = run("score", scores, "--json");
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stderr, /1 visit has no score and was skipped/);
  const ranking = JSON.parse(result.stdout);
  assert.equal(ranking.teams[0].team, "Team 10");
  assert.equal(ranking.teams.at(-1).team, "Team 1");
  assert.equal(ranking.skipped.length, 1);

  const before = readFileSync(scores, "utf8");
  const again = run("schedule", "--teams", teams, "--judges", judges, "--scoresheet", scores);
  assert.equal(again.status, 1);
  assert.equal(readFileSync(scores, "utf8"), before, "filled-in scores are never overwritten");
});

test("mistakes exit with 1 and say what to fix, with nothing on stdout", () => {
  for (const [args, message] of [
    [["schedule", "--teams", "5"], /Missing --judges/],
    [["schedule", "--teams", "5", "--judges", "9"], /more judges/],
    [["schedule", "--teams", "nope.csv", "--judges", "3"], /Can't find nope.csv/],
    [["score"], /Give a CSV/],
    [["rank"], /no "rank" command/],
  ]) {
    const { status, stdout, stderr } = run(...args);
    assert.equal(status, 1);
    assert.equal(stdout, "");
    assert.match(stderr, message);
  }
});

test("start time and minutes give round times and a finish time", () => {
  const schedule = (...args) => run("schedule", ...args);
  const { status, stdout, stderr } = schedule("--teams", "89", "--judges", "34", "--start", "10:00", "--minutes", "7");
  assert.equal(status, 0);
  assert.match(stderr, /8 rounds, done by 10:56/);
  assert.match(stdout, /^Judge,Round 1 \(10:00\),Round 2 \(10:07\)/);
  assert.match(schedule("--teams", "10", "--judges", "5", "--start", "23:50", "--minutes", "5").stderr, /done by 00:20/);
  assert.equal(schedule("--teams", "10", "--judges", "5", "--start", "25:00", "--minutes", "5").status, 1);
  assert.equal(schedule("--teams", "10", "--judges", "5", "--start", "10:00").status, 1);
});
