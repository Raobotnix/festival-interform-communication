const encoder = new TextEncoder();
const decoder = new TextDecoder();
const tokenLifetimeSeconds = 12 * 60 * 60;
const passwordIterations = 120000;

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
}

function encodeBase64Url(bytes) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

function decodeBase64Url(value) {
  const normalized = value.replaceAll("-", "+").replaceAll("_", "/");
  const binary = atob(normalized + "=".repeat((4 - normalized.length % 4) % 4));
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

async function derivePassword(password, salt) {
  const key = await crypto.subtle.importKey("raw", encoder.encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt, iterations: passwordIterations },
    key,
    256,
  );
  return new Uint8Array(bits);
}

async function hashPassword(password) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return { salt: encodeBase64Url(salt), hash: encodeBase64Url(await derivePassword(password, salt)) };
}

async function verifyPassword(password, salt, expected) {
  if (!salt || !expected) return false;
  const actual = await derivePassword(password, decodeBase64Url(salt));
  const wanted = decodeBase64Url(expected);
  if (actual.length !== wanted.length) return false;
  let difference = 0;
  for (let index = 0; index < actual.length; index += 1) difference |= actual[index] ^ wanted[index];
  return difference === 0;
}

async function sign(payload, secret) {
  const key = await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const signature = await crypto.subtle.sign("HMAC", key, encoder.encode(payload));
  return encodeBase64Url(new Uint8Array(signature));
}

async function createToken(secret, boardId, role) {
  const payload = encodeBase64Url(encoder.encode(JSON.stringify({
    boardId,
    role,
    exp: Math.floor(Date.now() / 1000) + tokenLifetimeSeconds,
  })));
  return `${payload}.${await sign(payload, secret)}`;
}

async function readToken(request, secret, boardId) {
  const token = request.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
  if (!token || !secret) return null;
  const [payload, signature, extra] = token.split(".");
  if (!payload || !signature || extra) return null;
  try {
    const key = await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["verify"]);
    const valid = await crypto.subtle.verify(key, decodeBase64Url(signature), encoder.encode(payload));
    if (!valid) return null;
    const claims = JSON.parse(decoder.decode(decodeBase64Url(payload)));
    if (
      claims.boardId !== boardId ||
      !Number.isInteger(claims.exp) ||
      claims.exp <= Math.floor(Date.now() / 1000) ||
      !["viewer", "editor"].includes(claims.role)
    ) return null;
    return claims;
  } catch {
    return null;
  }
}

function boundedText(value, maxLength) {
  return typeof value === "string" && value.trim().length > 0 && value.trim().length <= maxLength;
}

function normalizeBoard(input) {
  if (!input || typeof input !== "object") return null;
  const title = typeof input.title === "string" ? input.title.trim() : "";
  const listTitle = typeof input.listTitle === "string" ? input.listTitle.trim() : "";
  const columns = Array.isArray(input.columns)
    ? input.columns.map((column) => typeof column === "string" ? column.trim() : "")
    : [];
  if (!boundedText(title, 100) || !boundedText(listTitle, 60)) return null;
  if (columns.length < 1 || columns.length > 6 || columns.some((column) => !boundedText(column, 32))) return null;
  if (![input.listsEnabled, input.scoresPublic, input.listsPublic].every((value) => typeof value === "boolean")) return null;
  return { title, listTitle, columns, listsEnabled: input.listsEnabled, scoresPublic: input.scoresPublic, listsPublic: input.listsPublic };
}

function validState(state, columnCount) {
  if (!state || !Array.isArray(state.players) || !Array.isArray(state.lists)) return false;
  if (state.players.length > 500 || state.lists.length > 500) return false;
  const ids = new Set();
  const validId = (id) => {
    if (!boundedText(id, 80) || ids.has(id)) return false;
    ids.add(id);
    return true;
  };
  return state.players.every((player) =>
    player && validId(player.id) && boundedText(player.name, 80) &&
    Array.isArray(player.scores) && player.scores.length === columnCount &&
    player.scores.every((score) => Number.isInteger(score) && score >= 0 && score <= 1_000_000),
  ) && state.lists.every((item) =>
    item && validId(item.id) && boundedText(item.text, 300) && typeof item.done === "boolean",
  );
}

function needsViewerPassword(board) {
  return !board.scoresPublic || (board.listsEnabled && !board.listsPublic);
}

async function findBoard(env, id) {
  if (!env.DB) return { error: jsonResponse({ error: "The Cloudflare D1 binding DB is not configured." }, 500) };
  const row = await env.DB.prepare("SELECT * FROM scoreboards WHERE id = ?").bind(id).first();
  return row ? { row } : { error: jsonResponse({ error: "Scoreboard not found." }, 404) };
}

function publicBoard(row, state, role) {
  const authorized = role === "editor" || role === "viewer";
  return {
    board: {
      id: row.id,
      title: row.title,
      columns: JSON.parse(row.columns_json),
      listTitle: row.list_title,
      listsEnabled: Boolean(row.lists_enabled),
      scoresPublic: Boolean(row.scores_public),
      listsPublic: Boolean(row.lists_public),
    },
    state: {
      players: authorized || row.scores_public ? state.players : [],
      lists: row.lists_enabled && (authorized || row.lists_public) ? state.lists : [],
    },
    revision: row.revision,
    role: role || null,
  };
}

async function handleCreate(request, env) {
  if (!env.DB || !env.TOKEN_SECRET) return jsonResponse({ error: "Cloudflare D1 and the TOKEN_SECRET secret must be configured." }, 500);
  let body;
  try { body = await request.json(); } catch { return jsonResponse({ error: "Invalid request body." }, 400); }
  const board = normalizeBoard(body?.board);
  if (!board || !validState({ players: [], lists: [] }, board.columns.length)) {
    return jsonResponse({ error: "Enter a title, one to six column names, and a list title." }, 400);
  }
  if (!boundedText(body.editorPassword, 128) || body.editorPassword.length < 10) {
    return jsonResponse({ error: "Choose an editor password with at least 10 characters." }, 400);
  }
  if (needsViewerPassword(board) && (!boundedText(body.viewerPassword, 128) || body.viewerPassword.length < 8)) {
    return jsonResponse({ error: "Private boards and lists need a viewer password of at least 8 characters." }, 400);
  }
  if (body.viewerPassword && (!boundedText(body.viewerPassword, 128) || body.viewerPassword.length < 8)) {
    return jsonResponse({ error: "Viewer passwords must be at least 8 characters." }, 400);
  }
  const editor = await hashPassword(body.editorPassword);
  const viewer = body.viewerPassword ? await hashPassword(body.viewerPassword) : null;
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  await env.DB.prepare(`INSERT INTO scoreboards
    (id, title, columns_json, list_title, lists_enabled, scores_public, lists_public,
     editor_salt, editor_hash, viewer_salt, viewer_hash, data, revision, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`)
    .bind(id, board.title, JSON.stringify(board.columns), board.listTitle, Number(board.listsEnabled), Number(board.scoresPublic), Number(board.listsPublic), editor.salt, editor.hash, viewer?.salt || null, viewer?.hash || null, JSON.stringify({ players: [], lists: [] }), now, now)
    .run();
  return jsonResponse({ id, token: await createToken(env.TOKEN_SECRET, id, "editor") }, 201);
}

async function handleBoard(request, env, id, isLogin) {
  const found = await findBoard(env, id);
  if (found.error) return found.error;
  const row = found.row;
  if (isLogin) {
    if (request.method !== "POST") return jsonResponse({ error: "Method not allowed." }, 405);
    if (!env.TOKEN_SECRET) return jsonResponse({ error: "The TOKEN_SECRET secret is not configured." }, 500);
    let body;
    try { body = await request.json(); } catch { return jsonResponse({ error: "Invalid request body." }, 400); }
    if (!boundedText(body?.password, 128) || !["viewer", "editor"].includes(body.access)) {
      return jsonResponse({ error: "Choose an access level and enter a password." }, 400);
    }
    let valid = false;
    if (body.access === "editor") {
      valid = row.editor_hash
        ? await verifyPassword(body.password, row.editor_salt, row.editor_hash)
        : id === "festival-dashboard" && Boolean(env.DASHBOARD_PASSWORD) && body.password === env.DASHBOARD_PASSWORD;
    } else {
      valid = row.viewer_hash
        ? await verifyPassword(body.password, row.viewer_salt, row.viewer_hash)
        : id === "festival-dashboard" && Boolean(env.VIEW_PASSWORD) && body.password === env.VIEW_PASSWORD;
    }
    if (!valid) return jsonResponse({ error: "That password was not accepted." }, 401);
    return jsonResponse({ token: await createToken(env.TOKEN_SECRET, id, body.access), role: body.access });
  }

  const claims = await readToken(request, env.TOKEN_SECRET, id);
  if (request.method === "GET") {
    return jsonResponse(publicBoard(row, JSON.parse(row.data), claims?.role));
  }
  if (request.method !== "PUT") return jsonResponse({ error: "Method not allowed." }, 405);
  if (claims?.role !== "editor") return jsonResponse({ error: "Editor access is required." }, 401);
  let body;
  try { body = await request.json(); } catch { return jsonResponse({ error: "Invalid request body." }, 400); }
  const board = normalizeBoard(body?.board);
  const state = body?.state;
  if (!board || !validState(state, board.columns.length) || !Number.isInteger(body.revision) || body.revision < 0) {
    return jsonResponse({ error: "Check the board settings and entries, then try again." }, 400);
  }
  let editorCredentials = null;
  if (body.editorPassword) {
    if (typeof body.editorPassword !== "string" || body.editorPassword.length < 10 || body.editorPassword.length > 128) {
      return jsonResponse({ error: "Editor passwords must be at least 10 characters." }, 400);
    }
    editorCredentials = await hashPassword(body.editorPassword);
  }
  let viewerCredentials = null;
  if (body.viewerPassword) {
    if (typeof body.viewerPassword !== "string" || body.viewerPassword.length < 8 || body.viewerPassword.length > 128) {
      return jsonResponse({ error: "Viewer passwords must be at least 8 characters." }, 400);
    }
    viewerCredentials = await hashPassword(body.viewerPassword);
  }
  const viewerSalt = body.clearViewerPassword ? null : viewerCredentials?.salt || row.viewer_salt;
  const viewerHash = body.clearViewerPassword ? null : viewerCredentials?.hash || row.viewer_hash;
  if (needsViewerPassword(board) && !viewerHash && !(id === "festival-dashboard" && env.VIEW_PASSWORD)) {
    return jsonResponse({ error: "Set a viewer password before making scores or lists private." }, 400);
  }
  const result = await env.DB.prepare(`UPDATE scoreboards SET title = ?, columns_json = ?, list_title = ?,
    lists_enabled = ?, scores_public = ?, lists_public = ?, data = ?, revision = revision + 1, updated_at = ?,
    editor_salt = COALESCE(?, editor_salt), editor_hash = COALESCE(?, editor_hash), viewer_salt = ?, viewer_hash = ?
    WHERE id = ? AND revision = ?`)
    .bind(board.title, JSON.stringify(board.columns), board.listTitle, Number(board.listsEnabled), Number(board.scoresPublic), Number(board.listsPublic), JSON.stringify(state), new Date().toISOString(), editorCredentials?.salt || null, editorCredentials?.hash || null, viewerSalt, viewerHash, id, body.revision)
    .run();
  if (!result.meta?.changes) return jsonResponse({ error: "This scoreboard changed elsewhere. Refresh and retry." }, 409);
  return jsonResponse({ revision: body.revision + 1 });
}

export async function onRequest({ request, env }) {
  const url = new URL(request.url);
  if (url.pathname === "/api/boards" && request.method === "POST") return handleCreate(request, env);
  const match = url.pathname.match(/^\/api\/boards\/([^/]+)(\/login)?$/);
  if (match) {
    let id;
    try { id = decodeURIComponent(match[1]); } catch { return jsonResponse({ error: "Invalid scoreboard link." }, 400); }
    return handleBoard(request, env, id, Boolean(match[2]));
  }
  return jsonResponse({ error: "Not found." }, 404);
}
