import assert from "node:assert/strict";
import { test } from "node:test";
import { openEvent, readTeams, Refused } from "../app/event.js";
import { createApp } from "../app/server.js";

const MIN = 60_000;
const lines = (label, n) => Array.from({ length: n }, (_, i) => `${label} ${i + 1}`).join("\n");

/** An event with a clock the test controls. */
function setup({ teams = 10, judges = 5 } = {}) {
  const clock = { t: 1_000_000 };
  const e = openEvent(":memory:", { now: () => clock.t });
  e.configure({ criteria: ["Idea", "Build"], roundMinutes: 5 });
  e.importTeams(lines("Team", teams));
  e.importJudges(lines("Judge", judges));
  e.plan();
  const visitsIn = (round) => e.adminView().visits.filter((v) => v.round === round);
  const score = (v, n = 5) => e.saveScore(v.judgeId, v.id, { ratings: [n, n] });
  const playRound = (skip = () => false) => {
    e.startRound();
    for (const v of visitsIn(e.adminView().round)) if (!skip(v)) score(v, Math.min(10, Number(v.team.split(" ")[1]) / 2 + 0.5));
    e.endRound();
  };
  return { e, clock, visitsIn, score, playRound };
}

test("a whole event, with a missed team picked up in a catch-up round", () => {
  const { e, playRound, score } = setup();
  const missed = e.adminView().visits[0];
  while (e.adminView().round < e.adminView().total) playRound((v) => v.id === missed.id);
  assert.equal(e.adminView().visits.find((v) => v.id === missed.id).status, "missed");

  assert.deepEqual(e.catchUp(), { added: 1, reopened: [], waiting: 0, unfilled: 0 });
  e.startRound();
  const again = e.adminView().visits.find((v) => v.round === 7);
  assert.equal(again.team, missed.team);
  assert.notEqual(again.judgeId, missed.judgeId, "someone else takes it");
  score(again, 1);
  e.endRound();
  assert.ok(e.adminView().teams.every((t) => t.scored === 3));

  e.finish();
  const { teams, warning } = e.results();
  assert.equal(warning, null);
  assert.equal(teams[0].team, "Team 10");
  assert.throws(() => score(again), /isn't open/);
});

test("catch-up works for any mix of absent teams, missing judges and late arrivals", () => {
  for (let seed = 1; seed <= 60; seed++) {
    let x = seed;
    const chance = (p) => (x = (x * 48271) % 2147483647) / 2147483647 < p;
    const { e, playRound } = setup({ teams: 6 + (seed % 15), judges: 4 + (seed % 3) });
    playRound(() => chance(0.2));
    for (const j of e.adminView().judges.slice(0, 1)) if (chance(0.5)) e.setNoShow(j.id, true);
    const gone = new Set(e.adminView().judges.filter((j) => j.noShow).map((j) => j.id));
    while (e.adminView().round < e.adminView().total) playRound((v) => gone.has(v.judgeId) || chance(0.2));
    for (const t of e.adminView().teams.slice(0, 2)) if (chance(0.3)) e.setAbsent(t.id, true);
    if (chance(0.5)) e.addTeam("Team 99");
    for (let i = 0; i < 8 && e.catchUp().added > 0; i++) while (e.adminView().round < e.adminView().total) playRound((v) => chance(0.2));
    for (const t of e.adminView().teams) if (!t.absent) assert.equal(t.scored, 3, `seed ${seed}: ${t.name}`);
  }
});

test("judges only touch their own teams, in rounds that have started, until they submit", () => {
  const { e, visitsIn, score, playRound } = setup();
  const [mine, other] = visitsIn(1);
  assert.throws(() => score(mine), /isn't open/);
  e.startRound();
  assert.throws(() => e.saveScore(mine.judgeId, other.id, { ratings: [5, 5] }), /isn't one of your teams/);
  assert.throws(() => score(visitsIn(2)[0]), /hasn't started/);
  for (const ratings of [[5], [5, 11], [5, 5.25], [5, "5"], [5, NaN], null]) {
    assert.throws(() => e.saveScore(mine.judgeId, mine.id, { ratings }), /Give every criterion/);
  }
  score(mine);
  assert.throws(() => e.submitScores(mine.judgeId), /after the last round/);
  e.endRound();
  while (e.adminView().round < e.adminView().total) playRound();
  e.submitScores(mine.judgeId);
  assert.throws(() => score(mine), /already submitted/);
  e.unlockJudge(mine.judgeId);
  score(mine, 9);
});

test("the clock ends a round by itself, pauses, and allows late scores", () => {
  const { e, clock, visitsIn, score } = setup();
  e.startRound();
  clock.t += 2 * MIN;
  e.pause();
  clock.t += 60 * MIN;
  assert.equal(e.boardView().leftMs, 3 * MIN);
  e.resume();
  e.addMinute();
  clock.t += 3 * MIN + 30_000;
  assert.equal(e.boardView().buffer, true);
  clock.t += MIN;
  assert.equal(e.boardView().clock, "ended");
  score(visitsIn(1)[0]);
  e.startRound();
  assert.equal(e.boardView().round, 2);
});

test("the public board never shows scores, codes or judge names", () => {
  const { e, visitsIn } = setup();
  e.startRound();
  const v = visitsIn(1)[0];
  e.saveScore(v.judgeId, v.id, { ratings: [9.5, 9.5], note: "secret note", superLike: true });
  const board = JSON.stringify(e.boardView());
  assert.doesNotMatch(board, /Judge \d|9\.5|secret|superLike|score/);
  for (const j of e.adminView().judges) assert.ok(!board.includes(j.code));
  const other = JSON.stringify(e.judgeView(visitsIn(1)[1].judgeId));
  assert.doesNotMatch(other, /9\.5|secret/);
});

test("a team can report a missing judge, after a minute", () => {
  const { e, clock, visitsIn } = setup();
  e.startRound();
  const board = e.boardView();
  const due = board.teams.find((t) => t.now === "due");
  assert.throws(() => e.reportMissing(due.id), /a minute/);
  clock.t += MIN;
  e.reportMissing(due.id);
  assert.equal(visitsIn(1).find((v) => v.team === due.name).status, "missing");
  assert.throws(() => e.reportMissing(board.teams.find((t) => t.now === "none").id), /No judge is due/);
});

test("setup locks once judging starts, and changing lists clears the old plan", () => {
  const { e } = setup();
  const code = e.adminView().judges[0].code;
  e.importJudges(lines("Judge", 6));
  assert.equal(e.adminView().total, 0);
  assert.equal(e.adminView().judges[0].code, code);
  assert.throws(() => e.startRound(), /Plan the routes/);
  e.plan();
  e.startRound();
  assert.throws(() => e.importTeams("A\nB\nC"), /started/);
  assert.throws(() => e.configure({ visits: 2 }), /started/);
});

test("reads a Devpost export: skips drafts, keeps links, numbers repeated titles", () => {
  const { teams, drafts } = readTeams(`Project Title,Submission Url,Project Status,Opt-In Prizes
"Rent, Split",https://devpost.com/software/rent,Submitted (Gallery/Visible),"Best Health Hack, Best Design"
Half Done,https://devpost.com/software/half,Draft
Maps,javascript:alert(1),Submitted (Gallery/Visible)
Maps,https://devpost.com/software/maps-2,Submitted (Gallery/Visible)`);
  assert.equal(drafts, 1);
  assert.deepEqual(teams, [
    { name: "Rent, Split", url: "https://devpost.com/software/rent", room: null, prizes: ["Best Health Hack", "Best Design"] },
    { name: "Maps", url: null, room: null, prizes: [] },
    { name: "Maps (2)", url: "https://devpost.com/software/maps-2", room: null, prizes: [] },
  ]);
});

/** Every third team enters Health, every fourth enters Design, and each prize has its own judges. */
function withPrizes({ teams = 24, judges = 8, health = 2, design = 1, options = {} } = {}) {
  const e = openEvent(":memory:");
  e.configure({ criteria: ["Idea"], ...options });
  e.importTeams("team,room,prizes\n" + Array.from({ length: teams }, (_, i) =>
    `Team ${i + 1},${i < teams / 2 ? "Atrium" : "Gym"},"${[i % 3 === 0 && "Health", i % 4 === 0 && "Design"].filter(Boolean).join(", ")}"`).join("\n"));
  e.importJudges("judge,prize\n" + [...Array(judges).keys()].map((i) => `Judge ${i + 1},`).join("\n")
    + "\n" + [...Array(health).keys()].map((i) => `Health ${i + 1},Health`).join("\n") + "\n" + [...Array(design).keys()].map((i) => `Design ${i + 1},Design`).join("\n"));
  e.plan();
  return e;
}

test("prize judges see only their prize, and no team has two judges at once", () => {
  for (const teams of [12, 24, 61]) for (const judges of [3, 8, 11]) for (const health of [1, 2, 3, 5]) {
    const e = withPrizes({ teams, judges, health });
    const { visits, judges: people, mainRounds, total } = e.adminView();
    const prizeOf = new Map(people.map((j) => [j.id, j.prize]));
    const count = (prize) => {
      const seen = new Map();
      for (const v of visits) if (prizeOf.get(v.judgeId) === prize) seen.set(v.team, (seen.get(v.team) ?? 0) + 1);
      return seen;
    };
    const label = `${teams} teams, ${judges} judges, ${health} health`;
    assert.deepEqual([count(null).size, new Set(count(null).values())], [teams, new Set([3])], label);
    assert.deepEqual([count("Health").size, new Set(count("Health").values())], [Math.ceil(teams / 3), new Set([Math.min(2, health)])], label);
    assert.equal(count("Design").size, Math.ceil(teams / 4), label);
    assert.equal(new Set(visits.map((v) => `${v.round} ${v.team}`)).size, visits.length, label);
    assert.ok(total >= mainRounds, label);
  }
});

test("prizes are ranked on their own scores, also after catch-up rounds", () => {
  for (let seed = 1; seed <= 30; seed++) {
    let x = seed;
    const chance = (p) => (x = (x * 48271) % 2147483647) / 2147483647 < p;
    const e = withPrizes({ health: 1 + (seed % 3) });
    const play = () => {
      e.startRound();
      const { visits, judges, round } = e.adminView();
      for (const v of visits.filter((w) => w.round === round)) {
        if (chance(0.2)) continue;
        // Prize judges like low numbers, main judges like high ones.
        const n = Number(v.team.split(" ")[1]) / 3;
        e.saveScore(v.judgeId, v.id, { ratings: [Math.round(judges.find((j) => j.id === v.judgeId).prize ? 10 - n : 1 + n)] });
      }
      e.endRound();
    };
    while (e.adminView().round < e.adminView().total) play();
    for (let i = 0; i < 10 && e.catchUp().added > 0; i++) while (e.adminView().round < e.adminView().total) play();
    const results = e.results();
    assert.equal(results.warning, null);
    assert.equal(results.teams.length, 24, `seed ${seed}`);
    const health = results.prizes.find((p) => p.prize === "Health");
    assert.equal(health.warning, null, `seed ${seed}`);
    assert.equal(health.teams.length, 8, `seed ${seed}`);
    assert.equal(health.teams[0].team, "Team 1");
    assert.notEqual(results.teams[0].team, "Team 1");
  }
});

test("a late score always belongs to the team it was given to", () => {
  const { e } = setup({ teams: 3, judges: 3 });
  const offline = e.adminView().judges[2].id;
  const theirs = e.adminView().visits.filter((v) => v.judgeId === offline);
  while (e.adminView().round < e.adminView().total) {
    e.startRound();
    for (const v of e.adminView().visits) if (v.round === e.adminView().round && v.judgeId !== offline) e.saveScore(v.judgeId, v.id, { ratings: [2, 2] });
    e.endRound();
  }
  e.catchUp();
  e.startRound();
  const other = e.adminView().judges[0].id;
  for (const v of theirs) {
    e.saveScore(offline, v.id, { ratings: [9, 9], note: v.team });
    assert.throws(() => e.saveScore(other, v.id, { ratings: [9, 9] }), /isn't one of your teams/);
  }
  for (const line of e.scoresCsv().split("\n").filter((l) => l.includes(",9,"))) assert.equal(line.split(",")[3], line.split(",")[8], line);
  assert.equal(e.scoresCsv().split("\n").filter((l) => l.includes(",9,")).length, 3);
});

test("a score that arrives late never replaces a newer one", () => {
  const { e, clock, visitsIn } = setup();
  e.startRound();
  const v = visitsIn(1)[0];
  e.saveScore(v.judgeId, v.id, { ratings: [9, 9], editedAt: clock.t + 2 });
  assert.throws(() => e.saveScore(v.judgeId, v.id, { ratings: [6, 6], editedAt: clock.t + 1 }), /newer score/);
  assert.deepEqual(e.judgeView(v.judgeId).visits[0].score.ratings, [9, 9]);
  e.saveScore(v.judgeId, v.id, { ratings: [7, 7], editedAt: clock.t + 2 });
});

test("judging can't finish quietly with teams unscored", () => {
  const { e, playRound } = setup();
  while (e.adminView().round < e.adminView().total) {
    playRound((v) => v.team === "Team 1" && (e.startVisit(v.judgeId, v.id), true));
  }
  assert.deepEqual(e.catchUp(), { added: 0, reopened: [], waiting: 3, unfilled: 0 });
  assert.equal(e.adminView().owed.length, 3);
  assert.deepEqual(e.adminView().short, [{ prize: null, team: "Team 1", has: 0, need: 3 }]);
  assert.throws(() => e.finish(), /1 team doesn't have enough scores/);
  e.finish(true);
  assert.deepEqual(e.results().unscored, ["Team 1"]);
  assert.throws(() => e.setAbsent(1, true), /Reopen/);
});

test("removing a judge drops their scores and signs them out, unlike leaving early", () => {
  const { e, visitsIn, score } = setup();
  e.startRound();
  const [a, b] = visitsIn(1);
  score(a, 9);
  score(b, 9);
  const token = e.loginJudge(e.adminView().judges.find((j) => j.id === a.judgeId).code);
  e.setRemoved(a.judgeId, true);
  e.setNoShow(b.judgeId, true);
  assert.equal(e.whoIs(token), null);
  assert.equal(e.adminView().teams.find((t) => t.name === a.team).scored, 0);
  assert.equal(e.adminView().teams.find((t) => t.name === b.team).scored, 1);
  assert.match(e.scoresCsv(), /no, judge removed/);
  e.setRemoved(a.judgeId, false);
  assert.equal(e.adminView().teams.find((t) => t.name === a.team).scored, 1);
});

test("a replacement judge also sees a team the first judge scored, so a prize can be ranked", () => {
  const e = withPrizes({ teams: 12, judges: 6, health: 1, design: 1 });
  const first = e.adminView().judges.find((j) => j.prize === "Health").id;
  while (e.adminView().round < e.adminView().total) {
    e.startRound();
    for (const v of e.adminView().visits) if (v.round === e.adminView().round && (v.judgeId !== first || v.round <= 2)) e.saveScore(v.judgeId, v.id, { ratings: [5] });
    e.endRound();
  }
  e.setNoShow(first, true);
  e.addJudge("Replacement");
  e.setPrize(e.adminView().judges.find((j) => j.name === "Replacement").id, "Health");
  e.catchUp();
  while (e.adminView().round < e.adminView().total) {
    e.startRound();
    for (const v of e.adminView().visits) if (v.round === e.adminView().round) e.saveScore(v.judgeId, v.id, { ratings: [5] });
    e.endRound();
  }
  e.finish();
  const health = e.results().prizes.find((p) => p.prize === "Health");
  assert.equal(health.warning, null);
  assert.equal(health.teams.length, 4);
});

test("a new judge can link two prize judges who both left", () => {
  for (const teams of [6, 12, 18]) {
    const e = withPrizes({ teams, judges: 6, health: 2, design: 1 });
    const pair = e.adminView().judges.filter((j) => j.prize === "Health").map((j) => j.id);
    const mine = new Map(); // each Health team is scored by only one of the two
    const play = () => {
      e.startRound();
      for (const v of e.adminView().visits) {
        if (v.round !== e.adminView().round) continue;
        if (pair.includes(v.judgeId)) {
          const number = (Number(v.team.split(" ")[1]) - 1) / 3;
          if (pair[number % 2] !== v.judgeId) continue;
          mine.set(v.team, v.judgeId);
        }
        e.saveScore(v.judgeId, v.id, { ratings: [5] });
      }
      e.endRound();
    };
    while (e.adminView().round < e.adminView().total) play();
    assert.equal(new Set(mine.values()).size, 2);
    for (const id of pair) e.setNoShow(id, true);
    assert.deepEqual(e.adminView().unlinked, ["Health"]);
    assert.throws(() => e.finish(), /Can't rank Health|enough scores/);
    e.addJudge("New");
    e.setPrize(e.adminView().judges.find((j) => j.name === "New").id, "Health");
    e.catchUp();
    while (e.adminView().round < e.adminView().total) play();
    e.finish();
    assert.equal(e.results().prizes.find((p) => p.prize === "Health").warning, null);
  }
});

test("judges who already submitted are called back for catch-up", () => {
  const { e, playRound } = setup({ teams: 12, judges: 5 });
  const gone = e.adminView().judges[0].id;
  while (e.adminView().round < e.adminView().total) playRound((v) => v.judgeId === gone);
  e.setNoShow(gone, true);
  for (const j of e.adminView().judges) if (j.id !== gone) e.submitScores(j.id);
  const { added, reopened, unfilled } = e.catchUp();
  assert.ok(added > 0 && reopened.length > 0);
  assert.equal(unfilled, 0);
  while (e.adminView().round < e.adminView().total) playRound();
  e.finish();
});

test("catch-up can be planned again after an early score, even if that judge is removed", () => {
  for (const removed of [false, true]) {
    const { e, playRound, score } = setup({ teams: 8, judges: 5 });
    let n = 0;
    while (e.adminView().round < e.adminView().total) playRound(() => n++ % 4 === 0);
    e.catchUp();
    const early = e.adminView().visits.find((v) => v.round > e.adminView().round);
    score(early);
    if (removed) e.setRemoved(early.judgeId, true);
    e.catchUp();
    while (e.adminView().round < e.adminView().total) playRound((v) => removed && v.judgeId === early.judgeId);
    e.finish();
  }
});

test("one judge per team is refused, and teams can report in short rounds", () => {
  const { e, clock } = setup();
  e.configure({ visits: 1 });
  assert.throws(() => e.plan(), /2 or more/);
  e.configure({ visits: 3, roundMinutes: 1 });
  e.plan();
  e.startRound();
  clock.t += 31_000;
  assert.equal(e.boardView().canReport, true);
});

test("a prize judge can join late, but nobody can switch prize once they have a route", () => {
  const e = withPrizes({ design: 1 });
  e.startRound();
  const [first] = e.adminView().judges;
  assert.throws(() => e.setPrize(first.id, "Design"), /already has a route/);
  e.addJudge("Late");
  const late = e.adminView().judges.find((j) => j.name === "Late");
  assert.throws(() => e.setPrize(late.id, "Made up"), /No team entered/);
  e.setPrize(late.id, "Design");
  assert.equal(e.adminView().judges.find((j) => j.name === "Late").prize, "Design");
});

test("planning problems tell the organizer what to fix", () => {
  const { e } = setup({ teams: 4, judges: 4 });
  e.importJudges(lines("Judge", 5));
  assert.throws(() => e.plan(), (error) => error instanceof Refused && /more judges/.test(error.message));
  assert.throws(() => e.importJudges("Ana\nAna"), (error) => error instanceof Refused && /twice/.test(error.message));
});

test("judges can sign up only while it's open, and can't take someone else's name", () => {
  const { e } = setup();
  assert.equal(e.join("", "Zed"), null);
  assert.equal(e.join("null", "Zed"), null);
  e.setJoining(true);
  const { joinCode } = e.adminView();
  assert.equal(e.join("WRONG", "Zed"), null);
  const token = e.join(joinCode, " Zed ");
  assert.equal(e.judgeView(e.whoIs(token).judgeId).judge.name, "Zed");
  assert.equal(e.adminView().total, 0, "the old routes left them out");
  assert.throws(() => e.join(joinCode, "Zed"), /taken/);
  assert.throws(() => e.join(joinCode, "  "), /Your name/);
  e.plan();
  assert.equal(e.adminView().joinCode, null, "planning closes it");
  assert.equal(e.join(joinCode, "Late"), null);
  e.setJoining(true);
  assert.notEqual(e.adminView().joinCode, joinCode);
  assert.ok(!JSON.stringify([e.boardView(), e.judgeView(e.whoIs(token).judgeId)]).includes(e.adminView().joinCode));
});

test("over HTTP: every private route is closed to the wrong people", async (t) => {
  const { e } = setup();
  const server = createApp(e, { password: "correct horse" });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = (method, path, { body, cookie, headers } = {}) =>
    fetch(base + path, { method, headers: { ...(method === "POST" && { "Content-Type": "application/json" }), ...(cookie && { Cookie: cookie }), ...headers }, body: method === "POST" ? JSON.stringify(body ?? {}) : undefined });
  const cookieOf = (res) => res.headers.get("set-cookie").split(";")[0];

  const codes = e.adminView().judges.map((j) => j.code);
  const judge = cookieOf(await call("POST", "/api/judge/login", { body: { code: codes[0].toLowerCase().replace(/(.{4})/, "$1-") } }));
  const loggedIn = await call("POST", "/api/organizer/login", { body: { password: "correct horse" } });
  assert.match(loggedIn.headers.get("set-cookie"), /HttpOnly; SameSite=Strict/);
  const boss = cookieOf(loggedIn);

  const organizerRoutes = [["GET", ""], ["GET", "/results"], ["GET", "/results.csv"], ["GET", "/scores.csv"], ["GET", "/judges.csv"], ["GET", "/prizes.csv"],
    ...["settings", "teams", "judges", "plan", "add-team", "add-judge", "prize", "joining", "absent", "no-show", "remove", "new-code", "unlock", "start", "pause", "resume", "add-minute", "end", "catch-up", "finish", "reopen"].map((p) => ["POST", `/${p}`])];
  for (const [method, path] of organizerRoutes) {
    for (const cookie of [undefined, judge, "stallion=made-up"]) {
      assert.equal((await call(method, `/api/organizer${path}`, { cookie })).status, 401, `${method} ${path}`);
    }
  }
  for (const [method, path] of [["GET", ""], ["POST", "/start"], ["POST", "/score"], ["POST", "/submit"]]) {
    for (const cookie of [undefined, boss]) assert.equal((await call(method, `/api/judge${path}`, { cookie })).status, 401, `${method} ${path}`);
  }
  assert.equal((await call("GET", "/api/organizer", { cookie: boss })).status, 200);
  assert.equal((await call("GET", "/api/judge", { cookie: judge })).status, 200);

  assert.equal((await call("POST", "/api/organizer/start", { cookie: boss, headers: { Origin: "https://evil.example" } })).status, 403);
  assert.equal((await fetch(`${base}/api/organizer/start`, { method: "POST", headers: { Cookie: boss }, body: "{}" })).status, 415);
  assert.equal((await call("POST", "/api/organizer/teams", { cookie: boss, body: { csv: "x".repeat(2_100_000) } })).status, 413);
  for (const path of ["/../package.json", "/%2e%2e/event.js", "/constructor", "/api/constructor"]) assert.equal((await call("GET", path)).status, 404);

  assert.equal((await call("POST", "/api/organizer/start", { cookie: boss, body: { round: 0 } })).status, 200);
  assert.match((await (await call("POST", "/api/organizer/end", { cookie: boss, body: { round: 0 } })).json()).error, /round changed/);
  await call("POST", "/api/organizer/new-code", { cookie: boss, body: { id: e.adminView().judges[0].id } });
  assert.equal((await call("GET", "/api/judge", { cookie: judge })).status, 401, "a new code signs the old device out");
  await call("POST", "/api/logout", { cookie: boss });
  assert.equal((await call("GET", "/api/organizer", { cookie: boss })).status, 401);

  let last;
  for (let i = 0; i < 21; i++) last = await call("POST", "/api/organizer/login", { body: { password: `guess ${i}` } });
  assert.equal(last.status, 429);
});
