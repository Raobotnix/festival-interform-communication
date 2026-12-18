const TOKEN_PREFIX = "scoreboard-studio-token:";
const notice = document.querySelector("#notice");
const welcome = document.querySelector("#welcome");
const boardView = document.querySelector("#board-view");
const createForm = document.querySelector("#create-form");
const playerForm = document.querySelector("#player-form");
const listForm = document.querySelector("#list-form");
const settingsForm = document.querySelector("#settings-form");
const accessForm = document.querySelector("#access-form");
const accessError = document.querySelector("#access-error");
const messageTimer = { id: null };
let boardId = new URLSearchParams(location.search).get("board");
let board = null;
let state = { players: [], lists: [] };
let role = null;
let revision = 0;
let busy = false;

function say(message) {
  notice.textContent = message;
  clearTimeout(messageTimer.id);
  if (message) messageTimer.id = setTimeout(() => { notice.textContent = ""; }, 5000);
}

function token() { return boardId ? localStorage.getItem(TOKEN_PREFIX + boardId) : null; }

async function api(path, options = {}) {
  const headers = new Headers(options.headers || {});
  headers.set("content-type", "application/json");
  if (token()) headers.set("authorization", `Bearer ${token()}`);
  const response = await fetch(path, { ...options, headers, cache: "no-store" });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(result.error || "Something went wrong. Please try again.");
    error.status = response.status;
    throw error;
  }
  return result;
}

function text(tag, className, value) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (value !== undefined) element.textContent = value;
  return element;
}

function updateVisibility() {
  const privateScores = !board.scoresPublic && role !== "viewer" && role !== "editor";
  const privateList = board.listsEnabled && !board.listsPublic && role !== "viewer" && role !== "editor";
  document.querySelector("#score-section").hidden = privateScores;
  document.querySelector("#private-score").hidden = !privateScores;
  document.querySelector("#access-card").hidden = !privateScores && !privateList;
  document.querySelector("#list-section").hidden = !board.listsEnabled || privateList;
  document.querySelector("#player-entry").hidden = role !== "editor" || privateScores;
  document.querySelector("#list-form").hidden = role !== "editor" || !board.listsEnabled || privateList;
  document.querySelector("#settings").hidden = role !== "editor";
  document.querySelector("#editor-button").hidden = role === "editor";
  document.querySelector("#logout-button").hidden = !role;
  document.querySelector("#access-label").textContent = role === "editor" ? "EDITOR ACCESS" : role === "viewer" ? "VIEWER ACCESS" : "PUBLIC VIEW";
  document.querySelector("#score-heading").textContent = board.columns.join(" · ");
  document.querySelector("#list-heading").textContent = board.listTitle;
  document.querySelector("#board-title").textContent = board.title;
  document.title = `${board.title} · Scoreboard Studio`;
  renderScores();
  renderList();
  if (role === "editor") populateSettings();
}

function renderScores() {
  const table = document.querySelector("#score-table");
  table.replaceChildren();
  const rows = [...state.players].sort((a, b) => total(b) - total(a) || a.name.localeCompare(b.name));
  document.querySelector("#score-count").textContent = `${rows.length} ${rows.length === 1 ? "PLAYER" : "PLAYERS"}`;
  document.querySelector("#score-empty").hidden = rows.length > 0 || !board.scoresPublic && role !== "editor" && role !== "viewer";
  if (!board.scoresPublic && role !== "editor" && role !== "viewer") return;

  const header = text("div", "score-row score-header");
  header.append(text("span", "", "PLAYER"));
  for (const column of board.columns) header.append(text("span", "", column.toUpperCase()));
  header.append(text("span", "", "TOTAL"));
  table.append(header);
  for (const [index, player] of rows.entries()) {
    const row = text("div", "score-row");
    const name = text("span", "player-name", player.name);
    name.dataset.rank = String(index + 1).padStart(2, "0");
    row.append(name);
    for (const [columnIndex, value] of player.scores.entries()) {
      const cell = text("span", role === "editor" ? "score-cell editable" : "score-cell", "");
      if (role === "editor") {
        const minus = text("button", "stepper", "−");
        minus.type = "button";
        minus.disabled = value <= 0 || busy;
        minus.setAttribute("aria-label", `Remove one ${board.columns[columnIndex]} from ${player.name}`);
        minus.addEventListener("click", () => changeScore(player.id, columnIndex, -1));
        const score = text("strong", "", String(value));
        const plus = text("button", "stepper", "+");
        plus.type = "button";
        plus.disabled = busy;
        plus.setAttribute("aria-label", `Add one ${board.columns[columnIndex]} to ${player.name}`);
        plus.addEventListener("click", () => changeScore(player.id, columnIndex, 1));
        cell.append(minus, score, plus);
      } else cell.textContent = String(value);
      row.append(cell);
    }
    const totalCell = text("span", "score-total", String(total(player)));
    row.append(totalCell);
    if (role === "editor") {
      const remove = text("button", "remove-button", "×");
      remove.type = "button";
      remove.title = `Remove ${player.name}`;
      remove.setAttribute("aria-label", `Remove ${player.name}`);
      remove.disabled = busy;
      remove.addEventListener("click", () => saveChange(() => { state.players = state.players.filter((entry) => entry.id !== player.id); }));
      row.append(remove);
    }
    table.append(row);
  }
}

function total(player) { return player.scores.reduce((sum, score) => sum + score, 0); }

function renderList() {
  const list = document.querySelector("#list-items");
  list.replaceChildren();
  const rows = [...state.lists].sort((a, b) => Number(a.done) - Number(b.done));
  document.querySelector("#list-empty").hidden = rows.length > 0;
  for (const item of rows) {
    const row = text("li", item.done ? "list-item done" : "list-item");
    const label = text("span", "", item.text);
    row.append(label);
    if (role === "editor") {
      const actions = text("span", "list-actions");
      const done = text("button", "list-toggle", item.done ? "Reopen" : "Done");
      done.type = "button";
      done.disabled = busy;
      done.addEventListener("click", () => saveChange(() => { item.done = !item.done; }));
      const remove = text("button", "remove-button", "×");
      remove.type = "button";
      remove.disabled = busy;
      remove.setAttribute("aria-label", `Remove ${item.text}`);
      remove.addEventListener("click", () => saveChange(() => { state.lists = state.lists.filter((entry) => entry.id !== item.id); }));
      actions.append(done, remove);
      row.append(actions);
    }
    list.append(row);
  }
}

function populateSettings() {
  const fields = settingsForm.elements;
  fields.title.value = board.title;
  fields.columns.value = board.columns.join(", ");
  fields.listTitle.value = board.listTitle;
  fields.listsEnabled.checked = board.listsEnabled;
  fields.scoresPublic.checked = board.scoresPublic;
  fields.listsPublic.checked = board.listsPublic;
  fields.editorPassword.value = "";
  fields.viewerPassword.value = "";
  fields.clearViewerPassword.checked = false;
}

function formBoard(form) {
  const fields = form.elements;
  const columns = fields.columns.value.split(",").map((column) => column.trim()).filter(Boolean);
  if (columns.length < 1 || columns.length > 6) throw new Error("Use between one and six comma-separated score columns.");
  return {
    title: fields.title.value.trim(),
    columns,
    listTitle: fields.listTitle.value.trim(),
    listsEnabled: fields.listsEnabled.checked,
    scoresPublic: fields.scoresPublic.checked,
    listsPublic: fields.listsPublic.checked,
  };
}

async function saveChange(change) {
  if (role !== "editor" || busy) return;
  const before = structuredClone(state);
  change();
  busy = true;
  updateVisibility();
  try { await persist(); }
  catch (error) { state = before; updateVisibility(); say(error.message); }
  finally { busy = false; updateVisibility(); }
}

async function persist(config = board, credentials = {}) {
  const result = await api(`/api/boards/${encodeURIComponent(boardId)}`, {
    method: "PUT",
    body: JSON.stringify({ board: config, state, revision, ...credentials }),
  });
  revision = result.revision;
}

async function loadBoard() {
  try {
    const result = await api(`/api/boards/${encodeURIComponent(boardId)}`);
    board = result.board;
    state = result.state;
    revision = result.revision;
    role = result.role;
    welcome.hidden = true;
    boardView.hidden = false;
    document.querySelector("#share-link").textContent = `${location.origin}${location.pathname}?board=${encodeURIComponent(boardId)}`;
    updateVisibility();
  } catch (error) {
    welcome.hidden = true;
    boardView.hidden = false;
    boardView.innerHTML = "";
    boardView.append(text("h1", "", "This scoreboard is unavailable."), text("p", "lede", error.message));
  }
}

createForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const submit = createForm.querySelector("button[type=submit]");
  submit.disabled = true;
  try {
    const fields = createForm.elements;
    const newBoard = formBoard(createForm);
    const result = await api("/api/boards", {
      method: "POST",
      body: JSON.stringify({
        board: newBoard,
        editorPassword: fields.editorPassword.value,
        viewerPassword: fields.viewerPassword.value,
      }),
    });
    boardId = result.id;
    localStorage.setItem(TOKEN_PREFIX + boardId, result.token);
    history.replaceState(null, "", `?board=${encodeURIComponent(boardId)}`);
    await loadBoard();
    say("Your board is ready. Save its link and editor password.");
  } catch (error) { say(error.message); }
  finally { submit.disabled = false; }
});

playerForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const name = new FormData(playerForm).get("name").trim();
  if (!name) return;
  await saveChange(() => state.players.push({ id: crypto.randomUUID(), name, scores: board.columns.map(() => 0) }));
  if (state.players.some((player) => player.name === name)) playerForm.reset();
});

listForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const value = new FormData(listForm).get("text").trim();
  if (!value) return;
  await saveChange(() => state.lists.push({ id: crypto.randomUUID(), text: value, done: false }));
  if (state.lists.some((item) => item.text === value)) listForm.reset();
});

settingsForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const submit = settingsForm.querySelector("button[type=submit]");
  submit.disabled = true;
  try {
    const nextBoard = formBoard(settingsForm);
    const nextState = structuredClone(state);
    nextState.players = nextState.players.map((player) => ({
      ...player,
      scores: nextBoard.columns.map((_, index) => player.scores[index] || 0),
    }));
    const fields = settingsForm.elements;
    busy = true;
    board = nextBoard;
    state = nextState;
    updateVisibility();
    await persist(nextBoard, {
      editorPassword: fields.editorPassword.value || undefined,
      viewerPassword: fields.viewerPassword.value || undefined,
      clearViewerPassword: fields.clearViewerPassword.checked,
    });
    populateSettings();
    say("Board settings saved.");
  } catch (error) {
    say(error.message);
    await loadBoard();
  } finally { busy = false; submit.disabled = false; updateVisibility(); }
});

accessForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  accessError.textContent = "";
  const submit = accessForm.querySelector("button[type=submit]");
  submit.disabled = true;
  try {
    const fields = accessForm.elements;
    const result = await api(`/api/boards/${encodeURIComponent(boardId)}/login`, {
      method: "POST",
      body: JSON.stringify({ access: fields.access.value, password: fields.password.value }),
    });
    localStorage.setItem(TOKEN_PREFIX + boardId, result.token);
    accessForm.reset();
    await loadBoard();
  } catch (error) { accessError.textContent = error.message; }
  finally { submit.disabled = false; }
});

document.querySelector("#editor-button").addEventListener("click", () => {
  accessForm.elements.access.value = "editor";
  document.querySelector("#access-card").hidden = false;
  accessForm.elements.password.focus();
});
document.querySelector("#refresh-button").addEventListener("click", () => loadBoard());
document.querySelector("#logout-button").addEventListener("click", () => {
  localStorage.removeItem(TOKEN_PREFIX + boardId);
  role = null;
  loadBoard();
});

if (boardId) loadBoard();
else welcome.hidden = false;
