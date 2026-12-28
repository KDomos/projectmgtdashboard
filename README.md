# Emmanuel Workspace

An offline-capable, responsive project dashboard split into separate files:

- `index.html` — Layout and containers
- `styles.css` — Responsive styling and initials avatar components
- `app.js` — State, `localStorage` persistence, **My Structures**, **Admin Privileges**, audit logging, Kanban drag-and-drop, and Chart.js visualizations

The workspace starts empty without sample records. Site text uses Verdana, with Courier headings.
Completed projects can be archived and restored from the Archives view.

## Run Locally
Open `index.html` in any modern browser. Service workers and cloud sync require HTTPS or localhost; `file://` supports local storage only.

## Offline & Cloud Sync
1. Deploy the site over HTTPS (GitHub Pages works) and open it once while online so the service worker can cache the app shell.
2. Create a Supabase project and run [`supabase/schema.sql`](./supabase/schema.sql) in its SQL Editor. The table uses row-level security so each signed-in account can access only its own workspace.
3. In **Settings → Offline & Cloud Sync**, enter the Supabase project URL and public/anon key, then create an account or sign in. Never use a service-role or private key in the browser.
4. On each device, save the same project URL/key and sign in to the same account. Edits are saved to localStorage first and queued until Supabase is reachable.

The outbox coalesces edits into the latest full-workspace snapshot. If two devices make conflicting offline edits, the newer snapshot replaces the older one; export a backup before syncing if you need to preserve both.
