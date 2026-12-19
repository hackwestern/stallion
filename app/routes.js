import { judgeRows, resultRows, toCsv } from "../src/index.js";
import { Refused } from "./event.js";

const id = (value) => {
  if (!Number.isSafeInteger(value)) throw new Refused("That id isn't valid.");
  return value;
};
/** Results as rows. Anything that couldn't be ranked is listed, never left out. */
const ranking = (result) => [
  ...resultRows(result),
  ...(result.warning ? [["", `Can't rank: ${result.warning}`]] : []),
  ...result.unscored.map((team) => ["No scores", team]),
];
const prizesCsv = (prizes) => toCsv([
  ["Prize", ...resultRows({ teams: [] })[0]],
  ...prizes.flatMap((p) => ranking(p).slice(1).map((row) => [p.prize, ...row])),
]);

/**
 * What each kind of person can ask for, except signing in and out. The server
 * checks who is asking. The demo in demo/ uses the same list without a server.
 * @param {ReturnType<typeof import("./event.js").openEvent>} event
 */
export function routes(event) {
  const anyone = {
    "GET /api/board": () => event.boardView(),
    "POST /api/board/missing": ({ body }) => event.reportMissing(id(body.team)),
  };
  const judge = {
    "GET /api/judge": ({ judgeId }) => event.judgeView(judgeId),
    "POST /api/judge/start": ({ judgeId, body }) => event.startVisit(judgeId, id(body.visit)),
    "POST /api/judge/score": ({ judgeId, body }) => event.saveScore(judgeId, id(body.visit), body),
    "POST /api/judge/submit": ({ judgeId }) => event.submitScores(judgeId),
  };
  /** Clock buttons say which round they were shown for. */
  const inRound = (run) => ({ body }) => {
    event.expectRound(body.round);
    return run(body);
  };
  const csv = (name, text) => ({ csv: name, text });
  const organizer = {
    "GET /api/organizer": () => event.adminView(),
    "GET /api/organizer/results": () => event.results(),
    "GET /api/organizer/results.csv": () => csv("results.csv", toCsv(ranking(event.results()))),
    "GET /api/organizer/prizes.csv": () => csv("prizes.csv", prizesCsv(event.results().prizes)),
    "GET /api/organizer/judges.csv": () => csv("judge-offsets.csv", toCsv(judgeRows(event.results()))),
    "GET /api/organizer/scores.csv": () => csv("scores.csv", event.scoresCsv()),
    "POST /api/organizer/settings": ({ body }) => event.configure(body),
    "POST /api/organizer/teams": ({ body }) => event.importTeams(String(body.csv ?? "")),
    "POST /api/organizer/judges": ({ body }) => event.importJudges(String(body.csv ?? "")),
    "POST /api/organizer/plan": () => event.plan(),
    "POST /api/organizer/add-team": ({ body }) => event.addTeam(body.name),
    "POST /api/organizer/add-judge": ({ body }) => event.addJudge(body.name),
    "POST /api/organizer/prize": ({ body }) => event.setPrize(id(body.id), typeof body.prize === "string" ? body.prize : null),
    "POST /api/organizer/joining": ({ body }) => event.setJoining(body.on === true),
    "POST /api/organizer/absent": ({ body }) => event.setAbsent(id(body.id), body.value === true),
    "POST /api/organizer/no-show": ({ body }) => event.setNoShow(id(body.id), body.value === true),
    "POST /api/organizer/remove": ({ body }) => event.setRemoved(id(body.id), body.value === true),
    "POST /api/organizer/new-code": ({ body }) => event.resetCode(id(body.id)),
    "POST /api/organizer/unlock": ({ body }) => event.unlockJudge(id(body.id)),
    "POST /api/organizer/start": inRound(() => event.startRound()),
    "POST /api/organizer/pause": inRound(() => event.pause()),
    "POST /api/organizer/resume": inRound(() => event.resume()),
    "POST /api/organizer/add-minute": inRound(() => event.addMinute()),
    "POST /api/organizer/end": inRound(() => event.endRound()),
    "POST /api/organizer/catch-up": inRound(() => event.catchUp()),
    "POST /api/organizer/finish": inRound((body) => event.finish(body.anyway === true)),
    "POST /api/organizer/reopen": () => event.reopen(),
  };
  return { anyone, judge, organizer };
}
