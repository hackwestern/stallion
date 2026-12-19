import { $, action, api, countdown, el, poll, roundText, syncClock, toast } from "./common.js";
import { qrCode } from "./qr.js";

let state = null;
let shown = "";
let results = null;

const call = (path, body = {}, done) => async () => {
  const answer = await api(`/organizer/${path}`, body);
  done?.();
  await refresh(true);
  return answer;
};
const card = (title, ...children) => el("section", { class: "card stack" }, el("h2", { text: title }), ...children);
const table = (heads, rows) => el("div", { class: "scroll", tabindex: "0" }, el("table", {},
  el("thead", {}, el("tr", {}, heads.map((h) => (h instanceof Node ? h : el("th", { scope: "col", text: h }))))),
  el("tbody", {}, rows.map((cells) => el("tr", {}, cells.map((c) => (c instanceof HTMLTableCellElement ? c : el("td", {}, c ?? ""))))))));
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function signIn(message = "") {
  state = null;
  shown = "";
  const password = el("input", { type: "password", autocomplete: "current-password", required: true });
  const form = el("form", { class: "card stack narrow" }, el("h1", { text: "Organizer sign in" }), el("label", {}, "Password", password),
    message && el("p", { class: "red", text: message }), el("button", { class: "main wide", text: "Sign in" }));
  form.onsubmit = async (event) => {
    event.preventDefault();
    try {
      await api("/organizer/login", { password: password.value });
      await refresh(true);
    } catch (error) {
      signIn(error.message);
    }
  };
  $("app").replaceChildren(form);
}

// ---- Before judging ----

function settingsCard() {
  const s = state.settings;
  const input = (name, value, props = {}) => el("input", { name, value: String(value), required: true, ...props });
  const form = el("form", { class: "stack" },
    el("label", {}, "Event name", input("name", s.name, { maxlength: "80" })),
    el("div", { class: "fields" },
      el("label", {}, "Judges per team", input("visits", s.visits, { type: "number", min: "1", max: "10" })),
      state.prizes.length > 0 && el("label", {}, "Judges per team for prizes", input("prizeVisits", s.prizeVisits, { type: "number", min: "2", max: "10" })),
      el("label", {}, "Minutes per round", input("roundMinutes", s.roundMinutes, { type: "number", min: "1", max: "60" })),
      el("label", {}, "Buffer, in seconds", input("bufferSeconds", s.bufferSeconds, { type: "number", min: "0", max: "600" }))),
    el("label", {}, "What judges score", el("small", { text: "One per line. Each gets 1 to 10." }), el("textarea", { name: "criteria", value: s.criteria.join("\n") })),
    el("div", {}, el("button", { text: "Save settings" })));
  form.onsubmit = async (event) => {
    event.preventDefault();
    const data = Object.fromEntries(new FormData(form));
    try {
      await call("settings", {
        name: data.name, visits: Number(data.visits), ...(data.prizeVisits && { prizeVisits: Number(data.prizeVisits) }), roundMinutes: Number(data.roundMinutes), bufferSeconds: Number(data.bufferSeconds),
        criteria: data.criteria.split("\n").map((c) => c.trim()).filter(Boolean),
      })();
      toast("Settings saved.");
    } catch (error) {
      toast(error.message);
    }
  };
  return card("1. Settings", form);
}

function importCard(title, kind, hint, count) {
  const box = el("textarea", { "aria-label": title, placeholder: hint });
  const file = el("input", { type: "file", accept: ".csv,text/csv,text/plain", "aria-label": `${title} file` });
  file.onchange = async () => file.files[0] && (box.value = await file.files[0].text());
  return card(title,
    count > 0 && el("p", { class: "pill good", text: plural(count, kind) }),
    file, box,
    action(count > 0 ? "Replace the list" : "Add them", async () => {
      if (count > 0 && !confirm(`Replace all ${count}?`)) return;
      const { added, drafts } = await call(`${kind}s`, { csv: box.value }, () => (box.value = ""))();
      toast(`Added ${plural(added, kind)}.${drafts ? ` Skipped ${plural(drafts, "draft")}.` : ""}`);
    }));
}

const judgeLink = (code) => new URL(`judge#${code}`, document.baseURI).href;

/** Judges scan this with their phones and type their own name. */
function joinCard() {
  if (!state.joinCode) {
    return state.phase !== "finished" && el("div", { class: "share" }, action("Let judges sign up with a QR code", call("joining", { on: true })));
  }
  const link = judgeLink(`join-${state.joinCode}`);
  const squares = qrCode(link);
  const picture = squares && el("canvas", { class: "qr", width: squares.length + 8, height: squares.length + 8, role: "img", "aria-label": "QR code for judges to sign up" });
  if (picture) {
    const pen = picture.getContext("2d");
    pen.fillStyle = "#fff";
    pen.fillRect(0, 0, picture.width, picture.height);
    pen.fillStyle = "#000";
    squares.forEach((row, y) => row.forEach((on, x) => on && pen.fillRect(x + 4, y + 4, 1, 1)));
  }
  return el("div", { class: "share stack" },
    picture,
    el("p", { class: "soft small", text: "Anyone with this code can sign up as a judge, so only show it to judges. Check the list, then close it." }),
    el("div", { class: "row" }, action("Copy sign-up link", async () => {
      await navigator.clipboard.writeText(link);
      toast("Copied.");
    }), action("Close sign-up", call("joining", { on: false }))));
}

function planCard() {
  const s = state.settings;
  const ready = state.teams.length > 0 && state.judges.length > 0;
  const length = state.total * s.roundMinutes;
  const extra = state.total - state.mainRounds;
  return card("4. Routes",
    state.total === 0
      ? el("p", { class: "soft", text: ready ? "Work out who each judge visits, and how long it will take." : "Add teams and judges first." })
      : el("div", {}, el("p", { class: "team", text: `${plural(state.total, "round")}, ${length} minutes` }),
        el("p", { class: "soft", text: `Start now and you're done by ${finishTime()}. Two judges are never at the same team.` }),
        extra > 0 && el("p", { class: "soft", text: `${plural(extra, "round")} of that ${extra === 1 ? "is" : "are"} only for prizes. Add prize judges to make it shorter.` })),
    el("div", { class: "row" }, (() => {
      const button = action(state.total === 0 ? "Plan routes" : "Plan again", call("plan"), state.total === 0 ? "main" : "");
      button.disabled = !ready;
      return button;
    })(), state.total > 0 && action("Start round 1", async () => confirm("Start judging? Teams, judges and settings lock once round 1 starts.") && call("start", { round: 0 })(), "main")));
}

// ---- During judging ----

function finishTime() {
  const left = (state.total - state.round) * state.settings.roundMinutes * 60_000 + state.leftMs;
  return new Date(Date.now() + left).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

function controlCard() {
  const on = ["running", "paused"].includes(state.clock);
  const here = state.visits.filter((v) => v.round === state.round && v.status !== "absent");
  const done = here.filter((v) => v.status === "scored").length;
  const open = state.visits.filter((v) => v.status === "missed" || v.status === "missing").length;
  const last = state.round >= state.total;
  const round = { round: state.round };
  const names = (list) => `${list.slice(0, 6).join(", ")}${list.length > 6 ? ` and ${list.length - 6} more` : ""}`;
  const owed = last && !on ? state.owed : [];
  const short = last && !on ? state.short : [];
  const unlinked = last && !on ? state.unlinked : [];
  const buttons = state.phase === "finished" ? [action("Reopen judging", call("reopen"))] : [
    !on && !last && action(`Start round ${state.round + 1}`, call("start", round), "main"),
    state.clock === "running" && action("Pause", call("pause", round)),
    state.clock === "paused" && action("Resume", call("resume", round), "main"),
    on && action("Add 1 minute", call("add-minute", round)),
    on && action("End round", async () => confirm("End this round for everyone?") && call("end", round)()),
    !on && last && action("Plan catch-up rounds", async () => {
      const { added, waiting, unfilled, reopened } = await call("catch-up", round)();
      toast(added ? `Added ${plural(added, "visit")}.${unfilled ? ` ${plural(unfilled, "team")} will still be short.` : ""}${reopened.length > 0 ? ` ${names(reopened)} had already submitted, so tell them.` : ""}` : unfilled ? "No free judge is left for those teams." : waiting ? "Every team was visited. Some scores still have to be saved." : "Every team has enough scores.");
    }, short.length > owed.length || unlinked.length > 0 ? "main" : ""),
    !on && last && action("Finish judging", async () => {
      const missing = short.length > 0 ? `${plural(short.length, "team doesn't", "teams don't")} have enough scores: ${names(short.map((t) => t.team))}.\n\nFinish anyway?` : unlinked.length > 0 ? `${names(unlinked)} can't be ranked yet.\n\nFinish anyway?` : "Finish judging?";
      if (confirm(`${missing} Judges won't be able to change scores.`)) await call("finish", { ...round, anyway: short.length + unlinked.length > 0 })();
    }, short.length + unlinked.length > 0 ? "" : "main"),
  ];
  return el("section", { class: "card stack" },
    el("div", { class: "row between" },
      el("div", {}, el("h2", { text: roundText(state) }), state.phase === "judging" && (on || !last) && el("p", { class: "soft", text: `Done by ${finishTime()} if you keep this pace` })),
      on && countdown(state)),
    state.phase === "judging" && el("p", { text: `${done} of ${here.length} teams scored this round` }),
    owed.length > 0 && el("p", { class: "alert", text: `Waiting for scores: ${names(owed.map((o) => `${o.judge} for ${o.team}`))}. Ask them to save. If they've left, mark them "Not here", then plan catch-up rounds.` }),
    short.length > owed.length && el("p", { class: "alert", text: `Too few scores: ${names(short.map((t) => `${t.team} has ${t.has} of ${t.need}${t.prize ? ` for ${t.prize}` : ""}`))}.` }),
    unlinked.length > 0 && el("p", { class: "alert", text: `Can't rank ${names(unlinked)} yet, because some judges share no teams with the rest. Plan catch-up rounds to fix it.` }),
    !last && open > 0 && el("p", { class: "alert", text: `${plural(open, "visit")} missed so far. Catch-up rounds after the last round will cover ${open === 1 ? "it" : "them"}.` }),
    el("div", { class: "row" }, buttons));
}

function gridCard() {
  const rounds = Array.from({ length: state.total }, (_, i) => i + 1);
  const by = new Map(state.visits.map((v) => [`${v.judgeId}:${v.round}`, v]));
  return card("Who goes where", el("p", { class: "soft small", text: "Green is scored, blue is being judged, orange was missed." }), table(
    ["Judge", ...rounds.map((r) => el("th", { scope: "col", class: r === state.round ? "now" : "", text: `Round ${r}` }))],
    state.judges.map((j) => [el("th", { scope: "row" }, j.name, j.prize && el("span", { class: "name soft", text: j.prize })), ...rounds.map((r) => {
      const v = by.get(`${j.id}:${r}`);
      return v ? el("td", { class: v.status, title: `${v.team}: ${v.status}` }, el("strong", { text: String(v.tableNo) }), el("span", { class: "name soft", text: v.team })) : el("td", { class: "soft", text: "Free" });
    })])));
}

function peopleCards() {
  const add = (label, path) => {
    const name = el("input", { "aria-label": label, placeholder: label });
    return el("div", { class: "fields" }, name, action("Add", async () => {
      await call(path, { name: name.value }, () => (name.value = ""))();
      toast(state.phase === "setup" ? "Added. Plan the routes again." : "Added. Catch-up rounds will include them.");
    }));
  };
  const judging = state.phase !== "setup";
  const hasPrizes = state.prizes.length > 0;
  const hasRooms = state.teams.some((t) => t.room);
  const prizePicker = (j) => {
    if (state.phase === "finished" || (judging && state.visits.some((v) => v.judgeId === j.id))) return j.prize ?? "Main";
    const options = [...new Set([...state.prizes, j.prize].filter(Boolean))];
    const select = el("select", { "aria-label": `What ${j.name} judges` }, el("option", { value: "", text: "Main" }), options.map((p) => el("option", { value: p, text: p })));
    select.value = j.prize ?? "";
    select.onchange = () => call("prize", { id: j.id, prize: select.value || null })().catch((error) => toast(error.message));
    return select;
  };
  return el("div", { class: "two" },
    card("Judges", joinCard(), el("p", { class: "soft small", text: "Send each judge their link. It signs them in." }), state.judges.length > 0 && table(["Name", ...(hasPrizes ? ["Judges"] : []), "Code", "", ""], state.judges.map((j) => [
      el("span", { class: j.removed ? "gone" : "", text: j.name }), ...(hasPrizes ? [prizePicker(j)] : []), el("code", { text: j.code }),
      action("Copy link", async () => {
        await navigator.clipboard.writeText(judgeLink(j.code));
        toast(`Copied ${j.name}'s link.`);
      }, "small share"),
      el("span", { class: "row" },
        j.submitted && action("Let them edit", call("unlock", { id: j.id }), "small"),
        !j.removed && action(j.noShow ? "Mark here" : "Not here", call("no-show", { id: j.id, value: !j.noShow }), "small"),
        state.phase !== "finished" && action(j.removed ? "Put back" : "Remove", async () => (j.removed || confirm(`Remove ${j.name}? They're signed out and none of their scores count. If they only left early, use "Not here" instead.`)) && call("remove", { id: j.id, value: !j.removed })(), "small"),
        !j.removed && action("New code", async () => confirm(`Give ${j.name} a new code? Their old link stops working.`) && call("new-code", { id: j.id })(), "small")),
    ])), add("Another judge's name", "add-judge")),
    state.teams.length > 0 && card("Teams", table(["Table", ...(hasRooms ? ["Room"] : []), "Name", ...(judging ? ["Scores"] : []), ""], state.teams.map((t) => [
      String(t.tableNo), ...(hasRooms ? [t.room ?? ""] : []), el("span", { text: t.name }), ...(judging ? [`${t.scored} of ${state.settings.visits}`] : []),
      action(t.absent ? "Mark here" : "Not here", call("absent", { id: t.id, value: !t.absent }), "small"),
    ])), add("Another team's name", "add-team")));
}

function resultsCard() {
  const unscored = (r) => r.unscored.length > 0 && el("p", { class: "alert", text: `Not ranked, because nobody scored them: ${r.unscored.join(", ")}.` });
  const ranking = ({ teams, warning }) => (warning ? el("p", { class: "alert", text: `Can't rank yet. ${warning}` }) : table(
    ["Rank", "Team", "Final", "Super Likes", "Corrected", "Average", "Judges"],
    teams.map((t) => [String(t.rank), el("span", { text: t.team }), t.final.toFixed(2), String(t.superLikes), t.corrected.toFixed(2), t.average.toFixed(2), String(t.judges)])));
  const show = results && [unscored(results), ranking(results), results.prizes.map((p) => [el("h3", { text: p.prize }), unscored(p), ranking(p)])].flat(2);
  return card("Results",
    el("p", { class: "soft", text: "Scores are corrected for strict and generous judges. The top teams are level at 10 on purpose, so look at those projects again before you pick winners." }),
    el("div", { class: "row" },
      action(results ? "Update" : "Show results", async () => {
        results = await api("/organizer/results");
        draw(true);
      }),
      ...[["Results", "results.csv"], ["All scores", "scores.csv"], ["Judge offsets", "judges.csv"], ...(state.judges.some((j) => j.prize) ? [["Prize results", "prizes.csv"]] : [])].map(([label, file]) => el("a", { class: "button", href: `/api/organizer/${file}`, download: file, text: `Download ${label.toLowerCase()}` }))),
    show);
}

function draw(force = false) {
  const { leftMs, ...rest } = state;
  const key = JSON.stringify(rest);
  if (!force && key === shown) return syncClock(state);
  // Don't close a menu or file picker someone has open.
  const focused = document.activeElement;
  if (!force && (focused?.tagName === "SELECT" || focused?.type === "file")) return syncClock(state);
  shown = key;
  document.title = `${state.event} judging`;
  // Redrawing must not lose what someone typed but hasn't saved yet.
  const fields = () => [...$("app").querySelectorAll("input:not([type=file]):not([type=password]), textarea")];
  const label = (n) => n.name || n.getAttribute("aria-label");
  const typed = new Map(fields().filter((n) => n.value !== n.defaultValue).map((n) => [label(n), n.value]));
  const writing = !force && fields().includes(focused) && { label: label(focused), start: focused.selectionStart, end: focused.selectionEnd, top: focused.scrollTop };
  const scrolls = [...document.querySelectorAll(".scroll")].map((n) => [n.scrollLeft, n.scrollTop]);
  const setup = state.phase === "setup";
  $("app").replaceChildren(el("div", { class: "stack" },
    el("header", { class: "row between" }, el("h1", { text: state.event }), action("Sign out", async () => {
      await api("/logout", {});
      signIn();
    }, "small sign")),
    setup ? [settingsCard(), el("div", { class: "two" },
      importCard("2. Teams", "team", "A Devpost export, or one team per line in walking order", state.teams.length),
      importCard("3. Judges", "judge", "One judge per line, or let them sign up below", state.judges.length)), planCard()] : controlCard(),
    state.total > 0 && gridCard(),
    peopleCards(),
    !setup && resultsCard()));
  for (const n of fields()) if (typed.has(label(n))) n.value = typed.get(label(n));
  const again = writing && fields().find((n) => label(n) === writing.label);
  if (again) {
    again.focus({ preventScroll: true });
    if (writing.start !== null) again.setSelectionRange(writing.start, writing.end);
    again.scrollTop = writing.top;
  }
  document.querySelectorAll(".scroll").forEach((n, i) => scrolls[i] && n.scrollTo(...scrolls[i]));
}

async function refresh(force = false) {
  try {
    const before = state && JSON.stringify([state.visits, state.judges, state.teams, state.phase]);
    state = await api("/organizer");
    // Results on screen must match the scores, so load them again when anything changes.
    if (results && (force === true || before !== JSON.stringify([state.visits, state.judges, state.teams, state.phase]) || state.phase === "judging")) {
      const latest = await api("/organizer/results");
      if (JSON.stringify(latest) !== JSON.stringify(results)) shown = "";
      results = latest;
    }
    draw(force === true);
  } catch (error) {
    if (error.status === 401) {
      if (!$("app").querySelector("form.narrow")) signIn();
    } else toast(error.message);
  }
}
poll(3000, refresh);
