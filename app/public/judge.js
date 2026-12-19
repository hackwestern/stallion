import { $, action, api, countdown, el, Offline, place, poll, roundText, syncClock, toast } from "./common.js";

// Unsaved work lives on the phone, so a dropped connection or a closed tab never loses a score.
const keep = (key) => ({ get: () => JSON.parse(localStorage.getItem(key) ?? "null"), set: (v) => localStorage.setItem(key, JSON.stringify(v)), clear: () => localStorage.removeItem(key) });
const outbox = keep("stallion-outbox"); // "phone-visit" -> { phone, visit, score, refused }
const draft = (visit) => keep(`stallion-draft-${state.phone}-${visit}`);

let state = null;
let editing = null; // the visit whose form is open
let offline = false;
let shown = "";

const waiting = () => outbox.get() ?? {};
/** This judge's unsent scores. Someone else who used this phone may have their own. */
const mine = () => Object.values(waiting()).filter((w) => w.phone === state.phone);
const queued = (v) => mine().find((w) => w.visit === v.id);
const scoreOf = (v) => queued(v)?.score ?? v.score;
const remove = (w) => {
  const rest = waiting();
  const key = `${w.phone}-${w.visit}`;
  // Only if it wasn't edited again while this one was being sent.
  if (rest[key]?.score.editedAt !== w.score.editedAt) return;
  delete rest[key];
  outbox.set(rest);
};
const average = (r) => (r.reduce((a, b) => a + b, 0) / r.length).toFixed(1).replace(".0", "");

/** Send unsent scores. One leaves this phone only once the server has it, or the judge throws it away. */
async function flush() {
  for (const w of mine()) {
    try {
      await api("/judge/score", { visit: w.visit, ...w.score });
      remove(w);
    } catch (error) {
      if (error instanceof Offline || error.status === 401 || error.status >= 500) throw error;
      const all = waiting();
      const same = all[`${w.phone}-${w.visit}`];
      if (same?.score.editedAt === w.score.editedAt) {
        same.refused = error.message;
        outbox.set(all);
      }
    }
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
  const saved = draft(v.id);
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
    // Always later than the score it replaces, even if this phone's clock is slow.
    const editedAt = Math.max(Date.now(), (queued(v)?.score.editedAt ?? 0) + 1, (v.score?.editedAt ?? 0) + 1);
    outbox.set({ ...waiting(), [`${state.phone}-${v.id}`]: { phone: state.phone, visit: v.id, score: { ...value, editedAt } } });
    saved.clear();
    editing = null;
    draw(true);
    await refresh();
    const unsentYet = queued(v);
    toast(!unsentYet ? "Saved." : unsentYet.refused ? "Not sent yet. See the note at the top." : "Saved on this phone. It will send when you're back online.");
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
  const next = state.phase === "finished" ? undefined : state.visits.find((x) => x.round > state.round && !x.absent);
  const on = ["running", "paused"].includes(state.clock);
  const upNext = next && el("p", { class: "soft", text: `Next: ${place(next).replace(/^Table/, "table")}, round ${next.round}` });
  if (!on || !v || v.absent) {
    const reason = !on ? (state.round === 0 ? "Judging hasn't started yet." : next ? "Wait for the next round to start." : state.phase === "finished" ? "Thank you for judging!" : "That was your last team.") : v ? `${v.team} isn't here, so you're free this round.` : "You're free this round.";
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

/** Scores the server said no to. They stay here until they're sent or thrown away. */
function unsent() {
  return mine().filter((w) => w.refused).map((w) => {
    const team = state.visits.find((v) => v.id === w.visit)?.team ?? "a team that's no longer on your route";
    return el("section", { class: "alert stack" },
      el("p", {}, el("strong", { text: `Your score for ${team} hasn't been sent. ` }), w.refused, " It's still on this phone and keeps trying. Show this to an organizer."),
      el("div", {}, action("Throw this score away", async () => {
        if (!confirm(`Throw away your unsent score for ${team}?`)) return;
        remove(w);
        draw(true);
      }, "small")));
  });
}

function route() {
  // Offline, the phone can't hear about new rounds, so open the whole route.
  const seen = state.visits.filter((v) => (v.round <= state.round || offline || queued(v)) && !v.absent);
  if (seen.length === 0) return null;
  const last = state.round >= state.total && state.clock === "ended" && state.phase === "judging";
  const canEdit = state.phase === "judging" && !state.judge.submitted;
  return el("section", { class: "card stack" },
    el("h2", { text: "Your teams" }),
    el("ul", { class: "list" }, seen.map((v) => {
      const score = scoreOf(v);
      return el("li", {}, el("span", {}, el("strong", { text: `${v.tableNo}. ` }), v.team, offline && el("span", { class: "soft small block", text: `Round ${v.round}` })),
        el("span", { class: "row" },
          score ? el("span", { class: "pill good", text: `${score.superLike ? "♥ " : ""}${average(score.ratings)}` }) : el("span", { class: "pill warm", text: "No score" }),
          canEdit && action(score ? "Edit" : "Score", () => ((editing = v.id), draw(true)), "small")));
    })),
    state.judge.submitted ? el("p", { class: "pill good", text: "Submitted. Thank you for judging!" })
      : last && action("Submit my scores", async () => {
        if (mine().length > 0) throw new Error("Some scores haven't been sent yet. Check your connection.");
        if (!confirm("Submit your scores? You can't change them after this.")) return;
        await api("/judge/submit", {});
        await refresh();
      }, "main wide"));
}

function draw(force = false) {
  const key = JSON.stringify({ ...state, leftMs: 0, waiting: waiting(), editing, offline });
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
      offline && !open && el("p", { class: "alert", text: "You're offline. Keep this page open and follow your route below. Your scores send when you're back." }),
      !open && unsent(),
      state.judge.noShow && el("p", { class: "alert", text: "You're marked as not here. Talk to an organizer." }),
      open ? el("div", { id: "form" }, scoreForm(open)) : [current(), route()],
      !open && action("Sign out", async () => {
        if (mine().length > 0 && !confirm("Some scores haven't been sent. They stay on this phone until you sign in here again. Sign out?")) return;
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
    offline = false;
    if (mine().length > 0) {
      await flush();
      state = await api("/judge");
    }
    draw();
  } catch (error) {
    if (error.status === 401) {
      if (!$("app").querySelector("form")) signIn();
    } else if (state && error instanceof Offline) {
      offline = true;
      draw();
    } else toast(error.message);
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
