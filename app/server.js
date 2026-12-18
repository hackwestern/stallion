#!/usr/bin/env node
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { mkdirSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { judgeRows, resultRows, toCsv } from "../src/index.js";
import { openEvent, Refused } from "./event.js";

const PAGES = {
  "/": "board.html", "/judge": "judge.html", "/organizer": "organizer.html",
  "/app.css": "app.css", "/common.js": "common.js", "/board.js": "board.js", "/judge.js": "judge.js", "/organizer.js": "organizer.js",
};
const TYPES = { html: "text/html", css: "text/css", js: "text/javascript" };
const HEADERS = {
  "Content-Security-Policy": "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "Cache-Control": "no-store",
};
const MAX_BODY = 2_000_000;
const digest = (value) => createHash("sha256").update(String(value ?? "")).digest();

class Http extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

/**
 * @param {ReturnType<typeof openEvent>} event
 * @param {{ password: string, trustProxy?: boolean, now?: () => number }} options
 */
export function createApp(event, { password, trustProxy = false, now = Date.now }) {
  const files = Object.fromEntries(Object.entries(PAGES).map(([path, file]) => [path, {
    body: readFileSync(new URL(`./public/${file}`, import.meta.url)), type: TYPES[file.split(".").pop()],
  }]));

  // Only wrong guesses count, so a room of judges on one network isn't locked out.
  const guesses = new Map();
  const tooMany = (ip) => (guesses.get(ip) ?? []).filter((t) => t > now() - 60_000).length >= 20;
  const wrongGuess = (ip) => {
    if (guesses.size > 10_000) guesses.clear();
    guesses.set(ip, [...(guesses.get(ip) ?? []).filter((t) => t > now() - 60_000), now()]);
  };

  const signIn = (req, res, attempt, message) => {
    const forwarded = trustProxy && req.headers["x-forwarded-for"]?.split(",").pop().trim();
    const ip = forwarded || req.socket.remoteAddress;
    if (tooMany(ip)) throw new Http(429, "Too many wrong tries. Wait a minute.");
    const token = attempt();
    if (!token) {
      wrongGuess(ip);
      throw new Http(401, message);
    }
    const secure = req.socket.encrypted || (trustProxy && req.headers["x-forwarded-proto"] === "https");
    res.setHeader("Set-Cookie", `stallion=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=259200${secure ? "; Secure" : ""}`);
  };

  const anyone = {
    "GET /api/board": () => event.boardView(),
    "POST /api/board/missing": ({ body }) => event.reportMissing(id(body.team)),
    "POST /api/judge/login": ({ req, res, body }) => signIn(req, res, () => event.loginJudge(body.code), "That code didn't work. Check it with an organizer."),
    "POST /api/organizer/login": ({ req, res, body }) =>
      signIn(req, res, () => (timingSafeEqual(digest(body.password), digest(password)) ? event.loginOrganizer() : null), "Wrong password."),
    "POST /api/logout": ({ res, token }) => {
      event.logout(token);
      res.setHeader("Set-Cookie", "stallion=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0");
    },
  };
  const judge = {
    "GET /api/judge": ({ judgeId }) => event.judgeView(judgeId),
    "POST /api/judge/start": ({ judgeId, body }) => event.startVisit(judgeId, id(body.visit)),
    "POST /api/judge/score": ({ judgeId, body }) => event.saveScore(judgeId, id(body.visit), body),
    "POST /api/judge/submit": ({ judgeId }) => event.submitScores(judgeId),
  };
  const csv = (name, text) => ({ csv: name, text });
  const organizer = {
    "GET /api/organizer": () => event.adminView(),
    "GET /api/organizer/results": () => event.results(),
    "GET /api/organizer/results.csv": () => csv("results.csv", toCsv(resultRows(event.results()))),
    "GET /api/organizer/judges.csv": () => csv("judge-offsets.csv", toCsv(judgeRows(event.results()))),
    "GET /api/organizer/scores.csv": () => csv("scores.csv", event.scoresCsv()),
    "POST /api/organizer/settings": ({ body }) => event.configure(body),
    "POST /api/organizer/teams": ({ body }) => event.importTeams(String(body.csv ?? "")),
    "POST /api/organizer/judges": ({ body }) => event.importJudges(String(body.csv ?? "")),
    "POST /api/organizer/plan": () => event.plan(),
    "POST /api/organizer/add-team": ({ body }) => event.addTeam(body.name),
    "POST /api/organizer/add-judge": ({ body }) => event.addJudge(body.name),
    "POST /api/organizer/absent": ({ body }) => event.setAbsent(id(body.id), body.value === true),
    "POST /api/organizer/no-show": ({ body }) => event.setNoShow(id(body.id), body.value === true),
    "POST /api/organizer/new-code": ({ body }) => event.resetCode(id(body.id)),
    "POST /api/organizer/unlock": ({ body }) => event.unlockJudge(id(body.id)),
    "POST /api/organizer/start": () => event.startRound(),
    "POST /api/organizer/pause": () => event.pause(),
    "POST /api/organizer/resume": () => event.resume(),
    "POST /api/organizer/add-minute": () => event.addMinute(),
    "POST /api/organizer/end": () => event.endRound(),
    "POST /api/organizer/catch-up": () => event.catchUp(),
    "POST /api/organizer/finish": () => event.finish(),
    "POST /api/organizer/reopen": () => event.reopen(),
  };

  async function handle(req, res) {
    const { pathname } = new URL(req.url, "http://localhost");
    const file = Object.hasOwn(files, pathname) && files[pathname];
    if (file && req.method === "GET") {
      res.writeHead(200, { ...HEADERS, "Content-Type": `${file.type}; charset=utf-8` });
      return res.end(file.body);
    }
    if (pathname === "/healthz") return send(res, 200, { ok: true });

    const route = `${req.method} ${pathname}`;
    const token = /(?:^|;\s*)stallion=([\w-]+)/.exec(req.headers.cookie ?? "")?.[1];
    const who = event.whoIs(token);
    const pick = (routes) => Object.hasOwn(routes, route) && routes[route];
    let action = pick(anyone);
    if (!action && (action = pick(judge)) && !who?.judgeId) throw new Http(401, "Sign in with your judge code.");
    if (!action && (action = pick(organizer)) && who?.judgeId !== null) throw new Http(401, "Sign in as an organizer.");
    if (!action) throw new Http(404, "Not found.");

    const body = req.method === "POST" ? await readBody(req) : {};
    const result = action({ req, res, body, token, judgeId: who?.judgeId });
    if (result?.csv) {
      res.writeHead(200, { ...HEADERS, "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${result.csv}"` });
      return res.end(result.text);
    }
    send(res, 200, result ?? { ok: true });
  }

  return createServer((req, res) => {
    handle(req, res).catch((error) => {
      const status = error.status ?? (error instanceof Refused ? 400 : 500);
      if (status === 500) console.error(error);
      if (!res.headersSent) send(res, status, { error: status === 500 ? "Something went wrong. Try again." : error.message });
    });
  });
}

function id(value) {
  if (!Number.isSafeInteger(value)) throw new Refused("That id isn't valid.");
  return value;
}

function send(res, status, body) {
  res.writeHead(status, { ...HEADERS, "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(body));
}

/** JSON only, from our own pages only. Together with the strict cookie this stops other sites posting as you. */
async function readBody(req) {
  const { origin, host } = req.headers;
  if (origin && URL.parse(origin)?.host !== host) throw new Http(403, "That request came from another site.");
  if (!/^application\/json\b/.test(req.headers["content-type"] ?? "")) throw new Http(415, "Send JSON.");
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY * 10) req.destroy();
    else if (size <= MAX_BODY) chunks.push(chunk);
  }
  // Read to the end first, so the browser gets this answer and not a dropped connection.
  if (size > MAX_BODY) throw new Http(413, "That's too big.");
  let body;
  try {
    body = JSON.parse(Buffer.concat(chunks).toString() || "{}");
  } catch {
    throw new Http(400, "That isn't valid JSON.");
  }
  if (typeof body !== "object" || body === null || Array.isArray(body)) throw new Http(400, "Send a JSON object.");
  return body;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const folder = process.env.STALLION_DATA ?? "data";
  const port = Number(process.env.PORT ?? 3000);
  const password = process.env.STALLION_PASSWORD || randomBytes(9).toString("base64url");
  if (password.length < 8) {
    console.error("STALLION_PASSWORD must be at least 8 characters.");
    process.exit(1);
  }
  mkdirSync(folder, { recursive: true });
  const app = createApp(openEvent(join(folder, "stallion.db")), { password, trustProxy: process.env.TRUST_PROXY === "1" });
  app.listen(port, () => {
    console.log(`Stallion is running.\n  Organizers: http://localhost:${port}/organizer\n  Judges:     http://localhost:${port}/judge\n  Teams:      http://localhost:${port}/`);
    if (!process.env.STALLION_PASSWORD) console.log(`\nOrganizer password: ${password}\nSet STALLION_PASSWORD to choose your own. This one changes every restart.`);
  });
}
