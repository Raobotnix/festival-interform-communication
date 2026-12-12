# Charity Week Stall Dashboard

A shared dashboard for tracking waffles owed between forms and keeping a live
leaderboard for keepy-uppies and shots on goal.

## Deploy on Cloudflare Pages

GitHub Pages can host static files, but it cannot securely enforce a password
or provide shared, persistent data by itself. This app uses Cloudflare Pages
Functions and a D1 database for those features.

1. Create a Cloudflare D1 database:

   ```sh
   npx wrangler d1 create charity-week-dashboard
   ```

   Put the returned `database_id` in `wrangler.toml`, replacing the placeholder,
   then apply the schema:

   ```sh
   npx wrangler d1 migrations apply charity-week-dashboard --remote
   ```
2. Create/connect the Cloudflare Pages project. Set the build output directory
   to `public`; there is no build command. The checked-in `functions/` routes
   are deployed with the site.
3. Set these **Secrets** in the Cloudflare Pages project settings (or with
   `wrangler pages secret put SECRET_NAME --project-name charity-week-dashboard`):
   - `DASHBOARD_PASSWORD`: the password shared with both forms.
   - `TOKEN_SECRET`: a long, random signing key, for example generated with
     `openssl rand -base64 32`.
4. Deploy the site. For a repository-connected project, pushes deploy
   automatically. Alternatively, deploy with:

   ```sh
   npx wrangler pages deploy public --project-name charity-week-dashboard
   ```

The required Cloudflare binding is **`DB`** (D1). Configure it in
`wrangler.toml` and the Pages project. `DASHBOARD_PASSWORD` and `TOKEN_SECRET`
are secrets, not bindings. `TOKEN_SECRET` should remain stable so active login
tokens remain valid until they expire. Dashboard changes are shared through
D1, conflicting edits are retried, and other open dashboards refresh every five
seconds.

## Use

Log in with the configured dashboard password. Add a person, the form sending
the waffle, and an optional note to the waffle panel. Mark the waffle delivered
when it has been handed over. Add players to the scoreboard, then use the
`+`/`−` controls to update each event's score. Drag the divider to choose the
panel ratio; the waffle panel can also be minimized. The panel ratio is saved
in the current browser.

The app is intentionally a small event dashboard, not an account system:
everyone with the shared password can edit or remove entries.
