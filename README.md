# Charity Week Stall Dashboard

A shared dashboard for tracking waffles owed between forms and keeping a live
leaderboard for keepy-uppies and shots on goal.

## Set up and deploy on Cloudflare Pages

GitHub Pages can host static files, but it cannot securely enforce a password
or provide shared, persistent data by itself. This app uses Cloudflare Pages
Functions and a D1 database for those features. You can set it up entirely in
the Cloudflare and GitHub web interfaces; Wrangler CLI is not required.

1. In the Cloudflare dashboard, open **Storage & databases → D1 SQL Database**
   and create a database named `charity-week-dashboard`.
2. Open that database's **Console** and run this SQL to initialize its schema:

   ```sql
   CREATE TABLE IF NOT EXISTS dashboard_state (
     id INTEGER PRIMARY KEY CHECK (id = 1),
     data TEXT NOT NULL,
     updated_at TEXT NOT NULL,
     revision INTEGER NOT NULL DEFAULT 0
   );

   INSERT OR IGNORE INTO dashboard_state (id, data, updated_at)
   VALUES (1, '{"waffles":[],"players":[]}', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
   ```

   These statements are also in `migrations/0001_create_dashboard_state.sql`.
3. Copy the database's **UUID / database ID**. In GitHub, open `wrangler.toml`,
   click **Edit**, and replace `REPLACE_WITH_YOUR_D1_DATABASE_ID` with that ID.
   Commit the change to the branch you plan to deploy. The `DB` binding is
   already declared in this file, so you do not need to add a separate binding
   in Cloudflare's Pages settings.
4. In Cloudflare, go to **Workers & Pages → Create application → Pages →
   Connect to Git**, select this repository, and configure:
   - Framework preset: **None**
   - Build command: leave blank
   - Build output directory: `public`
   - Production branch: `main`
5. In the Pages project's **Settings → Variables and Secrets**, add these as
   **Secrets** for the environment you are deploying (Production, and Preview
   too if you will test preview deployments):
   - `DASHBOARD_PASSWORD`: the password shared with both forms.
   - `TOKEN_SECRET`: a long, random signing key. Generate one using a password
     manager or a secure random generator.
6. Deploy. Connect the project to GitHub so pushes deploy automatically.
   Merging the pull request to `main` deploys production; a push to another
   branch creates a preview deployment.

The required Cloudflare binding is **`DB`** (D1), declared in `wrangler.toml`.
`DASHBOARD_PASSWORD` and `TOKEN_SECRET` are secrets, not bindings. Keep
`TOKEN_SECRET` unchanged so active login tokens remain valid until they expire.
Dashboard changes are shared through D1, conflicting edits are retried, and
other open dashboards refresh every five seconds.

## Use

Log in with the configured dashboard password. Add a person, the form sending
the waffle, and an optional note to the waffle panel. Mark the waffle delivered
when it has been handed over. Add players to the scoreboard, then use the
`+`/`−` controls to update each event's score. Drag the divider to choose the
panel ratio; the waffle panel can also be minimized. The panel ratio is saved
in the current browser.

The app is intentionally a small event dashboard, not an account system:
everyone with the shared password can edit or remove entries.
