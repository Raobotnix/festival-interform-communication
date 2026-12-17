const encoder = new TextEncoder();
const tokenLifetimeSeconds = 12 * 60 * 60;

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
    },
  });
}

function encodeBase64Url(bytes) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

function decodeBase64Url(value) {
  const normalized = value.replaceAll("-", "+").replaceAll("_", "/");
  const binary = atob(normalized + "=".repeat((4 - (normalized.length % 4)) % 4));
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

async function sign(payload, secret) {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign("HMAC", key, encoder.encode(payload));
  return encodeBase64Url(new Uint8Array(signature));
}

async function createToken(secret, role) {
  const payload = encodeBase64Url(
    encoder.encode(JSON.stringify({
      role,
      exp: Math.floor(Date.now() / 1000) + tokenLifetimeSeconds,
    })),
  );
  return `${payload}.${await sign(payload, secret)}`;
}

async function isAuthorized(request, secret) {
  const token = request.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
  if (!token) return false;
  const [payload, signature, extra] = token.split(".");
  if (!payload || !signature || extra) return false;

  try {
    const key = await crypto.subtle.importKey(
      "raw",
      encoder.encode(secret),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["verify"],
    );
    const valid = await crypto.subtle.verify(
      "HMAC",
      key,
      decodeBase64Url(signature),
      encoder.encode(payload),
    );
    if (!valid) return false;
    const claims = JSON.parse(new TextDecoder().decode(decodeBase64Url(payload)));
    if (
      !Number.isInteger(claims.exp) ||
      claims.exp <= Math.floor(Date.now() / 1000) ||
      !["viewer", "editor"].includes(claims.role)
    ) {
      return null;
    }
    return claims;
  } catch {
    return null;
  }
}

function isBoundedString(value, maximumLength) {
  return typeof value === "string" && value.trim().length > 0 && value.length <= maximumLength;
}

function isValidState(state) {
  if (!state || typeof state !== "object" || !Array.isArray(state.waffles) || !Array.isArray(state.players)) {
    return false;
  }
  if (state.waffles.length > 500 || state.players.length > 100) return false;

  const validWaffles = state.waffles.every((waffle) =>
    waffle &&
    isBoundedString(waffle.id, 80) &&
    isBoundedString(waffle.recipient, 80) &&
    isBoundedString(waffle.from, 80) &&
    (waffle.note === "" || (typeof waffle.note === "string" && waffle.note.length <= 160)) &&
    typeof waffle.fulfilled === "boolean" &&
    typeof waffle.createdAt === "string",
  );
  const validPlayers = state.players.every((player) =>
    player &&
    isBoundedString(player.id, 80) &&
    isBoundedString(player.name, 80) &&
    Number.isInteger(player.keepyUppies) &&
    player.keepyUppies >= 0 &&
    player.keepyUppies <= 1_000_000 &&
    Number.isInteger(player.shotsOnGoal) &&
    player.shotsOnGoal >= 0 &&
    player.shotsOnGoal <= 1_000_000,
  );

  return validWaffles && validPlayers;
}

function canViewerMarkWafflesServed(currentState, nextState) {
  if (JSON.stringify(currentState.players) !== JSON.stringify(nextState.players)) return false;
  if (currentState.waffles.length !== nextState.waffles.length) return false;

  return currentState.waffles.every((waffle, index) => {
    const nextWaffle = nextState.waffles[index];
    const { fulfilled, ...details } = waffle;
    const { fulfilled: nextFulfilled, ...nextDetails } = nextWaffle;
    return JSON.stringify(details) === JSON.stringify(nextDetails) &&
      (!fulfilled || nextFulfilled);
  });
}

export async function onRequest(context) {
  const { request, env } = context;
  const url = new URL(request.url);

  if (url.pathname === "/api/login" && request.method === "POST") {
    if (!env.TOKEN_SECRET || (!env.DASHBOARD_PASSWORD && !env.VIEW_PASSWORD)) {
      return jsonResponse({ error: "Dashboard authentication is not configured." }, 500);
    }

    let body;
    try {
      body = await request.json();
    } catch {
      return jsonResponse({ error: "Invalid request body." }, 400);
    }
    if (typeof body?.password !== "string" || !["viewer", "editor"].includes(body.access)) {
      return jsonResponse({ error: "Choose a valid login type and enter its password." }, 400);
    }

    let role = null;
    if (body.password === env.DASHBOARD_PASSWORD) {
      role = "editor";
    } else if (body.access === "viewer" && !env.VIEW_PASSWORD) {
      return jsonResponse({ error: "Waffle viewing is not configured yet. Add the VIEW_PASSWORD secret in Cloudflare Pages." }, 503);
    } else if (body.access === "viewer" && body.password === env.VIEW_PASSWORD) {
      role = "viewer";
    }
    if (!role) {
      return jsonResponse({
        error: body.access === "viewer"
          ? "That viewer password was not accepted. Check VIEW_PASSWORD in Cloudflare Pages."
          : "That staff password was not accepted. Check DASHBOARD_PASSWORD in Cloudflare Pages.",
      }, 401);
    }

    return jsonResponse({ token: await createToken(env.TOKEN_SECRET, role), role });
  }

  if (url.pathname === "/api/scores" && request.method === "GET") {
    if (!env.DB) return jsonResponse({ error: "The D1 database binding DB is not configured." }, 500);
    const row = await env.DB.prepare("SELECT data, revision FROM dashboard_state WHERE id = 1").first();
    if (!row) return jsonResponse({ error: "Dashboard data is not initialized. Apply the D1 migration." }, 500);
    return jsonResponse({ players: JSON.parse(row.data).players });
  }

  if (url.pathname === "/api/state" && (request.method === "GET" || request.method === "PUT")) {
    const claims = env.TOKEN_SECRET ? await isAuthorized(request, env.TOKEN_SECRET) : null;
    if (!claims) {
      return jsonResponse({ error: "Please log in to continue." }, 401);
    }
    if (!env.DB) return jsonResponse({ error: "The D1 database binding DB is not configured." }, 500);

    if (request.method === "GET") {
      const row = await env.DB.prepare("SELECT data, revision FROM dashboard_state WHERE id = 1").first();
      if (!row) return jsonResponse({ error: "Dashboard data is not initialized. Apply the D1 migration." }, 500);
      return jsonResponse({ state: JSON.parse(row.data), revision: row.revision, role: claims.role });
    }
    let state;
    try {
      state = await request.json();
    } catch {
      return jsonResponse({ error: "Invalid request body." }, 400);
    }
    if (!isValidState(state?.state) || !Number.isInteger(state.revision) || state.revision < 0) {
      return jsonResponse({ error: "Dashboard data is invalid." }, 400);
    }

    if (claims.role === "viewer") {
      const currentRow = await env.DB.prepare(
        "SELECT data, revision FROM dashboard_state WHERE id = 1",
      ).first();
      if (!currentRow) {
        return jsonResponse({ error: "Dashboard data is not initialized. Apply the D1 migration." }, 500);
      }
      if (currentRow.revision !== state.revision) {
        return jsonResponse({ error: "Dashboard changed on another device." }, 409);
      }
      const currentState = JSON.parse(currentRow.data);
      if (!canViewerMarkWafflesServed(currentState, state.state)) {
        return jsonResponse({ error: "Viewer access can only mark waffles as served." }, 403);
      }
    }

    const result = await env.DB.prepare(
      "UPDATE dashboard_state SET data = ?, updated_at = ?, revision = revision + 1 WHERE id = 1 AND revision = ?",
    ).bind(
      JSON.stringify({ waffles: state.state.waffles, players: state.state.players }),
      new Date().toISOString(),
      state.revision,
    ).run();
    if (!result.meta?.changes) {
      return jsonResponse({ error: "Dashboard changed on another device." }, 409);
    }
    return jsonResponse({ revision: state.revision + 1 });
  }

  return jsonResponse({ error: "Not found." }, 404);
}
