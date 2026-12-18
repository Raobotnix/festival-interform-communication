# Scoreboard Studio

Create a live scoreboard for a festival, classroom, club, or friendly competition. Each board has its own share link, editor password, custom score columns, and optional list. Scores and lists can be public or private; private content is only returned by the API after viewer or editor authentication.

## Cloudflare Pages and D1 setup

This project uses Cloudflare Pages Functions and D1, with no build step or external runtime dependencies.

1. In Cloudflare, create a D1 database and bind it to the Pages project as **`DB`**. The repository's `wrangler.toml` contains the binding and configured database ID; update the ID there if deploying to a different database.
2. Initialize the database in its D1 Console. For a new database, run `migrations/0001_create_dashboard_state.sql` and then `migrations/0002_create_scoreboards.sql`. For an existing installation that already ran migration 0001, run only migration 0002. The second migration also carries the existing Festival dashboard's scores and waffle handoffs into a starter board named `festival-dashboard`.
3. Connect the repository to **Workers & Pages → Create application → Pages → Connect to Git**. Use framework preset **None**, no build command, output directory `public`, and production branch `main`.
4. Add a Cloudflare Pages secret named **`TOKEN_SECRET`** with a long, random value. Use the same value for production and preview environments. Keep it stable to avoid invalidating active login tokens. `DASHBOARD_PASSWORD` and `VIEW_PASSWORD` remain supported only as a compatibility fallback for the migrated `festival-dashboard`; new boards use their own passwords.
5. Deploy. Connect GitHub to Cloudflare so pushes to branches create previews and merges to `main` deploy production.

Never expose `TOKEN_SECRET` in client-side code. Board passwords are individually salted and hashed before storage in D1. No user account or third-party authentication service is required.

## Create and share a board

Open the site and complete **Set up your scoreboard**. Choose a title, one to six comma-separated score columns, and a list title. Decide whether to include a list, whether scores are public, and whether the list is public. Set an editor password (10+ characters). Set a viewer password (8+ characters) whenever scores or an enabled list are private. The app creates a unique link and signs you in as the editor; keep the editor password and link safe.

Anyone with the board link can view public data. A viewer password reveals private scores and/or lists without granting editing access. The editor password permits editing names, scores, lists, titles, columns, and visibility. Access is link-and-password based, not tied to individual accounts, so share passwords only with the intended people.

Open an existing board at `/?board=<board-id>`. Editors can update board settings at any time, including changing passwords. Clearing a viewer password is allowed only when all enabled content is public. Data is saved to D1, with revision checks to avoid silently overwriting another editor's changes. Open boards refresh from D1 every minute; use **Refresh** for an immediate update.

## Existing Festival board

The second migration creates `/?board=festival-dashboard` from existing `dashboard_state` data, with keepy-uppies and shots-on-goal columns plus the waffles as a viewer-only list. The old `DASHBOARD_PASSWORD` and `VIEW_PASSWORD` secrets can sign in to that board until you set per-board passwords in its editor settings. If you did not previously configure those secrets, open the starter board after deploying and set credentials while authenticated as an editor; otherwise the migration's starter board is still available to public viewers, but has no legacy password access.
