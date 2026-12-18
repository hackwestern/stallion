import assert from "node:assert/strict";
import { test } from "node:test";
import { buildSchedule } from "../src/index.js";

const range = (n) => Array.from({ length: n }, (_, i) => i + 1);

/** Everything the schedule promises, checked for one event size. */
function check(teams, judges, visits) {
  const label = `${teams} teams, ${judges} judges, ${visits} visits`;
  const plan = buildSchedule(range(teams), range(judges), { visits });
  const rounds = plan[0].rounds.length;
  assert.equal(rounds, Math.ceil((teams * visits) / judges), `${label}: fewest rounds`);
  const seenBy = new Map();
  for (const { judge, rounds: route } of plan) {
    route.forEach((team, r) => {
      if (team === null) return;
      seenBy.set(team, [...(seenBy.get(team) ?? []), judge]);
      if (r > 0) assert.equal(team, (route[r - 1] % teams) + 1, `${label}: next stop is the next team`);
    });
  }
  for (const team of range(teams)) {
    assert.equal(seenBy.get(team)?.length, visits, `${label}: team ${team} visits`);
    assert.equal(new Set(seenBy.get(team)).size, visits, `${label}: team ${team} different judges`);
  }
  for (let r = 0; r < rounds; r++) {
    const here = plan.map((p) => p.rounds[r]).filter((t) => t !== null);
    assert.equal(new Set(here).size, here.length, `${label}: two judges at one team in round ${r + 1}`);
  }
}

test("every size up to 60 teams: right visits, different judges, no collisions", () => {
  for (let visits = 1; visits <= 5; visits++) {
    for (let teams = visits; teams <= 60; teams++) {
      for (let judges = visits; judges <= teams; judges++) check(teams, judges, visits);
    }
  }
});

test("Hack Western's event, and one more and one fewer judge", () => {
  for (const judges of [33, 34, 35, 36]) check(89, judges, 3);
  assert.equal(buildSchedule(range(89), range(34))[0].rounds.length, 8);
});

test("the 10 team example from the blog post", () => {
  const plan = buildSchedule(range(10), ["A", "B", "C", "D", "E"]);
  assert.deepEqual(plan[0].rounds, [1, 2, 3, 4, 5, 6]);
  assert.deepEqual(plan[1].rounds, [7, 8, 9, 10, 1, 2]);
  assert.deepEqual(plan[3].rounds, [9, 10, 1, 2, 3, 4]);
});

test("refuses sizes that can't work", () => {
  assert.throws(() => buildSchedule([], range(5)), /at least one team/);
  assert.throws(() => buildSchedule(range(10), range(2)), /3 different judges/);
  assert.throws(() => buildSchedule(range(10), range(11)), /more judges/);
});
