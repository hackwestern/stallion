import { $, action, api, countdown, el, Offline, place, poll, roundText, syncClock, toast } from "./common.js";

// Unsaved work lives on the phone, so a dropped connection or a closed tab never loses a score.
const keep = (key) => ({ get: () => JSON.parse(localStorage.getItem(key) ?? "null"), set: (v) => localStorage.setItem(key, JSON.stringify(v)), clear: () => localStorage.removeItem(key) });
const outbox = keep("stallion-outbox");
const draft = (judge, visit) => keep(`stallion-draft-${judge}-${visit}`);

let state = null;
let editing = null; // the visit whose form is open
let shown = "";

const waiting = () => outbox.get() ?? {};
const scoreOf = (v) => waiting()[v.id]?.score ?? v.score;
const average = (r) => (r.reduce((a, b) => a + b, 0) / r.length).toFixed(1).replace(".0", "");

async function flush() {
  for (const [id, { judge, score }] of Object.entries(waiting())) {
    if (judge !== state.judge.id) continue;
    try {
      await api("/judge/score", { visit: Number(id), ...score });
    } catch (error) {
      if (error instanceof Offline || error.status === 401 || error.status >= 500) return;
      toast(`A saved score was refused: ${error.message}`);
    }
    const rest = waiting();
    delete rest[id];
    outbox.set(rest);
  }
}

function signIn(message = "") {
  state = null;
  shown = "";
  const code = el("input", { name: "code", autocomplete: "off", autocapitalize: "characters", spellcheck: false, required: true });
  const form = el("form", { class: "card stack" },
    el("h1", { text: "Judge sign in" }),
    el("label", {}, "Your code", el("small", { text: "8 letters and numbers, from an organizer" }), code),
    message && el("p", { class: "red", text: message }),
    el("button", { class: "main wide", text: "Sign in" }));
  form.onsubmit = (event) => {
    event.preventDefault();
    login(code.value);
  };
  $("app").replaceChildren(form);
}
/** For judges who scanned the organizers' sign-up code. */
function signUp(code, message = "", typed = "") {
  const name = el("input", { name: "name", autocomplete: "name", maxlength: "80", value: typed, required: true });
  const form = el("form", { class: "card stack" },
    el("h1", { text: "Sign up to judge" }),
    el("label", {}, "Your name", name),
    message && el("p", { class: "red", text: message }),
    el("button", { class: "main wide", text: "Sign up" }));
  form.onsubmit = async (event) => {
    event.preventDefault();
    try {
      await api("/judge/join", { code, name: name.value });
      await refresh();
    } catch (error) {
      signUp(code, error.message, name.value);
    }
  };
  $("app").replaceChildren(form);
}
async function login(code) {
  try {
    await api("/judge/login", { code });
    await refresh();
  } catch (error) {
    signIn(error.message);
  }
}

function scoreForm(v) {
  const saved = draft(state.judge.id, v.id);
  const start = saved.get() ?? scoreOf(v) ?? {};
  const value = { ratings: start.ratings ?? state.criteria.map(() => null), superLike: start.superLike ?? false, note: start.note ?? "" };
  const remember = () => saved.set(value);
  const sliders = state.criteria.map((name, i) => {
    const set = value.ratings[i] !== null;
    const out = el("output", { class: "pill", text: set ? String(value.ratings[i]) : "–" });
    const input = el("input", { type: "range", min: "1", max: "10", step: "0.5", value: String(value.ratings[i] ?? 5.5), "aria-label": name });
    const wrap = el("div", { class: `slider${set ? "" : " untouched"}` }, el("div", { class: "row between" }, el("strong", { text: name }), out), input);
    const pick = () => {
      value.ratings[i] = Number(input.value);
      out.textContent = input.value;
      wrap.classList.remove("untouched");
      remember();
    };
    input.oninput = pick;
    input.onclick = pick; // a tap on the middle counts as choosing it
    return wrap;
  });
  const heart = el("button", { type: "button", class: "heart", "aria-pressed": String(value.superLike), text: "♥ Super Like" });
  heart.onclick = () => {
    value.superLike = !value.superLike;
    heart.setAttribute("aria-pressed", String(value.superLike));
    remember();
  };
  const note = el("textarea", { maxlength: "2000", value: value.note });
  note.oninput = () => {
    value.note = note.value;
    remember();
  };
  const save = async () => {
    const left = state.criteria.filter((_, i) => value.ratings[i] === null);
    if (left.length > 0) throw new Error(`Still to score: ${left.join(", ")}.`);
    outbox.set({ ...waiting(), [v.id]: { judge: state.judge.id, score: value } });
    saved.clear();
    editing = null;
    draw(true);
    await refresh();
    toast(waiting()[v.id] ? "Saved on this phone. It will send when you're back online." : "Saved.");
  };
  return el("section", { class: "card stack" },
    el("div", { class: "row between" }, el("span", { class: "soft", text: place(v) }), action("Back", () => ((editing = null), draw(true)), "small")),
    el("p", { class: "team", text: v.team }),
    el("p", { class: "soft small", text: "5 is an average project. Most teams should land near it." }),
    sliders, heart,
    el("label", {}, "Note", el("small", { text: "Only organizers see this" }), note),
    action("Save score", save, "main wide"));
}

function current() {
  const v = state.visits.find((x) => x.round === state.round);
  const next = state.visits.find((x) => x.round > state.round && !x.absent);
  const on = ["running", "paused"].includes(state.clock);
  const upNext = next && el("p", { class: "soft", text: `Next: ${place(next).replace(/^Table/, "table")}, round ${next.round}` });
  if (!on || !v || v.absent) {
    const reason = !on ? (state.round === 0 ? "Judging hasn't started yet." : next ? "Wait for the next round to start." : "That was your last team.") : v ? `${v.team} isn't here, so you're free this round.` : "You're free this round.";
    return el("section", { class: "card tight" }, el("p", { class: "team", text: reason }),
      next && el("div", {}, el("p", { class: "soft", text: "Your next table" }), el("p", { class: "table-no", text: String(next.tableNo) }), el("p", { text: [next.team, next.room].filter(Boolean).join(", ") })));
  }
  const score = scoreOf(v);
  return el("section", { class: "card stack" },
    el("div", {}, el("p", { class: "soft", text: v.room ? `Your table, in ${v.room}` : "Your table" }), el("p", { class: "table-no", text: String(v.tableNo) }), el("p", { class: "team", text: v.team }),
      v.url && el("a", { href: v.url, target: "_blank", rel: "noreferrer", text: "Project page" })),
    score ? el("p", { class: "pill good", text: `Scored ${average(score.ratings)}` })
      : action("Judge this team", async () => {
        editing = v.id;
        draw(true);
        await api("/judge/start", { visit: v.id }).catch((error) => { if (!(error instanceof Offline)) throw error; });
      }, "main wide"),
    upNext);
}

function route() {
  const seen = state.visits.filter((v) => v.round <= state.round && !v.absent);
  if (seen.length === 0) return null;
  const last = state.round >= state.total && state.clock === "ended" && state.phase === "judging";
  const canEdit = state.phase === "judging" && !state.judge.submitted;
  return el("section", { class: "card stack" },
    el("h2", { text: "Your teams" }),
    el("ul", { class: "list" }, seen.map((v) => {
      const score = scoreOf(v);
      return el("li", {}, el("span", {}, el("strong", { text: `${v.tableNo}. ` }), v.team),
        el("span", { class: "row" },
          score ? el("span", { class: "pill good", text: `${score.superLike ? "♥ " : ""}${average(score.ratings)}` }) : el("span", { class: "pill warm", text: "No score" }),
          canEdit && action(score ? "Edit" : "Score", () => ((editing = v.id), draw(true)), "small")));
    })),
    state.judge.submitted ? el("p", { class: "pill good", text: "Submitted. Thank you for judging!" })
      : last && action("Submit my scores", async () => {
        if (Object.keys(waiting()).length > 0) throw new Error("Some scores haven't been sent yet. Check your connection.");
        if (!confirm("Submit your scores? You can't change them after this.")) return;
        await api("/judge/submit", {});
        await refresh();
      }, "main wide"));
}

function draw(force = false) {
  const key = JSON.stringify({ ...state, leftMs: 0, waiting: waiting(), editing });
  const open = state.visits.find((v) => v.id === editing);
  if (!force && key === shown) return syncClock(state);
  const header = el("header", { class: "row between", id: "top" },
    el("div", {}, el("p", { class: "soft", text: [state.judge.name, state.judge.prize].filter(Boolean).join(", ") }), el("h1", { text: roundText(state) })),
    ["running", "paused"].includes(state.clock) && state.phase === "judging" && countdown(state));
  // While someone is scoring, only the clock changes. Their form stays put.
  if (!force && open && $("top") && $("form")) $("top").replaceWith(header);
  else {
    $("app").replaceChildren(el("div", { class: "stack" }, header,
      state.buffer && !open && el("p", { class: "alert", text: "This round is about to end. Finish your score, then head to your next table." }),
      state.judge.noShow && el("p", { class: "alert", text: "You're marked as not here. Talk to an organizer." }),
      open ? el("div", { id: "form" }, scoreForm(open)) : [current(), route()],
      !open && action("Sign out", async () => {
        await api("/logout", {});
        signIn();
      }, "small sign")));
    if (force) scrollTo(0, 0);
  }
  shown = key;
}

async function refresh() {
  try {
    state = await api("/judge");
    if (Object.keys(waiting()).length > 0) {
      await flush();
      state = await api("/judge");
    }
    draw();
  } catch (error) {
    if (error.status === 401) {
      if (!$("app").querySelector("form")) signIn();
    } else if (state) toast("You're offline. Keep scoring, it saves on this phone.");
    else toast(error.message);
  }
}

// A link like /judge#ABCD2345 signs in by itself. The part after # is never sent in the address.
// A sign-up link looks like /judge#join-ABCD2345.
const [, joining, code] = /^#(join-)?(.+)$/.exec(location.hash) ?? [];
if (code) history.replaceState(null, "", "/judge");
if (code && !joining) await login(code);
// Someone who already signed up and scans again goes back to their own teams.
if (joining && !(await api("/judge").catch(() => null))) signUp(code);
poll(3000, refresh);
