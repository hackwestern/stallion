import { $, action, api, countdown, el, place, poll, roundText, syncClock, toast } from "./common.js";

const NOW = { here: ["Judge is here", "good"], due: ["Judge on the way", ""], done: ["Judged this round", "good"], reported: ["Organizers know", "warm"] };
let shown = "";
let search = "";

function render(s) {
  document.title = `${s.event} judging`;
  const list = el("ul", { class: "list" });
  const fill = () => {
    const found = s.teams.filter((t) => `${t.tableNo} ${t.name} ${t.room ?? ""}`.toLowerCase().includes(search.toLowerCase()));
    list.replaceChildren(...found.map((t) => {
      const [label, tone] = NOW[t.now] ?? [t.nextRound && s.phase !== "finished" ? `Next judge in round ${t.nextRound}` : "", "plain"];
      return el("li", {},
        el("span", {}, el("strong", { text: `${t.tableNo}. ` }), t.name, t.room && el("span", { class: "soft small block", text: place(t) })),
        el("span", { class: "row" },
          t.now === "due" && s.canReport && action("No judge?", async () => {
            await api("/board/missing", { team: t.id });
            toast("Thanks. The organizers can see it now.");
            await refresh();
          }, "small"),
          label && el("span", { class: tone === "plain" ? "soft small" : `pill ${tone}`, text: label })));
    }));
    if (found.length === 0) list.append(el("li", { class: "soft", text: s.teams.length ? "No team matches that." : "Teams will show up here." }));
  };
  const box = el("input", { type: "search", placeholder: "Find your team or table", "aria-label": "Find your team or table", value: search });
  box.oninput = () => {
    search = box.value;
    fill();
  };
  fill();
  const typing = document.activeElement?.type === "search";
  $("app").replaceChildren(el("div", { class: "stack" },
    el("header", { class: "row between" },
      el("div", {}, el("h1", { text: s.event }), el("p", { class: "soft", text: roundText(s) })),
      ["running", "paused"].includes(s.clock) && s.phase === "judging" && countdown(s)),
    s.buffer && el("p", { class: "alert", text: "This round is about to end. Judges are finishing their scores." }),
    el("section", { class: "card stack" }, box, list)));
  if (typing) box.focus();
}

async function refresh() {
  try {
    const s = await api("/board");
    const key = JSON.stringify({ ...s, leftMs: 0 });
    if (key !== shown) render(s);
    else syncClock(s);
    shown = key;
  } catch (error) {
    toast(error.message);
  }
}
poll(5000, refresh);
