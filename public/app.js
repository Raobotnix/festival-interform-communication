const TOKEN_KEY = "charity-week-dashboard-token";
const REFRESH_INTERVAL = 5000;

const loginScreen = document.querySelector("#login-screen");
const dashboard = document.querySelector("#dashboard");
const loginForm = document.querySelector("#login-form");
const loginError = document.querySelector("#login-error");
const dashboardMessage = document.querySelector("#dashboard-message");
const waffleForm = document.querySelector("#waffle-form");
const waffleList = document.querySelector("#waffle-list");
const waffleEmpty = document.querySelector("#waffle-empty");
const waffleCount = document.querySelector("#waffle-count");
const waffleTotalLabel = document.querySelector("#waffle-total-label");
const playerForm = document.querySelector("#player-form");
const playerList = document.querySelector("#player-list");
const playerEmpty = document.querySelector("#player-empty");
const workspace = document.querySelector("#workspace");
const wafflePanel = document.querySelector("#waffle-panel");
const minimizeButton = document.querySelector("#minimize-button");
const splitter = document.querySelector("#splitter");

let state = { waffles: [], players: [] };
let revision = 0;
let refreshTimer;
let messageTimer;
let isSaving = false;
let pendingWrites = 0;
let writeQueue = Promise.resolve();

function showLogin() {
  clearInterval(refreshTimer);
  dashboard.hidden = true;
  loginScreen.hidden = false;
  document.querySelector("#password").focus();
}

function showDashboard() {
  loginScreen.hidden = true;
  dashboard.hidden = false;
  const savedRatio = Number(localStorage.getItem("charity-week-panel-ratio"));
  if (Number.isFinite(savedRatio) && savedRatio > 0) setPanelRatio(savedRatio);
  render();
  refresh();
  clearInterval(refreshTimer);
  refreshTimer = setInterval(refresh, REFRESH_INTERVAL);
}

function setMessage(message, isError = true) {
  dashboardMessage.textContent = message;
  dashboardMessage.classList.toggle("is-error", isError);
  clearTimeout(messageTimer);
  if (message) messageTimer = setTimeout(() => { dashboardMessage.textContent = ""; }, 4500);
}

async function api(path, options = {}) {
  const headers = new Headers(options.headers || {});
  headers.set("content-type", "application/json");
  const token = localStorage.getItem(TOKEN_KEY);
  if (token) headers.set("authorization", `Bearer ${token}`);

  const response = await fetch(path, { ...options, headers });
  const result = await response.json().catch(() => ({}));
  if (response.status === 401 && path !== "/api/login") {
    localStorage.removeItem(TOKEN_KEY);
    showLogin();
    throw new Error("Your session expired. Please sign in again.");
  }
  if (!response.ok) {
    const error = new Error(result.error || "Something went wrong. Please try again.");
    error.status = response.status;
    throw error;
  }
  return result;
}

async function refresh() {
  if (isSaving || document.hidden) return;
  try {
    const result = await api("/api/state");
    state = result.state;
    revision = result.revision;
    render();
  } catch (error) {
    if (dashboard.hidden) return;
    setMessage(error.message);
  }
}

function makeElement(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

function renderWaffles() {
  const outstanding = state.waffles.filter((waffle) => !waffle.fulfilled).length;
  waffleCount.textContent = String(outstanding);
  waffleTotalLabel.textContent = `${state.waffles.length} TOTAL`;
  waffleList.replaceChildren();

  const sorted = [...state.waffles].sort((a, b) => Number(a.fulfilled) - Number(b.fulfilled) || b.createdAt.localeCompare(a.createdAt));
  for (const waffle of sorted) {
    const item = makeElement("li", `waffle-item${waffle.fulfilled ? " is-fulfilled" : ""}`);
    const details = makeElement("div");
    details.append(makeElement("div", "waffle-person", waffle.recipient));
    const byline = makeElement("div", "waffle-detail");
    byline.append("From ", makeElement("strong", "", waffle.from));
    details.append(byline);
    if (waffle.note) details.append(makeElement("span", "waffle-note", waffle.note));

    const actions = makeElement("div", "waffle-actions");
    const fulfill = makeElement("button", "fulfill-button", waffle.fulfilled ? "↶" : "✓");
    fulfill.type = "button";
    fulfill.setAttribute("aria-label", waffle.fulfilled ? `Reopen waffle for ${waffle.recipient}` : `Mark waffle for ${waffle.recipient} delivered`);
    fulfill.title = waffle.fulfilled ? "Reopen" : "Mark delivered";
    fulfill.addEventListener("click", () => updateWaffle(waffle.id, { fulfilled: !waffle.fulfilled }));
    const remove = makeElement("button", "delete-button", "×");
    remove.type = "button";
    remove.setAttribute("aria-label", `Remove waffle for ${waffle.recipient}`);
    remove.addEventListener("click", () => removeWaffle(waffle.id));
    actions.append(fulfill, remove);
    item.append(details, actions);
    waffleList.append(item);
  }
  waffleEmpty.hidden = state.waffles.length > 0;
}

function renderPlayers() {
  playerList.replaceChildren();
  const sorted = [...state.players].sort((a, b) =>
    (b.keepyUppies + b.shotsOnGoal) - (a.keepyUppies + a.shotsOnGoal) || a.name.localeCompare(b.name),
  );

  for (const player of sorted) {
    const row = makeElement("li", "player-row");
    row.append(makeElement("span", "player-name", player.name));
    row.append(scoreControls(player, "keepyUppies", "keepy-uppies"));
    row.append(scoreControls(player, "shotsOnGoal", "shots on goal"));
    row.append(makeElement("span", "player-points", String(player.keepyUppies + player.shotsOnGoal)));
    const remove = makeElement("button", "remove-player", "×");
    remove.type = "button";
    remove.setAttribute("aria-label", `Remove ${player.name} from scoreboard`);
    remove.title = "Remove player";
    remove.addEventListener("click", () => removePlayer(player.id));
    row.append(remove);
    playerList.append(row);
  }
  playerEmpty.hidden = state.players.length > 0;
}

function scoreControls(player, property, label) {
  const controls = makeElement("span", "score-controls");
  const decrease = makeElement("button", "stepper", "−");
  decrease.type = "button";
  decrease.disabled = player[property] <= 0;
  decrease.setAttribute("aria-label", `Remove one ${label} for ${player.name}`);
  decrease.addEventListener("click", () => changeScore(player.id, property, -1));
  const value = makeElement("span", "score-value", String(player[property]));
  const increase = makeElement("button", "stepper", "+");
  increase.type = "button";
  increase.setAttribute("aria-label", `Add one ${label} for ${player.name}`);
  increase.addEventListener("click", () => changeScore(player.id, property, 1));
  controls.append(decrease, value, increase);
  return controls;
}

function render() {
  renderWaffles();
  renderPlayers();
}

async function commitChange(change) {
  pendingWrites += 1;
  isSaving = true;
  const operation = writeQueue.then(async () => {
    let previous = structuredClone(state);
    for (let attempt = 0; attempt < 3; attempt += 1) {
      change();
      render();
      try {
        const result = await api("/api/state", {
          method: "PUT",
          body: JSON.stringify({ state, revision }),
        });
        revision = result.revision;
        return;
      } catch (error) {
        state = previous;
        render();
        if (error.status !== 409 || attempt === 2) {
          setMessage(error.message);
          throw error;
        }
        let latest;
        try {
          latest = await api("/api/state");
        } catch (refreshError) {
          setMessage(refreshError.message);
          throw refreshError;
        }
        state = latest.state;
        revision = latest.revision;
        previous = structuredClone(state);
      }
    }
  });
  writeQueue = operation.catch(() => {});
  try {
    await operation;
  } finally {
    pendingWrites -= 1;
    isSaving = pendingWrites > 0;
  }
}

function updateWaffle(id, updates) {
  return commitChange(() => {
    state.waffles = state.waffles.map((waffle) => waffle.id === id ? { ...waffle, ...updates } : waffle);
  });
}

function removeWaffle(id) {
  return commitChange(() => {
    state.waffles = state.waffles.filter((waffle) => waffle.id !== id);
  });
}

function changeScore(id, property, amount) {
  return commitChange(() => {
    state.players = state.players.map((player) =>
      player.id === id ? { ...player, [property]: Math.max(0, player[property] + amount) } : player,
    );
  });
}

function removePlayer(id) {
  return commitChange(() => {
    state.players = state.players.filter((player) => player.id !== id);
  });
}

loginForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  loginError.textContent = "";
  const submit = loginForm.querySelector("button");
  submit.disabled = true;
  try {
    const result = await api("/api/login", {
      method: "POST",
      body: JSON.stringify({ password: new FormData(loginForm).get("password") }),
    });
    localStorage.setItem(TOKEN_KEY, result.token);
    loginForm.reset();
    showDashboard();
  } catch (error) {
    loginError.textContent = error.message;
  } finally {
    submit.disabled = false;
  }
});

waffleForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const fields = new FormData(waffleForm);
  const waffle = {
    id: crypto.randomUUID(),
    recipient: fields.get("recipient").trim(),
    from: fields.get("from").trim(),
    note: fields.get("note").trim(),
    fulfilled: false,
    createdAt: new Date().toISOString(),
  };
  try {
    await commitChange(() => state.waffles.push(waffle));
    waffleForm.reset();
  } catch {}
});

playerForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const name = new FormData(playerForm).get("name").trim();
  const player = { id: crypto.randomUUID(), name, keepyUppies: 0, shotsOnGoal: 0 };
  try {
    await commitChange(() => state.players.push(player));
    playerForm.reset();
    document.querySelector("#player-name").focus();
  } catch {}
});

document.querySelector("#logout-button").addEventListener("click", () => {
  localStorage.removeItem(TOKEN_KEY);
  showLogin();
});

minimizeButton.addEventListener("click", () => {
  const collapsed = workspace.classList.toggle("waffle-collapsed");
  wafflePanel.querySelector("#waffle-content").hidden = collapsed;
  minimizeButton.setAttribute("aria-expanded", String(!collapsed));
  minimizeButton.setAttribute("aria-label", collapsed ? "Restore waffle panel" : "Minimize waffle panel");
  minimizeButton.querySelector("span").textContent = collapsed ? "+" : "−";
});

function setPanelRatio(ratio) {
  const width = workspace.getBoundingClientRect().width;
  const minPercent = Math.min(50, (260 / width) * 100);
  const bounded = Math.min(100 - minPercent, Math.max(minPercent, ratio));
  workspace.style.setProperty("--waffle-width", `${bounded}%`);
  splitter.setAttribute("aria-valuemin", String(Math.round(minPercent)));
  splitter.setAttribute("aria-valuemax", String(Math.round(100 - minPercent)));
  splitter.setAttribute("aria-valuenow", String(Math.round(bounded)));
  localStorage.setItem("charity-week-panel-ratio", String(bounded));
}

splitter.addEventListener("pointerdown", (event) => {
  if (window.matchMedia("(max-width: 680px)").matches) return;
  event.preventDefault();
  splitter.setPointerCapture(event.pointerId);
  const update = (pointerEvent) => {
    const bounds = workspace.getBoundingClientRect();
    setPanelRatio(((pointerEvent.clientX - bounds.left) / bounds.width) * 100);
  };
  update(event);
  splitter.addEventListener("pointermove", update);
  splitter.addEventListener("pointerup", () => splitter.removeEventListener("pointermove", update), { once: true });
});

splitter.addEventListener("keydown", (event) => {
  if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
  event.preventDefault();
  const current = Number(splitter.getAttribute("aria-valuenow"));
  setPanelRatio(current + (event.key === "ArrowRight" ? 2 : -2));
});

if (localStorage.getItem(TOKEN_KEY)) showDashboard();
else showLogin();
