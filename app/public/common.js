/** Small helpers shared by the three screens. Text always goes in as text, never as HTML. */
export const $ = (id) => document.getElementById(id);

export function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key in node && typeof value !== "string") node[key] = value;
    else if (key === "class") node.className = value;
    else if (key === "text") node.textContent = value;
    else if (key === "value") node.value = node.defaultValue = value;
    else node.setAttribute(key, value);
  }
  node.append(...children.flat().filter((c) => c !== null && c !== undefined && c !== false));
  return node;
}

let hide;
export function toast(message) {
  $("toast").textContent = message;
  clearTimeout(hide);
  hide = setTimeout(() => ($("toast").textContent = ""), 5000);
}

export class Offline extends Error {}

export async function api(path, body) {
  let res;
  let data;
  // Bad Wi-Fi can accept a request and never answer. Give up, so the phone can say it's offline.
  const signal = AbortSignal.timeout(path.startsWith("/organizer") ? 30_000 : 8_000);
  try {
    res = await fetch(`/api${path}`, body === undefined ? { signal } : { signal, method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    if (res.status < 502) data = await res.json();
  } catch {
    throw new Offline("Can't reach the server.");
  }
  if (!data) throw new Offline("Can't reach the server.");
  if (!res.ok) throw Object.assign(new Error(data.error), { status: res.status });
  return data;
}

/** A button that can't be pressed twice, and shows what went wrong. */
export function action(label, run, className = "") {
  const button = el("button", { type: "button", class: className, text: label });
  button.onclick = async () => {
    button.disabled = true;
    try {
      await run();
    } catch (error) {
      toast(error.message);
    } finally {
      button.disabled = false;
    }
  };
  return button;
}

/** "Table 12" with the room, if there is one. */
export const place = (t) => `${t.room ? `${t.room}, table` : "Table"} ${t.tableNo}`;

export const minutes = (ms) => {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

/** Elements with data-ends count down on their own between updates. */
setInterval(() => {
  for (const node of document.querySelectorAll("[data-ends]")) node.textContent = minutes(Number(node.dataset.ends) - performance.now());
}, 250);
export function countdown(state) {
  const node = el("span", { class: "clock", text: minutes(state.leftMs) });
  if (state.clock === "running") node.dataset.ends = performance.now() + state.leftMs;
  return node;
}

/** Nothing else changed: only correct the clock already on the page. */
export function syncClock(state) {
  const node = document.querySelector("[data-ends]");
  if (node && state.clock === "running") node.dataset.ends = performance.now() + state.leftMs;
}

export const roundText = (s) => {
  if (s.phase === "finished") return "Judging is finished";
  if (s.round === 0) return "Judging hasn't started";
  return `Round ${s.round} of ${s.total}${{ paused: ", paused", ended: ", ended" }[s.clock] ?? ""}`;
};

/** Ask for fresh data every few seconds, and right away when the page is opened again. */
export function poll(every, refresh) {
  let timer;
  const tick = async () => {
    clearTimeout(timer);
    await refresh();
    timer = setTimeout(tick, every);
  };
  document.addEventListener("visibilitychange", () => document.visibilityState === "visible" && tick());
  tick();
  return tick;
}
