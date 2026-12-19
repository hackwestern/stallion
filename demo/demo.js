/** The real app without a server: each screen's requests are answered in this page. */
import { openEvent, Refused } from "../app/event.js";
import { routes } from "../app/routes.js";

const $ = (selector) => document.querySelector(selector);
const SCREENS = [["organizer", "Organizer"], ["judge", "Your phone as a judge"], ["board", "What teams see"]];
const TEAMS = `team,room,prizes
Snack Radar,Atrium,
Bus Buddy,Atrium,Best Accessibility Hack
Lecture Loop,Atrium,
Plant Parent,Atrium,
Sign Along,Atrium,Best Accessibility Hack
Rent Splitter,Atrium,
Night Walk,Atrium,
Pill Pal,Atrium,Best Accessibility Hack
Chess Coach,Atrium,
Lost and Found,Atrium,
Quiet Corner,Gym,Best Accessibility Hack
Fridge Chef,Gym,
Study Streak,Gym,
Read It To Me,Gym,Best Accessibility Hack
Ride Share Rink,Gym,
Garden Grid,Gym,
Tab Tamer,Gym,
Clear Captions,Gym,Best Accessibility Hack
Trail Mix,Gym,
Budget Beaver,Gym,`;
// How much each judge adds to or takes off a fair score.
const JUDGES = { Amara: 0, Ben: -2, Chloe: 1.5, Dev: 0, Elena: -0.5, Farid: 1, Grace: 0, Hugo: -1 };
const PRIZE_JUDGE = "Imani";

let event;
let api;
let you;
let quality;

const clamp = (n) => Math.min(10, Math.max(1, Math.round(n * 2) / 2));
function botScores(visit) {
  const judge = event.adminView().judges.find((j) => j.id === visit.judgeId).name;
  const ratings = event.adminView().settings.criteria.map(() => clamp((quality.get(visit.team) ?? 5) + (JUDGES[judge] ?? 0) + Math.random() * 1.5 - 0.75));
  event.saveScore(visit.judgeId, visit.id, { ratings, superLike: quality.get(visit.team) > 7.5 && Math.random() < 0.5 });
}
const thisRound = () => {
  const { visits, round } = event.adminView();
  return visits.filter((v) => v.round === round && v.status !== "absent");
};

function begin() {
  event = openEvent(":memory:");
  api = routes(event);
  event.configure({ name: "Demo Hacks", roundMinutes: 5 });
  event.importTeams(TEAMS);
  event.importJudges(["judge,prize", ...Object.keys(JUDGES).map((j) => `${j},`), `${PRIZE_JUDGE},Best Accessibility Hack`].join("\n"));
  event.plan();
  const { teams, judges, visits: planned } = event.adminView();
  you = judges[0].id;
  quality = new Map(teams.map((t, i) => [t.name, 3 + ((i * 7) % teams.length) * (5.5 / teams.length)]));
  // Two rounds are done, with one visit missed. The third has just started.
  for (let round = 1; round <= 2; round++) {
    event.startRound();
    const visits = thisRound();
    const missed = round === 1 ? planned.find((v) => v.round === 1 && v.judgeId === judges[4].id) : null;
    for (const v of visits) if (v.id !== missed?.id) botScores(v);
    event.endRound();
  }
  event.startRound();
  openScreens();
}

/** One of the other judges arrives at a table, or finishes there. */
function botTurn() {
  const { clock, phase, judges } = event.adminView();
  if (clock !== "running" || phase !== "judging") return;
  const here = new Set(judges.filter((j) => !j.noShow && !j.submitted && j.name in { ...JUDGES, [PRIZE_JUDGE]: 0 }).map((j) => j.id));
  const todo = thisRound().filter((v) => v.judgeId !== you && here.has(v.judgeId) && ["todo", "missing", "judging"].includes(v.status));
  const visit = todo[Math.floor(Math.random() * todo.length)];
  if (!visit) return;
  if (visit.status === "judging") botScores(visit);
  else event.startVisit(visit.judgeId, visit.id);
}

function skipToResults() {
  const { phase } = event.adminView();
  if (phase === "finished") return;
  if (event.adminView().total === 0) event.plan();
  const here = new Set(event.adminView().judges.filter((j) => !j.noShow && !j.submitted).map((j) => j.id));
  const play = () => {
    for (const v of thisRound()) if (here.has(v.judgeId) && v.status !== "scored") botScores(v);
    if (["running", "paused"].includes(event.adminView().clock)) event.endRound();
  };
  if (phase === "judging") play();
  do {
    while (event.adminView().round < event.adminView().total) {
      event.startRound();
      play();
    }
  } while (event.catchUp().added > 0);
  event.finish(true);
  openScreens();
}

/** Answers a request the way app/server.js would. Each screen can only use its own routes. */
async function answer(screen, path, { method = "GET", body } = {}) {
  const key = `${method} ${new URL(path, "http://demo").pathname}`;
  const reply = (status, data) => new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });
  const run = { ...api.anyone, ...(screen === "judge" ? api.judge : screen === "organizer" ? api.organizer : {}) }[key];
  if (!run) return reply(400, { error: "The demo can't do that." });
  try {
    return reply(200, run({ judgeId: you, body: body ? JSON.parse(body) : {} }) ?? { ok: true });
  } catch (error) {
    if (!(error instanceof Refused)) console.error(error);
    return reply(400, { error: error instanceof Refused ? error.message : "Something went wrong. Try again." });
  }
}

async function openScreens() {
  localStorage.removeItem("stallion-outbox");
  for (const key of Object.keys(localStorage)) if (key.startsWith("stallion-draft-")) localStorage.removeItem(key);
  const figures = await Promise.all(SCREENS.map(async ([name, title]) => {
    const page = await (await fetch(`../app/public/${name}.html`)).text();
    const frame = document.createElement("iframe");
    frame.title = title;
    // Sign-in links and codes need a real server, so they are hidden here.
    const setup = `<base href="${new URL("../app/public/", location.href).href}"><style>.share, .sign { display: none; }</style>
      <script>window.fetch = (path, options) => parent.stallionAnswer("${name}", path, options);</` + "script>";
    frame.srcdoc = page.replace("<head>", `<head>${setup}`);
    frame.onload = () => frame.contentDocument.addEventListener("click", (click) => download(name, click));
    const figure = document.createElement("figure");
    figure.id = name;
    const caption = document.createElement("figcaption");
    caption.textContent = title;
    figure.append(caption, frame);
    return figure;
  }));
  $("#screens").replaceChildren(...figures);
  show($("nav [aria-pressed=true]").dataset.screen);
}

/** Downloads are links to the server, so make the file here instead. */
async function download(screen, click) {
  const link = click.target.closest?.("a[download]");
  if (!link) return;
  click.preventDefault();
  const { csv, text } = await (await answer(screen, link.getAttribute("href"))).json();
  const url = URL.createObjectURL(new Blob([text], { type: "text/csv" }));
  Object.assign(document.createElement("a"), { href: url, download: csv }).click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** On a phone, one screen at a time. */
function show(screen) {
  for (const button of document.querySelectorAll("nav button")) button.setAttribute("aria-pressed", String(button.dataset.screen === screen));
  for (const figure of document.querySelectorAll("figure")) figure.toggleAttribute("data-off", figure.id !== screen);
}

window.stallionAnswer = answer;
$("nav").replaceChildren(...[["organizer", "Organizer"], ["judge", "Judge"], ["board", "Teams"]].map(([screen, text]) => {
  const button = Object.assign(document.createElement("button"), { type: "button", textContent: text, onclick: () => show(screen) });
  button.dataset.screen = screen;
  button.setAttribute("aria-pressed", String(screen === "organizer"));
  return button;
}));
$("#restart").onclick = begin;
$("#finish").onclick = skipToResults;
begin();
setInterval(botTurn, 2000);
