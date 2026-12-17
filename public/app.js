const TOKEN_KEY = "festival-dashboard-token";
const REFRESH_INTERVAL = 60 * 1000;

const loginScreen = document.querySelector("#login-screen");
const dashboard = document.querySelector("#dashboard");
const loginForm = document.querySelector("#login-form");
const loginError = document.querySelector("#login-error");
const viewerForm = document.querySelector("#viewer-form");
const viewerError = document.querySelector("#viewer-error");
const dashboardMessage = document.querySelector("#dashboard-message");
const waffleGate = document.querySelector("#waffle-gate");
const wafflePrivate = document.querySelector("#waffle-private");
const waffleForm = document.querySelector("#waffle-form");
const waffleList = document.querySelector("#waffle-list");
const waffleEmpty = document.querySelector("#waffle-empty");
const waffleCount = document.querySelector("#waffle-count");
const waffleTotalLabel = document.querySelector("#waffle-total-label");
const playerForm = document.querySelector("#player-form");
const playerList = document.querySelector("#player-list");
const playerEmpty = document.querySelector("#player-empty");
const refreshButton = document.querySelector("#refresh-button");
const refreshStatus = document.querySelector("#refresh-status");
const accessStatus = document.querySelector("#access-status");
const logoutButton = document.querySelector("#logout-button");
const workspace = document.querySelector("#workspace");
const wafflePanel = document.querySelector("#waffle-panel");
const minimizeButton = document.querySelector("#minimize-button");
const restoreWaffleButton = document.querySelector("#restore-waffle-button");
const splitter = document.querySelector("#splitter");

let state = { waffles: [], players: [] };
let revision = 0;
let role = null;
let refreshTimer;
let messageTimer;
let isSaving = false;
let isRefreshing = false;
let pendingWrites = 0;
let writeQueue = Promise.resolve();

function setMessage(message) {
  dashboardMessage.textContent = message;
  clearTimeout(messageTimer);
  if (message) messageTimer = setTimeout(() => { dashboardMessage.textContent = ""; }, 5000);
}

async function api(path, options = {}) {
  const headers = new Headers(options.headers || {});
  headers.set("content-type", "application/json");
  const token = localStorage.getItem(TOKEN_KEY);
  if (token) headers.set("authorization", `Bearer ${token}`);

  const response = await fetch(path, { ...options, headers });
  const result = await response.json().catch(() => ({}));
  if (response.status === 401 && path === "/api/state") {
    localStorage.removeItem(TOKEN_KEY);
    role = null;
    state.waffles = [];
    render();
  }
  if (!response.ok) {
    const error = new Error(result.error || "Something went wrong. Please try again.");
    error.status = response.status;
    throw error;
  }
  return result;
}

function makeElement(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

function renderWaffles() {
  const privateAccess = role === "viewer" || role === "editor";
  const canEdit = role === "editor";
  const canMarkServed = privateAccess;
  waffleGate.hidden = privateAccess;
  wafflePrivate.hidden = !privateAccess;
  waffleForm.hidden = !canEdit;
  waffleCount.textContent = privateAccess
    ? String(state.waffles.filter((waffle) => !waffle.fulfilled).length)
    : "⌑";
  waffleTotalLabel.textContent = `${state.waffles.length} TOTAL`;
  waffleList.replaceChildren();

  if (!privateAccess) {
    waffleEmpty.hidden = true;
    return;
  }

  const sorted = [...state.waffles].sort((a, b) =>
    Number(a.fulfilled) - Number(b.fulfilled) || b.createdAt.localeCompare(a.createdAt),
  );
  for (const waffle of sorted) {
    const item = makeElement("li", `waffle-item${waffle.fulfilled ? " is-fulfilled" : ""}`);
    const details = makeElement("div");
    details.append(makeElement("div", "waffle-person", waffle.recipient));
    const byline = makeElement("div", "waffle-detail");
    byline.append("From ", makeElement("strong", "", waffle.from));
    details.append(byline);
    if (waffle.note) details.append(makeElement("span", "waffle-note", waffle.note));

    const actions = makeElement("div", "waffle-actions");
    if (canMarkServed && !waffle.fulfilled) {
      const fulfill = makeElement("button", "fulfill-button", "Served");
      fulfill.type = "button";
      fulfill.setAttribute("aria-label", `Mark waffle for ${waffle.recipient} served`);
      fulfill.title = "Mark served";
      fulfill.addEventListener("click", () => updateWaffle(waffle.id, { fulfilled: true }));
      actions.append(fulfill);
    } else if (canEdit && waffle.fulfilled) {
      const fulfill = makeElement("button", "fulfill-button", "↶");
      fulfill.type = "button";
      fulfill.setAttribute("aria-label", `Reopen waffle for ${waffle.recipient}`);
      fulfill.title = "Reopen";
      fulfill.addEventListener("click", () => updateWaffle(waffle.id, { fulfilled: false }));
      actions.append(fulfill);
    }
    if (canEdit) {
      const remove = makeElement("button", "delete-button", "×");
      remove.type = "button";
      remove.setAttribute("aria-label", `Remove waffle for ${waffle.recipient}`);
      remove.addEventListener("click", () => removeWaffle(waffle.id));
      remove.title = "Remove waffle";
      actions.append(remove);
    }
    item.append(details, actions);
    waffleList.append(item);
  }
  waffleEmpty.hidden = state.waffles.length > 0;
}

function renderPlayers() {
  const canEdit = role === "editor";
  playerForm.hidden = !canEdit;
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
    if (canEdit) {
      const remove = makeElement("button", "remove-player", "×");
      remove.type = "button";
      remove.setAttribute("aria-label", `Remove ${player.name} from scoreboard`);
      remove.title = "Remove player";
      remove.addEventListener("click", () => removePlayer(player.id));
      row.append(remove);
    }
    playerList.append(row);
  }
  playerEmpty.hidden = state.players.length > 0;
}

function scoreControls(player, property, label) {
  const controls = makeElement("span", property === "shotsOnGoal" ? "score-controls shot-controls" : "score-controls");
  const value = makeElement("span", "score-value", String(player[property]));
  if (role !== "editor") {
    controls.append(value);
    return controls;
  }

  const decrease = makeElement("button", "stepper", "−");
  decrease.type = "button";
  decrease.disabled = player[property] <= 0;
  decrease.setAttribute("aria-label", `Remove one ${label} for ${player.name}`);
  decrease.addEventListener("click", () => changeScore(player.id, property, -1));
  const increase = makeElement("button", "stepper", "+");
  increase.type = "button";
  increase.setAttribute("aria-label", `Add one ${label} for ${player.name}`);
  increase.addEventListener("click", () => changeScore(player.id, property, 1));
  controls.append(decrease, value, increase);
  return controls;
}

function render() {
  const isPrivate = role === "viewer" || role === "editor";
  accessStatus.textContent = role === "editor" ? "CREW ACCESS" : role === "viewer" ? "PRIVATE VIEW" : "PUBLIC VIEW";
  logoutButton.hidden = !isPrivate;
  refreshButton.disabled = isSaving || isRefreshing;
  renderWaffles();
  renderPlayers();
}

async function refresh(force = false) {
  if (isSaving || isRefreshing || (document.hidden && !force)) return;
  isRefreshing = true;
  refreshButton.disabled = true;
  refreshButton.classList.add("is-refreshing");
  try {
    const scores = await api("/api/scores");
    state.players = scores.players;
    if (localStorage.getItem(TOKEN_KEY)) {
      const privateState = await api("/api/state");
      state = privateState.state;
      revision = privateState.revision;
      role = privateState.role;
    }
    render();
    refreshStatus.textContent = `Updated ${new Date().toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}`;
  } catch (error) {
    setMessage(error.message);
    render();
  } finally {
    isRefreshing = false;
    refreshButton.disabled = isSaving;
    refreshButton.classList.remove("is-refreshing");
  }
}

async function loadPrivateState() {
  const result = await api("/api/state");
  state = result.state;
  revision = result.revision;
  role = result.role;
  render();
}

async function commitChange(change, viewerSafe = false) {
  if (role !== "editor" && !(role === "viewer" && viewerSafe)) {
    setMessage("Sign in with the staff password to make changes.");
    return;
  }

  pendingWrites += 1;
  isSaving = true;
  let previous;
  const operation = writeQueue.then(async () => {
    previous = structuredClone(state);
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
        if (error.status !== 409 || attempt === 2) throw error;
        const latest = await api("/api/state");
        state = latest.state;
        revision = latest.revision;
        previous = structuredClone(state);
      }
    }
  });
  writeQueue = operation.catch(() => {});
  try {
    await operation;
  } catch (error) {
    if (previous) {
      state = role ? previous : { waffles: [], players: previous.players };
    }
    render();
    setMessage(error.message);
  } finally {
    pendingWrites -= 1;
    isSaving = pendingWrites > 0;
    refreshButton.disabled = isSaving || isRefreshing;
  }
}

function updateWaffle(id, updates) {
  const viewerSafe = Object.keys(updates).length === 1 && updates.fulfilled === true;
  return commitChange(() => {
    state.waffles = state.waffles.map((waffle) => waffle.id === id ? { ...waffle, ...updates } : waffle);
  }, viewerSafe);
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

function openStaffLogin() {
  loginError.textContent = "";
  loginScreen.hidden = false;
  document.querySelector("#password").focus();
}

function finishLogin(result) {
  localStorage.setItem(TOKEN_KEY, result.token);
  role = result.role;
  loginForm.reset();
  loginScreen.hidden = true;
  loadPrivateState().catch((error) => setMessage(error.message));
}

loginForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  loginError.textContent = "";
  const submit = loginForm.querySelector("button[type=submit]");
  submit.disabled = true;
  try {
    const result = await api("/api/login", {
      method: "POST",
      body: JSON.stringify({
        access: "editor",
        password: new FormData(loginForm).get("password"),
      }),
    });
    if (result.role !== "editor") {
      loginError.textContent = "That is the viewer password. Use the staff password to manage the board.";
      return;
    }
    finishLogin(result);
  } catch (error) {
    loginError.textContent = error.message;
  } finally {
    submit.disabled = false;
  }
});

viewerForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  viewerError.textContent = "";
  const submit = viewerForm.querySelector("button[type=submit]");
  submit.disabled = true;
  try {
    const result = await api("/api/login", {
      method: "POST",
      body: JSON.stringify({
        access: "viewer",
        password: new FormData(viewerForm).get("password"),
      }),
    });
    localStorage.setItem(TOKEN_KEY, result.token);
    role = result.role;
    viewerForm.reset();
    await loadPrivateState();
    if (role === "editor") setMessage("Crew access enabled.");
  } catch (error) {
    viewerError.textContent = error.message;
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
  await commitChange(() => state.waffles.push(waffle));
  if (role === "editor" && state.waffles.some((item) => item.id === waffle.id)) waffleForm.reset();
});

playerForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const name = new FormData(playerForm).get("name").trim();
  const player = { id: crypto.randomUUID(), name, keepyUppies: 0, shotsOnGoal: 0 };
  await commitChange(() => state.players.push(player));
  if (role === "editor" && state.players.some((item) => item.id === player.id)) {
    playerForm.reset();
    document.querySelector("#player-name").focus();
  }
});

logoutButton.addEventListener("click", () => {
  localStorage.removeItem(TOKEN_KEY);
  role = null;
  state.waffles = [];
  render();
  void refresh();
});

document.querySelector("#staff-login-button").addEventListener("click", openStaffLogin);
refreshButton.addEventListener("click", () => refresh(true));
document.querySelector("#close-login").addEventListener("click", () => { loginScreen.hidden = true; });
loginScreen.addEventListener("click", (event) => {
  if (event.target === loginScreen) loginScreen.hidden = true;
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && !loginScreen.hidden) loginScreen.hidden = true;
});

function setWafflePanelMinimized(minimized) {
  workspace.classList.toggle("waffle-collapsed", minimized);
  minimizeButton.setAttribute("aria-expanded", String(!minimized));
  minimizeButton.setAttribute("aria-label", minimized ? "Show waffle panel" : "Minimize waffle panel");
  restoreWaffleButton.hidden = !minimized;
  (minimized ? restoreWaffleButton : minimizeButton).focus();
}

minimizeButton.addEventListener("click", () => {
  setWafflePanelMinimized(true);
});
restoreWaffleButton.addEventListener("click", () => setWafflePanelMinimized(false));

function setPanelRatio(ratio) {
  const width = workspace.getBoundingClientRect().width;
  const minPercent = Math.min(50, (260 / width) * 100);
  const bounded = Math.min(100 - minPercent, Math.max(minPercent, ratio));
  workspace.style.setProperty("--waffle-width", `${bounded}%`);
  splitter.setAttribute("aria-valuemin", String(Math.round(minPercent)));
  splitter.setAttribute("aria-valuemax", String(Math.round(100 - minPercent)));
  splitter.setAttribute("aria-valuenow", String(Math.round(bounded)));
  localStorage.setItem("festival-panel-ratio", String(bounded));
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

dashboard.hidden = false;
const savedRatio = Number(localStorage.getItem("festival-panel-ratio"));
if (Number.isFinite(savedRatio) && savedRatio > 0) setPanelRatio(savedRatio);
render();
void refresh();
refreshTimer = setInterval(refresh, REFRESH_INTERVAL);
