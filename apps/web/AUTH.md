# Local authentication, groups and download permissions

Everything except `/welcome`, `/tos`, `/privacy`, static assets and the public auth endpoints requires a session.
Accounts are stored in a **local SQLite file** (`auth.sqlite` in the data folder; needs Node 22.13+) with nothing to set up. To use
**Supabase** instead, set `NEXT_PUBLIC_SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` and apply
`supabase/migrations/20261221000000_local_auth.sql` and `20261222000000_download_stats.sql` (their tables have RLS on with no
policies, so the anon key cannot read them).
`AUTH_STORAGE=local|supabase|auto` forces a choice. The same code runs on both; the local mode answers supabase-js's requests
from SQLite (`lib/auth/local-db.ts`).

## Settings file
All settings can live in one file, `caplayground.env` in the repo root. It is committed with safe defaults; secrets and per-PC
changes go in `caplayground.local.env` beside it (git-ignored), which overrides it. One `KEY=VALUE` per line, `#` for comments,
Windows paths exactly as written, restart to apply. Real environment variables win over both files. Changing a `NEXT_PUBLIC_*` value makes the launcher rebuild.

## Setup
1. Nothing is required for local accounts. For Supabase, apply the migration and set the variables above.
2. Start it (below). Edit `caplayground.env` for anything else; `apps/web/.env.example` lists every option.
3. `npm ci && npm run build && npm run start` in `apps/web` (dev: `npm run dev`). Both use `server.mjs`, which records the real
   socket peer (Next fills `X-Forwarded-*` itself, so the bypass cannot be decided from headers alone).
   `start:next` / `dev:next` skip it: no localhost bypass and client IPs log as `unknown` unless `TRUST_PROXY` applies.
3b. Linux/macOS: `./start-caplayground.sh` (repo root; systemd unit in `scripts/linux/`). Windows: double-click `Start-CAPlayground.bat` (repo root). It runs `scripts/windows/run-from-source.js`: `npm ci` when
   `package-lock.json` changed, a rebuild when the commit changed, then `server.mjs`: HTTPS on `0.0.0.0:3443`, with port 3000 redirecting there. Put any
   settings in `caplayground.env` first. Opened from that PC, a server started this way on Windows makes you the local admin;
  every other device, and every Linux or macOS install, signs in (see "Signing in at the server itself").
4. On start, if no admin exists the server creates one named `admin` with a random password and prints it once in the terminal
   (it is stored only as a hash). Use `INITIAL_ADMIN_USER` / `INITIAL_ADMIN_PASSWORD` to choose your own instead, or
   `AUTH_STARTUP_ADMIN=false` to create the owner on the "Get Started" screen. Lost the password? Run `npm run reset-admin` in
   `apps/web` (or `node scripts/reset-admin.mjs [username]`) on the server machine: it sets a new random password, signs that account out
   everywhere and prints it. Or, where the localhost bypass is on, open the app on the server PC and reset it on the Users page.

## Settings precedence
real environment variable > `caplayground.local.env` > `caplayground.env` > (for the Next.js-managed `apps/web/.env.local`, which is read only for variables none of those set).

## Sessions
Sessions are revocable server-side rows. A session that is used slides forward (`AUTH_SESSION_TTL_HOURS`, default 168, is the idle window) up to a hard cap
(`AUTH_SESSION_MAX_DAYS`, default 30); the cookie is re-issued when it slides. `/security` lists your signed-in devices and can sign them out. Expired sessions and
passkey challenges are purged at start and hourly.

## Download counters
Without the upstream Supabase `wallpaper_stats` project, downloads are counted in the account database (`auth_download_stats`; the same person downloading the same
wallpaper again within 30 minutes counts once).

## Design notes
- Passwords: scrypt N=2^17 r=8 p=1 (~128 MiB, ~0.3 s). Passkeys: `@simplewebauthn/server` v14, discoverable, user verification required.
- Sessions: random 256-bit token in an `HttpOnly; SameSite=Lax` cookie (`Secure` over HTTPS / trusted `X-Forwarded-Proto: https`);
  the built-in HTTPS port names it `__Secure-caplayground_session`;
  only its SHA-256 is stored. Disable, delete, password reset and demotion revoke sessions immediately.
- CSRF: unsafe methods must be same-origin (Origin / Sec-Fetch-Site / Referer, checked in `middleware.ts` and again in
  `handle()`; the two file upload routes skip the middleware, so that large files arrive whole) and, on
  authenticated routes, carry the per-session `X-CSRF-Token`.
- Brute force: counted from the auth log (per IP, per IP+username, per username), so it works across serverless instances.
  The same counters limit the current password on a password change and the setup token on first-run setup.
- Download rule (single place: `lib/auth/permissions.ts`): admin = all; user = union of tags of their groups; no groups or
  no tags = nothing; items with no tags = admin only; `DOWNLOAD_TAG_MATCH=any|all`.
- Tags: upstream `wallpapers.json` has none, so each wallpaper gets derived `source:<from>` and `creator:<name>` tags plus
  admin-assigned tags (Groups page, "Library tags"). Files of the Local tab carry `source:local` in the same way. Downloads go through `/api/wallpapers/file?id=` which authorises,
  logs `download_denied` on 403, then pipes the upstream body with `Range` forwarded (206 / Content-Range preserved).
  The upstream raw GitHub URLs remain public; this gates the app, not GitHub.
- Streaming: middleware only allows/redirects; it never buffers or touches bodies. The session lookup is read-only (a
  `last_seen_at` touch at most every 5 min per session). For heavy media use set `AUTH_SESSION_CACHE_SECONDS=5`.
- Known limit: "Open in Pocket Poster" was removed from the gallery, because that external app cannot send the session cookie.

## Signing in at the server itself
The localhost bypass makes whoever opens the app on the server itself an admin, without a password. It applies only to a
loopback connection with a loopback `Host` and no forwarding header. A reverse proxy on the same machine that adds none
(nginx with nothing but `proxy_pass`) sends exactly that for every visitor, so the bypass is **off by default**.
- The Windows launcher turns it on, unless `TRUST_PROXY`, `AUTH_ORIGIN` or `AUTH_RP_ID` is set.
- `AUTH_BYPASS_LOCALHOST=true` or `false` decides it on any system. Leave it off where a proxy runs on the same machine.
- The server prints which applies when it starts (`sign-in at this computer: ...`).

## Reverse proxy (nginx)
```nginx
location / {
    proxy_pass http://127.0.0.1:3000;
    proxy_http_version 1.1;
    proxy_set_header Host              $host;
    proxy_set_header X-Real-IP         $remote_addr;
    proxy_set_header X-Forwarded-For   $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_set_header X-Forwarded-Host  $host;
    proxy_buffering off;          # stream files, keep Range/206 snappy
    proxy_request_buffering off;
    proxy_read_timeout 3600s;
    client_max_body_size 256m;    # wallpapers; nginx refuses anything over 1 MB by default (PROJECT_MAX_FILE_MB)
}
```
With it: `TRUST_PROXY=127.0.0.1,::1`, `AUTH_ORIGIN=https://your.domain`, `AUTH_RP_ID=your.domain`.
With the Docker install the proxy's connections reach the server from Docker's network, not from loopback: use
`TRUST_PROXY=172.16.0.0/12` and `CAP_BIND=127.0.0.1` (see "Linux server: one command" in the README).
These headers also mean that requests through the proxy never get the localhost bypass.
Port 3000 serves a request only when it carries `X-Forwarded-Proto: https` and `TRUST_PROXY` is set; anything else is redirected to the HTTPS port.

## How to test
1. Bypass vs proxy: `curl -ki https://localhost:3443/api/auth/me` returns 401, or the local admin where the bypass is on; with `-H 'X-Forwarded-For: 1.2.3.4'` it returns 401 either way; `curl -i localhost:3000/` returns 307 to the HTTPS port.
2. First run: `/?preview_auth=1` shows Get Started; create the admin; check `/admin/auth-log` for `user_created` + `login_success`.
3. Password and passkey: sign out (menu), sign in; add passkeys on `/security`, sign in with "Sign in with Passkey".
4. Seeking: `curl -ks -o /dev/null -D- -H 'Range: bytes=0-99' -b '__Secure-caplayground_session=...' 'https://localhost:3443/api/wallpapers/file?id=<id>'` returns 206 with Content-Range.
5. Real IPs: sign in through the proxy and confirm your public IP in the Auth Log.
6. Users page: create a user, Groups page: create a group with tag `source:website`, add the user.
7. Restricted download: as a user whose groups lack the tag, `GET /api/wallpapers/file?id=<id>` returns 403 and a `download_denied` row appears.

## Server-side storage (projects, imports, user imports)
Set `CAPLAYGROUND_DIR` (the Windows launcher reads it from `caplayground.txt` in the repo root, created on first run, default
`<repo>\projects-data`; delete the file to reset it, the word `browser` turns server storage off) and the server keeps one tidy folder:

```
projects-data\            (or wherever the root points)
  projects\<project id>\        meta.json + the project's files, shared by every signed-in account
  imports\                      read-only .tendies / .ca library: drop files here (the gallery's Local tab)
  user imports\                 .tendies / .ca / .zip files imported in the editor (saved automatically)
```
`PROJECTS_DIR` overrides only the projects folder. Paths are validated (no `..`, absolute or backslash paths), writes are atomic and
each file is capped by `PROJECT_MAX_FILE_MB` (default 256). Projects are not separated per account: any signed-in user can open any project.

**Local wallpapers.** `/wallpapers` has a Local tab listing the `.tendies` and `.ca` files directly inside `imports\`
(`IMPORTS_DIR` moves it). A `.ca` file must be a zip archive; unpacked `.ca` folders, dotfiles and files that are not a
complete wallpaper archive are skipped, the latter with a warning in the server terminal. The thumbnail is an image of the
same name beside the file (`sunset.tendies` + `sunset.png`; also `.jpg`, `.jpeg`, `.webp`, `.gif`; up to 8 MB), else the best picture
inside the archive, else a placeholder. A picture from inside the archive is shown as a copy of at most 640 pixels, never the
file itself. Links that lead out of the folder are refused. Downloading and opening follow the
group rules above: every file carries the tag `source:local`, plus any tag an admin gives it on the Groups page. Its id is
derived from the file name, so renaming a file drops those extra tags.

One-time migration at first use: project folders found in the older locations (`projects.txt`, `projects-data/`, passed by the launcher
as `CAP_LEGACY_PROJECTS_DIRS`, plus account sub-folders such as `<projects>/<account>/<id>`) are **moved** into `projects\<id>`;
an id that already exists is left alone. The data folder's own `imports\`, `exports\`, `mcp-backups\` and trash folders are never
treated as projects; a deleted project that an earlier version had moved back into `projects\` is returned to `.trash\`. The first time a browser loads the projects list it also copies its own browser-storage
projects to the server (the local copy is kept). Unset both variables to go back to browser storage.
