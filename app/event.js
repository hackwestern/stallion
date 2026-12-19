import { createHash, randomBytes, randomInt } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { buildSchedule, parseCsv, readNames, scoreTeams, toCsv } from "../src/index.js";

/** A problem the person can fix. The message is shown to them as is. */
export class Refused extends Error {}
const refuse = (message) => {
  throw new Refused(message);
};

const VERSION = 1; // raise this when SCHEMA changes
const SCHEMA = `
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;
  CREATE TABLE IF NOT EXISTS setting (key TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT;
  CREATE TABLE IF NOT EXISTS team (
    id INTEGER PRIMARY KEY, table_no INTEGER NOT NULL UNIQUE, name TEXT NOT NULL UNIQUE,
    url TEXT, room TEXT, prizes TEXT NOT NULL DEFAULT '[]', absent INTEGER NOT NULL DEFAULT 0) STRICT;
  CREATE TABLE IF NOT EXISTS judge (
    id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE, code TEXT NOT NULL UNIQUE,
    prize TEXT, no_show INTEGER NOT NULL DEFAULT 0, removed INTEGER NOT NULL DEFAULT 0, submitted_at INTEGER) STRICT;
  -- AUTOINCREMENT: an id is never used again, so a score sent late can't land on another team.
  CREATE TABLE IF NOT EXISTS visit (
    id INTEGER PRIMARY KEY AUTOINCREMENT, round INTEGER NOT NULL,
    judge_id INTEGER NOT NULL REFERENCES judge(id) ON DELETE CASCADE,
    team_id INTEGER NOT NULL REFERENCES team(id) ON DELETE CASCADE,
    started_at INTEGER, missing_at INTEGER,
    UNIQUE (judge_id, team_id), UNIQUE (judge_id, round), UNIQUE (team_id, round)) STRICT;
  CREATE TABLE IF NOT EXISTS score (
    visit_id INTEGER PRIMARY KEY REFERENCES visit(id), ratings TEXT NOT NULL,
    super_like INTEGER NOT NULL DEFAULT 0, note TEXT NOT NULL DEFAULT '',
    edited_at INTEGER NOT NULL) STRICT; -- when the judge made the edit, not when it arrived
  CREATE TABLE IF NOT EXISTS session (
    token_hash TEXT PRIMARY KEY, judge_id INTEGER REFERENCES judge(id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL) STRICT;
`;

const DEFAULTS = {
  name: "Our hackathon",
  visits: 3,
  prizeVisits: 2,
  roundMinutes: 7,
  bufferSeconds: 60,
  criteria: ["Innovation", "Technical difficulty", "Design", "Impact"],
  phase: "setup", // setup, judging, finished
  round: 0,
  clock: "idle", // idle, running, paused, ended
  endsAt: null,
  leftMs: null,
  joinCode: null, // set while judges can sign themselves up
};

const MAX_JUDGES = 500;
/** Teams wait this long before they can say no judge came: a minute, or half of a short round. */
const reportAfter = (s) => Math.min(60_000, (s.roundMinutes * 60_000) / 2);
const SESSION_MS = 3 * 24 * 60 * 60 * 1000;
// No 0/O, 1/I/L: codes get read aloud and typed on phones.
const ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
const newCode = () => Array.from({ length: 8 }, () => ALPHABET[randomInt(ALPHABET.length)]).join("");
const cleanCode = (code) => String(code ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
const hash = (token) => createHash("sha256").update(token).digest("hex");
const mean = (values) => values.reduce((a, b) => a + b, 0) / values.length;
const whole = (value, min, max, label) => {
  if (!Number.isInteger(value) || value < min || value > max) refuse(`${label} must be a whole number from ${min} to ${max}.`);
  return value;
};
const text = (value, max, label) => {
  const clean = typeof value === "string" ? value.trim() : "";
  if (!clean || clean.length > max) refuse(`${label} must be 1 to ${max} characters.`);
  return clean;
};

/** Problems found by the shared code in src/ are the person's to fix too. */
const explain = (fn) => {
  try {
    return fn();
  } catch (error) {
    throw new Refused(error.message);
  }
};

/** Judges from a CSV with judge and prize columns, or one name per line. */
function readJudges(csv) {
  const [head = [], ...rows] = parseCsv(csv);
  const heads = head.map((h) => h.toLowerCase());
  const prize = heads.findIndex((h) => ["prize", "track"].includes(h));
  const name = heads.findIndex((h) => ["judge", "name"].includes(h));
  if (prize < 0 || name < 0) return readNames(csv).map((n) => ({ name: n }));
  return rows.filter((row) => row[name]).map((row) => ({ name: row[name], prize: row[prize] || null }));
}

/** Teams from a Devpost project export, a CSV with a team column, or one name per line. */
export function readTeams(csv) {
  const rows = parseCsv(csv);
  const heads = (rows[0] ?? []).map((h) => h.toLowerCase());
  const at = (...names) => heads.findIndex((h) => names.includes(h));
  const name = at("project title", "team", "team name", "project", "name");
  if (name < 0) return { teams: readNames(csv).map((n) => ({ name: n, url: null, room: null, prizes: [] })), drafts: 0 };
  const status = at("project status");
  const url = at("submission url", "url", "link");
  const room = at("room");
  const prizes = at("opt-in prizes", "opt-in prize", "prizes", "tracks");
  let drafts = 0;
  const teams = [];
  for (const row of rows.slice(1)) {
    if (!row[name]) continue;
    if (status >= 0 && /^draft/i.test(row[status] ?? "")) {
      drafts++;
      continue;
    }
    const link = url >= 0 && /^https?:\/\//i.test(row[url] ?? "") ? row[url] : null;
    // Two projects can share a title on Devpost, so number the repeats.
    let title = row[name].slice(0, 115);
    for (let n = 2; teams.some((t) => t.name === title); n++) title = `${row[name].slice(0, 110)} (${n})`;
    teams.push({
      name: title, url: link, room: row[room]?.slice(0, 60) || null,
      prizes: [...new Set((row[prizes] ?? "").split(",").map((p) => p.trim()).filter(Boolean))],
    });
  }
  return { teams, drafts };
}

/**
 * One hackathon's judging, kept in one SQLite file.
 * @param {string} path file path, or ":memory:"
 * @param {{ now?: () => number }} [options]
 */
export function openEvent(path, { now = Date.now } = {}) {
  const db = new DatabaseSync(path);
  const version = db.prepare("PRAGMA user_version").get().user_version;
  if (version !== VERSION && db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'visit'").get()) {
    throw new Error("This event was saved by a different version of Stallion. Move stallion.db somewhere else to start a new event.");
  }
  db.exec(`PRAGMA user_version = ${VERSION}`);
  db.exec(SCHEMA);
  const all = (sql, ...args) => db.prepare(sql).all(...args);
  const get = (sql, ...args) => db.prepare(sql).get(...args);
  const run = (sql, ...args) => db.prepare(sql).run(...args);
  const atomic = (fn) => (...args) => {
    db.exec("BEGIN IMMEDIATE");
    try {
      const result = fn(...args);
      db.exec("COMMIT");
      return result;
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  };

  const settings = () => {
    const saved = Object.fromEntries(all("SELECT key, value FROM setting").map((r) => [r.key, JSON.parse(r.value)]));
    const s = { ...DEFAULTS, ...saved };
    if (s.clock === "running" && now() >= s.endsAt) s.clock = "ended";
    s.left = s.clock === "running" ? s.endsAt - now() : s.clock === "paused" ? s.leftMs : 0;
    s.total = get("SELECT coalesce(max(round), 0) AS n FROM visit").n;
    return s;
  };
  if (!get("SELECT 1 FROM setting WHERE key = 'id'")) run("INSERT INTO setting VALUES ('id', ?)", JSON.stringify(newCode()));
  const set = (values) => {
    for (const [key, value] of Object.entries(values)) {
      run("INSERT INTO setting VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value", key, JSON.stringify(value));
    }
  };
  const inSetup = () => {
    if (settings().phase !== "setup") refuse("Judging has started, so this can't change now.");
  };
  const notFinished = () => {
    if (settings().phase === "finished") refuse("Judging is finished. Reopen it to change this.");
  };
  /** Stops a button pressed on an old screen from changing a newer round. */
  const expectRound = (round) => {
    if (round !== settings().round) refuse("The round changed before you pressed that. Check the screen and try again.");
  };
  const roundIsOn = (s) => s.clock === "running" || s.clock === "paused";
  const clearPlan = () => run("DELETE FROM visit");
  const exists = (table, id) => get(`SELECT * FROM ${table} WHERE id = ?`, id) ?? refuse(`That ${table} doesn't exist.`);

  const unique = (fn, message) => {
    try {
      return fn();
    } catch (error) {
      if (/UNIQUE/.test(error.message)) refuse(message);
      throw error;
    }
  };

  // ---- Setup ----

  const configure = atomic((input) => {
    inSetup();
    const next = {};
    if ("name" in input) next.name = text(input.name, 80, "The event name");
    if ("visits" in input) next.visits = whole(input.visits, 1, 10, "Judges per team");
    if ("prizeVisits" in input) next.prizeVisits = whole(input.prizeVisits, 2, 10, "Judges per team for prizes");
    if ("roundMinutes" in input) next.roundMinutes = whole(input.roundMinutes, 1, 60, "Minutes per round");
    if ("bufferSeconds" in input) next.bufferSeconds = whole(input.bufferSeconds, 0, 600, "The buffer");
    if ("criteria" in input) {
      if (!Array.isArray(input.criteria) || input.criteria.length < 1 || input.criteria.length > 10) refuse("Use 1 to 10 criteria.");
      next.criteria = input.criteria.map((c) => text(c, 60, "Each criterion"));
      if (new Set(next.criteria).size !== next.criteria.length) refuse("Two criteria have the same name.");
    }
    const before = settings();
    if (["visits", "prizeVisits"].some((k) => k in next && next[k] !== before[k])) clearPlan();
    set(next);
  });

  const importTeams = atomic((csv) => {
    inSetup();
    const { teams, drafts } = explain(() => readTeams(csv));
    if (teams.length === 0) refuse("No teams found in that list.");
    if (teams.length > 1000) refuse("That's more than 1,000 teams.");
    clearPlan();
    run("DELETE FROM team");
    teams.forEach((t, i) => run("INSERT INTO team (table_no, name, url, room, prizes) VALUES (?, ?, ?, ?, ?)", i + 1, text(t.name, 120, "Each team name"), t.url, t.room, JSON.stringify(t.prizes)));
    return { added: teams.length, drafts };
  });

  const addJudgeRow = (name) => run("INSERT INTO judge (name, code) VALUES (?, ?)", text(name, 80, "Each judge's name"), newCode());

  const importJudges = atomic((csv) => {
    inSetup();
    const list = explain(() => readJudges(csv));
    if (list.length === 0) refuse("No judges found in that list.");
    if (list.length > MAX_JUDGES) refuse(`That's more than ${MAX_JUDGES} judges.`);
    clearPlan();
    // Judges who stay on the list keep their code and prize, in case the code was already sent.
    const before = new Map(all("SELECT name, code, prize FROM judge").map((j) => [j.name, j]));
    run("DELETE FROM judge");
    for (const { name } of list) unique(() => addJudgeRow(name), `"${name}" is listed twice.`);
    for (const { name, prize } of list) {
      const old = before.get(name);
      if (old) run("UPDATE judge SET code = ? WHERE name = ?", old.code, name);
      run("UPDATE judge SET prize = ? WHERE name = ?", prize === undefined ? (old?.prize ?? null) : prize, name);
    }
    return { added: list.length };
  });

  /** Teams that are here, in walking order. With a prize, only the teams that entered it. */
  const teamsFor = (prize = null) =>
    all("SELECT id, prizes FROM team WHERE absent = 0 ORDER BY table_no")
      .filter((t) => prize === null || JSON.parse(t.prizes).includes(prize)).map((t) => t.id);
  const judgesFor = (prize = null) =>
    all("SELECT id FROM judge WHERE no_show = 0 AND prize IS ? ORDER BY id", prize).map((j) => j.id);
  const judgedPrizes = () => all("SELECT DISTINCT prize FROM judge WHERE prize IS NOT NULL ORDER BY prize").map((j) => j.prize);
  const addVisit = (round, judge, team) => run("INSERT INTO visit (round, judge_id, team_id) VALUES (?, ?, ?)", round, judge, team);

  /**
   * Prize judges fill the gaps in the main routes, so a team never has two
   * judges at once. Extra rounds are added only when the gaps run out.
   */
  const planPrizes = () => {
    const left = new Map(); // judge -> teams still to place, in walking order
    for (const prize of judgedPrizes()) {
      const teams = teamsFor(prize);
      const judges = judgesFor(prize);
      if (teams.length === 0) refuse(`No team here entered "${prize}". Change its judges to another prize.`);
      for (const j of judges) left.set(j, []);
      // Neighbouring judges share teams, so all of a prize's scores can be compared.
      teams.forEach((team, i) => {
        for (let k = 0; k < Math.min(settings().prizeVisits, judges.length); k++) left.get(judges[(i + k) % judges.length]).push(team);
      });
    }
    for (let round = 1; [...left.values()].some((teams) => teams.length > 0); round++) {
      const busy = new Set(all("SELECT team_id FROM visit WHERE round = ?", round).map((v) => v.team_id));
      for (const [judge, teams] of [...left].sort((a, b) => b[1].length - a[1].length)) {
        const next = teams.findIndex((t) => !busy.has(t));
        if (next < 0) continue;
        const [team] = teams.splice(next, 1);
        busy.add(team);
        addVisit(round, judge, team);
      }
    }
  };

  const plan = atomic(() => {
    inSetup();
    clearPlan();
    if (settings().visits === 1 && judgesFor().length > 1) refuse("Use 2 or more judges per team. With 1, there's no way to tell a strict judge from a weak team.");
    // Judges from one company are often listed together. Mixed up, they don't all start in one corner.
    const judges = judgesFor().map((id) => [Math.random(), id]).sort((a, b) => a[0] - b[0]).map(([, id]) => id);
    for (const { judge, rounds } of explain(() => buildSchedule(teamsFor(), judges, { visits: settings().visits }))) {
      rounds.forEach((team, r) => team !== null && addVisit(r + 1, judge, team));
    }
    planPrizes();
    // Someone signing up now would not be in the plan.
    set({ joinCode: null });
  });

  // ---- People arriving late, or not at all ----

  const addTeam = atomic((name) => {
    if (settings().phase === "finished") refuse("Judging is finished.");
    if (settings().phase === "setup") clearPlan();
    const table = get("SELECT coalesce(max(table_no), 0) + 1 AS n FROM team").n;
    unique(() => run("INSERT INTO team (table_no, name) VALUES (?, ?)", table, text(name, 120, "The team name")), "That team is already here.");
  });
  const addJudge = atomic((name) => {
    if (settings().phase === "finished") refuse("Judging is finished.");
    if (settings().phase === "setup") clearPlan();
    unique(() => addJudgeRow(name), "That judge is already here.");
  });
  /** null = judges every team for the main prizes. */
  const setPrize = atomic((id, prize) => {
    exists("judge", id);
    const { phase } = settings();
    if (phase === "finished") refuse("Judging is finished.");
    if (prize !== null && !allPrizes().includes(prize)) refuse("No team entered that prize.");
    if (phase === "setup") clearPlan();
    else if (get("SELECT 1 FROM visit WHERE judge_id = ?", id)) refuse("That judge already has a route.");
    run("UPDATE judge SET prize = ? WHERE id = ?", prize, id);
  });
  const allPrizes = () => [...new Set(all("SELECT prizes FROM team ORDER BY table_no").flatMap((t) => JSON.parse(t.prizes)))].sort();

  /** Judges can add themselves while this is on. Each time gets a new code. */
  const setJoining = atomic((on) => {
    if (on && settings().phase === "finished") refuse("Judging is finished.");
    set({ joinCode: on ? newCode() : null });
  });
  const join = atomic((code, name) => {
    const s = settings();
    if (!s.joinCode || s.phase === "finished" || cleanCode(code) !== s.joinCode) return null;
    if (get("SELECT count(*) AS n FROM judge").n >= MAX_JUDGES) refuse("The judge list is full. Talk to an organizer.");
    if (s.phase === "setup") clearPlan();
    const clean = text(name, 80, "Your name");
    unique(() => addJudgeRow(clean), "That name is taken. If you've already signed up, ask an organizer for your link.");
    return login(get("SELECT id FROM judge WHERE name = ?", clean).id);
  });

  const setAbsent = atomic((id, absent) => {
    exists("team", id);
    notFinished();
    if (settings().phase === "setup") clearPlan();
    run("UPDATE team SET absent = ? WHERE id = ?", absent ? 1 : 0, id);
  });
  /** For a judge who left or never came. Scores they already gave still count. */
  const setNoShow = atomic((id, noShow) => {
    if (exists("judge", id).removed) refuse("That judge was removed. Put them back first.");
    notFinished();
    if (settings().phase === "setup") clearPlan();
    run("UPDATE judge SET no_show = ? WHERE id = ?", noShow ? 1 : 0, id);
  });
  /** For someone who shouldn't be judging. They're signed out and none of their scores count. */
  const setRemoved = atomic((id, removed) => {
    exists("judge", id);
    notFinished();
    if (settings().phase === "setup") clearPlan();
    run("UPDATE judge SET removed = ?, no_show = ? WHERE id = ?", removed ? 1 : 0, removed ? 1 : 0, id);
    if (removed) freshCode(id);
  });
  const resetCode = atomic((id) => {
    exists("judge", id);
    freshCode(id);
  });
  const freshCode = (id) => {
    run("UPDATE judge SET code = ? WHERE id = ?", newCode(), id);
    run("DELETE FROM session WHERE judge_id = ?", id);
  };

  // ---- The clock ----

  const startRound = atomic(() => {
    const s = settings();
    if (s.phase === "finished") refuse("Judging is finished.");
    if (s.total === 0) refuse("Plan the routes first.");
    if (roundIsOn(s)) refuse("A round is already on.");
    if (s.round >= s.total) refuse("That was the last round.");
    set({ phase: "judging", round: s.round + 1, clock: "running", endsAt: now() + s.roundMinutes * 60_000, leftMs: null });
  });
  const pause = atomic(() => {
    const s = settings();
    if (s.clock !== "running") refuse("No round is running.");
    set({ clock: "paused", leftMs: s.left, endsAt: null });
  });
  const resume = atomic(() => {
    const s = settings();
    if (s.clock !== "paused") refuse("The round isn't paused.");
    set({ clock: "running", endsAt: now() + s.leftMs, leftMs: null });
  });
  const addMinute = atomic(() => {
    const s = settings();
    if (s.clock === "paused") set({ leftMs: s.leftMs + 60_000 });
    else if (s.clock === "running") set({ endsAt: s.endsAt + 60_000 });
    else refuse("No round is on.");
  });
  const endRound = atomic(() => {
    if (!roundIsOn(settings())) refuse("No round is on.");
    set({ clock: "ended", endsAt: null, leftMs: null });
  });

  /** Visits as plain rows, with everything the screens need. */
  const visits = () =>
    all(`SELECT v.id, v.round, v.judge_id AS judgeId, v.team_id AS teamId, v.started_at AS startedAt, v.missing_at AS missingAt,
                t.name AS team, t.table_no AS tableNo, t.url, t.room, t.absent, j.name AS judge, j.prize, j.no_show AS noShow, j.removed,
                s.ratings, s.super_like AS superLike, s.note, s.edited_at AS editedAt
         FROM visit v JOIN team t ON t.id = v.team_id JOIN judge j ON j.id = v.judge_id LEFT JOIN score s ON s.visit_id = v.id
         ORDER BY v.round, t.table_no`).map((v) => ({ ...v, ratings: v.ratings && JSON.parse(v.ratings) }));

  /** Scored, or seen by a judge who can still score it. */
  const counts = (v) => !v.removed && Boolean(v.ratings || (v.startedAt && !v.missingAt && !v.noShow));

  /** Who has seen each team: one group for the main prizes, and one for each prize with its own judges. */
  const coverage = (include) => {
    const s = settings();
    const list = visits().filter(include);
    return [null, ...judgedPrizes()].map((prize) => {
      const seenBy = new Map(teamsFor(prize).map((t) => [t, new Set()]));
      for (const v of list) if (v.prize === prize) seenBy.get(v.teamId)?.add(v.judgeId);
      return { prize, need: prize === null ? s.visits : Math.max(1, Math.min(s.prizeVisits, judgesFor(prize).length)), seenBy };
    });
  };

  /** Add a visit. If this judge missed the same team before, move that visit instead. */
  const place = (round, judge, team) => {
    const old = get("SELECT id FROM visit WHERE judge_id = ? AND team_id = ?", judge, team);
    if (old) run("UPDATE visit SET round = ?, started_at = NULL, missing_at = NULL WHERE id = ?", round, old.id);
    else addVisit(round, judge, team);
  };

  /**
   * Scores can only be compared if shared teams link all the judges. A judge
   * who replaced someone may share none, so send them to a team from the rest.
   */
  /** The judges that shared teams link to the first team's judges. */
  const linkedJudges = (seen) => {
    const linked = new Set(seen[0]?.[1]);
    for (let size = 0; size < linked.size; ) {
      size = linked.size;
      for (const [, judges] of seen) if ([...judges].some((j) => linked.has(j))) judges.forEach((j) => linked.add(j));
    }
    return linked;
  };

  const bridge = (groups, free) => {
    let added = 0;
    for (const { prize, seenBy } of groups) {
      for (let tries = 0; tries < 50; tries++) {
        const seen = [...seenBy].filter(([, judges]) => judges.size > 0);
        const linked = linkedJudges(seen);
        const apart = ([, judges]) => ![...judges].some((j) => linked.has(j));
        if (!seen.some(apart)) break;
        const options = free.filter((j) => j.prize === prize).flatMap(({ id }) =>
          seen.filter((entry) => (linked.has(id) ? apart(entry) : !apart(entry)) && !entry[1].has(id)).map(([team, judges]) => ({ id, team, judges })));
        // A judge who has already seen a team needs one visit. Someone new needs one on each side.
        const option = options.find(({ id }) => seen.some(([, judges]) => judges.has(id))) ?? options[0];
        if (!option) break;
        let round = settings().round + 1;
        while (get("SELECT 1 FROM visit WHERE round = ? AND (judge_id = ? OR team_id = ?)", round, option.id, option.team)) round++;
        place(round, option.id, option.team);
        option.judges.add(option.id);
        added++;
      }
    }
    return added;
  };

  /** What's still missing before the ranking is complete. */
  const gaps = () => {
    const scored = coverage((v) => v.ratings && !v.removed);
    const unlinked = scored.filter(({ seenBy }) => {
      const seen = [...seenBy].filter(([, judges]) => judges.size > 0);
      const linked = linkedJudges(seen);
      return seen.some(([, judges]) => ![...judges].some((j) => linked.has(j)));
    }).map((g) => g.prize ?? "the main prizes");
    const short = scored.flatMap(({ prize, need, seenBy }) =>
      [...seenBy].filter(([, judges]) => judges.size < need).map(([team, judges]) => ({ prize, team: exists("team", team).name, has: judges.size, need })));
    const owed = visits().filter((v) => counts(v) && !v.ratings && !v.absent).map((v) => ({ judge: v.judge, team: v.team }));
    return { short, owed, unlinked };
  };

  /**
   * After the last round, send other judges to the teams that were missed.
   * A visit counts if it is scored, or if its judge did see the team and can
   * still score it. Everything else is planned again in extra rounds. Missed
   * visits are kept, because that judge's phone may still send a score.
   */
  const catchUp = atomic(() => {
    const s = settings();
    if (s.phase !== "judging" || roundIsOn(s)) refuse("Catch-up rounds come after a round has ended.");
    const upcoming = visits().filter((v) => v.round > s.round && !v.ratings);
    if (upcoming.some((v) => !v.absent && !v.noShow) && !s.catchingUp) refuse("Finish the planned rounds first.");
    const missedBy = new Set(); // "judge:team", so a missed team goes to someone else if anyone is free
    for (const v of visits()) {
      if (counts(v)) continue;
      if (v.round <= s.round) missedBy.add(`${v.judgeId}:${v.teamId}`);
      else if (!v.ratings) run("DELETE FROM visit WHERE id = ?", v.id);
    }
    const groups = coverage(counts);
    const free = all("SELECT id, prize FROM judge WHERE no_show = 0 ORDER BY submitted_at IS NOT NULL, id");
    const submitted = all("SELECT id, name FROM judge WHERE submitted_at IS NOT NULL");
    const load = new Map(free.map((j) => [j.id, 0]));
    const missing = () => groups.flatMap(({ prize, need, seenBy }) =>
      [...seenBy].filter(([, judges]) => judges.size < need).map(([team, judges]) => ({ team, judges, prize, short: need - judges.size })))
      .sort((a, b) => b.short - a.short);
    let added = 0;
    for (let round = s.round + 1; missing().length > 0; round++) {
      // Judges and teams already used this round.
      const busy = new Set(all("SELECT judge_id, team_id FROM visit WHERE round = ?", round).flatMap((v) => [v.judge_id, `team ${v.team_id}`]));
      let placed = 0;
      for (const { team, judges, prize } of missing()) {
        if (busy.has(`team ${team}`)) continue;
        const cost = (j) => (missedBy.has(`${j}:${team}`) ? 1000 : 0) + (submitted.some((s) => s.id === j) ? 100 : 0) + load.get(j);
        const judge = free.filter((j) => j.prize === prize && !busy.has(j.id) && !judges.has(j.id)).map((j) => j.id).sort((a, b) => cost(a) - cost(b))[0];
        if (judge === undefined) continue;
        place(round, judge, team);
        judges.add(judge);
        busy.add(judge).add(`team ${team}`);
        load.set(judge, load.get(judge) + 1);
        placed++;
      }
      if (placed === 0 && round > settings().total) break;
      added += placed;
    }
    added += bridge(groups, free);
    set({ catchingUp: true });
    // Someone who already submitted but is needed again can score again.
    const reopened = submitted.filter((j) => get("SELECT 1 FROM visit WHERE judge_id = ? AND round > ?", j.id, s.round));
    for (const j of reopened) run("UPDATE judge SET submitted_at = NULL WHERE id = ?", j.id);
    return { added, reopened: reopened.map((j) => j.name), waiting: visits().filter((v) => counts(v) && !v.ratings && !v.absent).length, unfilled: new Set(missing().map((m) => m.team)).size };
  });

  const finish = atomic((anyway = false) => {
    const s = settings();
    if (s.phase !== "judging" || roundIsOn(s)) refuse("End the round first.");
    const { short, unlinked } = gaps();
    if (short.length > 0 && !anyway) refuse(`${short.length} ${short.length === 1 ? "team doesn't" : "teams don't"} have enough scores yet.`);
    if (unlinked.length > 0 && !anyway) refuse(`Can't rank ${unlinked.join(" or ")} yet, because some judges share no teams with the rest. Plan catch-up rounds.`);
    set({ phase: "finished" });
  });
  const reopen = atomic(() => {
    if (settings().phase !== "finished") refuse("Judging isn't finished.");
    set({ phase: "judging" });
  });

  // ---- Judges ----

  /** A judge's own visit that they may work on now, or a refusal. */
  const openVisit = (judgeId, visitId) => {
    const s = settings();
    const visit = get("SELECT * FROM visit WHERE id = ? AND judge_id = ?", visitId, judgeId) ?? refuse("That isn't one of your teams.");
    const judge = exists("judge", judgeId);
    if (s.phase !== "judging") refuse("Judging isn't open.");
    // A missed visit can be moved to a catch-up round while its first score is still on a phone.
    if (visit.round > s.round && !s.catchingUp) refuse("That round hasn't started yet.");
    if (judge.no_show) refuse("You're marked as not here. Talk to an organizer.");
    if (judge.submitted_at) refuse("You've already submitted your scores.");
    return { s, visit };
  };
  const startVisit = atomic((judgeId, visitId) => {
    const { visit } = openVisit(judgeId, visitId);
    run("UPDATE visit SET started_at = coalesce(started_at, ?), missing_at = NULL WHERE id = ?", now(), visit.id);
  });
  const saveScore = atomic((judgeId, visitId, { ratings, superLike, note, editedAt = now() }) => {
    const { s, visit } = openVisit(judgeId, visitId);
    const valid = (r) => typeof r === "number" && r >= 1 && r <= 10 && Number.isInteger(r * 2);
    if (!Array.isArray(ratings) || ratings.length !== s.criteria.length || !ratings.every(valid)) {
      refuse("Give every criterion a score from 1 to 10.");
    }
    if (note !== undefined && (typeof note !== "string" || note.length > 2000)) refuse("Keep the note under 2,000 characters.");
    if (!Number.isSafeInteger(editedAt)) refuse("That save has no time on it.");
    // Two tabs, or a slow connection, can deliver an old edit after a newer one.
    const saved = get("SELECT edited_at FROM score WHERE visit_id = ?", visit.id);
    if (saved && editedAt < saved.edited_at) refuse("A newer score for this team is already saved, so that one was kept.");
    run("UPDATE visit SET started_at = coalesce(started_at, ?), missing_at = NULL WHERE id = ?", now(), visit.id);
    run(`INSERT INTO score VALUES (?, ?, ?, ?, ?) ON CONFLICT (visit_id) DO UPDATE SET
           ratings = excluded.ratings, super_like = excluded.super_like, note = excluded.note, edited_at = excluded.edited_at`,
      visit.id, JSON.stringify(ratings), superLike === true ? 1 : 0, note ?? "", editedAt);
  });
  const submitScores = atomic((judgeId) => {
    const s = settings();
    if (s.phase !== "judging" || s.round < s.total || roundIsOn(s)) refuse("You can submit after the last round.");
    const left = visits().filter((v) => v.judgeId === judgeId && v.startedAt && !v.absent && !v.ratings).length;
    if (left > 0) refuse(`You still have ${left} ${left === 1 ? "team" : "teams"} to score.`);
    run("UPDATE judge SET submitted_at = ? WHERE id = ?", now(), judgeId);
  });
  const unlockJudge = atomic((id) => {
    exists("judge", id);
    run("UPDATE judge SET submitted_at = NULL WHERE id = ?", id);
  });

  /** A team says nobody came. This only flags it for the organizers. */
  const reportMissing = atomic((teamId) => {
    const s = settings();
    if (!roundIsOn(s)) refuse("There's no round on right now.");
    const visit = get("SELECT * FROM visit WHERE team_id = ? AND round = ?", teamId, s.round) ?? refuse("No judge is due at your table this round.");
    if (visit.started_at) refuse("Your judge has already started.");
    if (s.roundMinutes * 60_000 - s.left < reportAfter(s)) refuse("Give your judge a minute to get there.");
    run("UPDATE visit SET missing_at = coalesce(missing_at, ?) WHERE id = ?", now(), visit.id);
  });

  // ---- What each person can see ----

  const clockView = (s) => ({ event: s.name, phase: s.phase, round: s.round, total: s.total, clock: s.clock, leftMs: s.left, buffer: s.clock === "running" && s.left <= s.bufferSeconds * 1000 });

  const judgeView = (judgeId) => {
    const s = settings();
    const judge = exists("judge", judgeId);
    return {
      ...clockView(s),
      criteria: s.criteria,
      phone: `${s.id}-${judge.id}`, // keeps this judge's unsent scores apart from anyone else's on the same phone
      judge: { id: judge.id, name: judge.name, prize: judge.prize, submitted: judge.submitted_at !== null, noShow: judge.no_show === 1 },
      visits: visits().filter((v) => v.judgeId === judgeId).map((v) => ({
        id: v.id, round: v.round, team: v.team, tableNo: v.tableNo, room: v.room, url: v.url, absent: v.absent === 1, started: v.startedAt !== null,
        score: v.ratings && { ratings: v.ratings, superLike: v.superLike === 1, note: v.note, editedAt: v.editedAt },
      })),
    };
  };

  /** Safe for anyone: no scores, no judge names. */
  const boardView = () => {
    const s = settings();
    const list = visits();
    return {
      ...clockView(s),
      canReport: roundIsOn(s) && s.roundMinutes * 60_000 - s.left >= reportAfter(s),
      teams: all("SELECT id, name, room, table_no AS tableNo FROM team WHERE absent = 0 ORDER BY table_no").map((t) => {
        const mine = list.filter((v) => v.teamId === t.id && !v.noShow);
        const current = mine.find((v) => v.round === s.round && roundIsOn(s));
        const next = mine.find((v) => v.round > s.round);
        return {
          ...t,
          now: !current ? "none" : current.ratings ? "done" : current.startedAt ? "here" : current.missingAt ? "reported" : "due",
          nextRound: next?.round ?? null,
        };
      }),
    };
  };

  const rank = (prize) => {
    const marks = visits().filter((v) => v.ratings && !v.absent && !v.removed && v.prize === prize)
      .map((v) => ({ judge: v.judge, team: v.team, score: mean(v.ratings), superLike: v.superLike === 1 }));
    const scored = new Set(marks.map((m) => m.team));
    const unscored = all("SELECT id, name FROM team ORDER BY table_no").filter((t) => teamsFor(prize).includes(t.id) && !scored.has(t.name)).map((t) => t.name);
    try {
      return { ...scoreTeams(marks), unscored, warning: null };
    } catch (error) {
      return { teams: [], judges: [], unscored, warning: error.message };
    }
  };
  /** Each prize is ranked only on its own judges' scores. */
  const results = () => ({ ...rank(null), prizes: judgedPrizes().map((prize) => ({ prize, ...rank(prize) })) });

  const adminView = () => {
    const s = settings();
    const list = visits();
    return {
      ...clockView(s),
      mainRounds: Math.max(0, ...list.filter((v) => v.prize === null).map((v) => v.round)),
      joinCode: s.joinCode,
      ...(s.phase === "setup" ? { short: [], owed: [], unlinked: [] } : gaps()),
      prizes: allPrizes(),
      settings: { name: s.name, visits: s.visits, prizeVisits: s.prizeVisits, roundMinutes: s.roundMinutes, bufferSeconds: s.bufferSeconds, criteria: s.criteria },
      teams: all("SELECT id, name, room, table_no AS tableNo, absent FROM team ORDER BY table_no").map((t) => ({
        ...t, absent: t.absent === 1, scored: list.filter((v) => v.teamId === t.id && v.prize === null && v.ratings && !v.removed).length,
      })),
      judges: all("SELECT id, name, code, prize, no_show, removed, submitted_at FROM judge ORDER BY prize IS NOT NULL, prize, id").map((j) => ({
        id: j.id, name: j.name, code: j.code, prize: j.prize, noShow: j.no_show === 1, removed: j.removed === 1, submitted: j.submitted_at !== null,
      })),
      visits: list.map((v) => ({
        id: v.id, round: v.round, judgeId: v.judgeId, team: v.team, tableNo: v.tableNo,
        status: v.removed ? "removed" : v.ratings ? "scored" : v.absent ? "absent" : v.missingAt ? "missing" : v.startedAt ? "judging" : v.round < s.round || (v.round === s.round && s.clock === "ended") ? "missed" : "todo",
      })),
    };
  };

  const scoresCsv = () => {
    const { criteria } = settings();
    return toCsv([
      ["round", "judge", "prize", "team", "score", "super_like", ...criteria, "note", "counts"],
      ...visits().filter((v) => v.ratings).map((v) => [v.round, v.judge, v.prize ?? "", v.team, mean(v.ratings), v.superLike ? "yes" : "", ...v.ratings, v.note, v.removed ? "no, judge removed" : v.absent ? "no, team not here" : "yes"]),
    ]);
  };

  // ---- Logging in ----

  const login = (judgeId) => {
    const token = randomBytes(32).toString("base64url");
    run("DELETE FROM session WHERE expires_at < ?", now());
    run("INSERT INTO session VALUES (?, ?, ?)", hash(token), judgeId, now() + SESSION_MS);
    return token;
  };
  const loginJudge = (code) => {
    const judge = get("SELECT id FROM judge WHERE code = ?", cleanCode(code));
    return judge ? login(judge.id) : null;
  };
  /** Who a session token belongs to: { judgeId: null } is an organizer. */
  const whoIs = (token) => {
    const row = token && get("SELECT judge_id FROM session WHERE token_hash = ? AND expires_at > ?", hash(token), now());
    return row ? { judgeId: row.judge_id } : null;
  };
  const logout = (token) => token && run("DELETE FROM session WHERE token_hash = ?", hash(token));

  return {
    configure, importTeams, importJudges, plan, addTeam, addJudge, setPrize, setJoining, join, setAbsent, setNoShow, setRemoved, expectRound, resetCode, unlockJudge,
    startRound, pause, resume, addMinute, endRound, catchUp, finish, reopen,
    startVisit, saveScore, submitScores, reportMissing,
    judgeView, boardView, adminView, results, scoresCsv,
    loginOrganizer: () => login(null), loginJudge, whoIs, logout,
    close: () => db.close(),
  };
}
