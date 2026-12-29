<table width="100%">
  <tr>
    <td align="right" width="120">
      <img src="apps/web/public/icon-dark.png" alt="CAPlayground Logo" width="100" />
    </td>
    <td align="left">
      <h1>CAPlayground</h1>
      <h3 style="margin-top: -10px;">Create beautiful animated wallpapers for iOS and iPadOS on any desktop computer, on a server you run yourself.</h3>
    </td>
  </tr>
</table>

## Overview

CAPlayground is a web-based Core Animation editor for making animated wallpapers for iOS and iPadOS devices. This copy is set up for self-hosting: it adds its own accounts, passkeys, groups and download permissions, saves projects on the server, and ships offline documentation, so it works on a home or office network without any cloud service.

It is based on the open-source [CAPlayground](https://github.com/CAPlayground/CAPlayground) project by its contributors; the editor and the `.tendies` / `.ca` import and export code come from there.

### What you get

- **The editor:** layers (shapes, text, images, video, gradients, particle emitters, replicators, liquid glass), states and animations, Gyro parallax, a timeline, and export to `.tendies` (Nugget / Pocket Poster) or a `.ca` bundle.
- **Accounts:** username and password (scrypt) and passkeys, with several passkeys per person under your own labels. Sessions are server-side and revocable, there is a "signed-in devices" list, and disabling or deleting an account signs it out immediately.
- **Administration:** Users, Groups and Auth Log pages for admins. Groups decide which wallpaper tags their members may download, enforced on the server. The Auth Log records sign-ins, failures and denied downloads with the real client IP.
- **Server-side projects:** projects, imported files and accounts live in one data folder, the same from every device you sign in on. Projects that were stored in a browser are copied up once.
- **Safe by default:** every page and API route needs a session, CSRF and brute-force protection are on, and reverse proxies are supported (trusted-proxy settings, WebAuthn origin settings).
- **Offline documentation** at `/docs`, served by the app itself.

## Getting Started

### Prerequisites

- Node.js 22.13 or newer (accounts are stored in a local SQLite file via `node:sqlite`)
- npm (comes with Node). Bun also works for development, but `package-lock.json` is the lockfile the Windows launcher installs from.

### Windows: one click

Double-click `Start-CAPlayground.bat`. It installs dependencies, builds when the code changed, and starts the server. It does not open a browser: go to `https://127.0.0.1:3443` (see HTTPS below).

### Linux server: one command

For a Debian or Ubuntu server, x86-64 or 64-bit ARM. The installer runs the published Docker image, installing Docker first if it is missing. Nothing is built on your server.

```bash
curl -fsSL https://raw.githubusercontent.com/Chr0mX/CAPlayground/main/scripts/install.sh | sudo bash
```

It runs as root, so to read it before running it:

```bash
curl -fsSL https://raw.githubusercontent.com/Chr0mX/CAPlayground/main/scripts/install.sh -o install.sh
```

```bash
less install.sh && sudo bash install.sh
```

**Needs:** 1 GB of memory, 3 GB of free disk, ports `3443` and `3000`, and internet access.

**When it finishes** it prints the address, a setup token and where everything is:

1. Open the `https://` address. The browser warns until the device trusts the certificate (see [HTTPS](#https)).
2. Choose **Get Started**, enter the setup token and create your admin account.
3. Put `.tendies` or zipped `.ca` files in `/opt/caplayground/data/imports` for the gallery's Local tab.

**Options** go after `bash -s --`, for example on a cloud server, where the address it detects is usually a private one:

```bash
curl -fsSL https://raw.githubusercontent.com/Chr0mX/CAPlayground/main/scripts/install.sh | sudo bash -s -- --host 203.0.113.7,wallpapers.example.com --port 8443
```

| Option | Default | Meaning |
|---|---|---|
| `--host` | detected address and name | Addresses or names people use; the certificate is made for them |
| `--port`, `--http-port` | `3443`, `3000` | HTTPS port, and the plain port that redirects and hands out the certificate |
| `--dir`, `--data-dir` | `/opt/caplayground`, `<dir>/data` | Where to install, and where accounts, projects and wallpapers are kept |
| `--tag` | `latest` | Which published image: `latest` (the newest `main`), a version such as `1.0.0`, or `sha-<commit>` |
| `--image` | | Another image altogether, such as a fork's |
| `--yes` | | Ask no questions |
| `--uninstall` | | Stop and remove the server; settings and data stay. Add `--purge` to delete them too |

`sudo bash install.sh --help` lists the rest.

**Day to day**, in `/opt/caplayground`:

| To | Do this |
|---|---|
| See the state and the log | `sudo docker compose ps`, `sudo docker compose logs -f` |
| Change a setting | Edit `.env`, then `sudo docker compose up -d` |
| Update | Run the installer again. It fetches the newest image, keeps settings and data, backs the data up first and goes back if the new version does not start |
| Back up | `sudo docker compose stop && sudo tar -czf ~/caplayground-backup.tar.gz data .env && sudo docker compose start` |
| Forgot the admin password | `sudo docker compose exec caplayground reset-admin` prints the username and a new password (the old one cannot be shown: only a hash is stored). In the container's own terminal, or with `docker exec -it <container> reset-admin`, it is the same command |

Backups hold the accounts and the certificate's private key, so keep them private.

**On a domain, behind a reverse proxy on the same server,** add these to `/opt/caplayground/.env`, run `sudo docker compose up -d`, and point the proxy at `http://127.0.0.1:3000` with the headers in [`apps/web/AUTH.md`](apps/web/AUTH.md):

```
CAP_BIND=127.0.0.1
TRUST_PROXY=172.16.0.0/12
AUTH_ORIGIN=https://wallpapers.example.com
AUTH_RP_ID=wallpapers.example.com
```

`CAP_BIND` keeps the ports closed to other machines. `TRUST_PROXY` covers Docker's usual network addresses, which is where the proxy's connections appear to come from.

**Without the script,** with Docker and its Compose plugin already installed:

```bash
git clone https://github.com/Chr0mX/CAPlayground.git
```

```bash
cd CAPlayground
printf 'CAP_TLS_NAMES=192.168.1.20\nAUTH_STARTUP_ADMIN=false\nAUTH_SETUP_TOKEN=%s\n' "$(openssl rand -hex 24)" > .env
mkdir -p data && sudo chown 1000:1000 data
sudo docker compose up -d
```

Use your server's address for `CAP_TLS_NAMES`, and read the setup token from `.env`. To update: `git pull && sudo docker compose pull && sudo docker compose up -d`.

**The published image** is `ghcr.io/chr0mx/caplayground`. The [Docker image workflow](.github/workflows/docker.yml) builds it for x86-64 and 64-bit ARM, runs each one and publishes it only if both work. A push to `main` gives `latest`, `main` and `sha-<commit>`; a tag `v1.2.3` gives `1.2.3` and `1.2`. The package is public. In a fork, check its visibility under **Package settings**.

**For development,** build the image from your own code instead, with the same `.env` and `data/` as above. It needs 5 GB of free disk:

```bash
sudo docker compose -f compose.yaml -f compose.build.yaml up -d --build
```

The installer can do the same: `--source <folder>` builds from a local copy, and `--build --ref <branch>` from GitHub. Give a test install its own `--dir`, `--port` and `--http-port` so it does not touch the real one.

The Docker setup does not include the optional Supabase cloud features or the MCP server.

### Linux server without Docker

```bash
./start-caplayground.sh
```

The same one-step start as the Windows launcher: it installs dependencies when `package-lock.json` changed, rebuilds when the code changed, and serves over HTTPS on `0.0.0.0:3443` (change `HTTPS_PORT` in `caplayground.env`). Stop it with Ctrl+C or `SIGTERM`.

To keep it running after you log out, use the systemd unit in `scripts/linux/caplayground.service` (copy it to `/etc/systemd/system/`, set the user and paths, then `sudo systemctl enable --now caplayground`). Read the first-start admin password with `journalctl -u caplayground`. HTTPS is built in (below); to put it on a real domain name, use a reverse proxy, see [`apps/web/AUTH.md`](apps/web/AUTH.md).

### Any platform

```bash
cd apps/web
npm ci
npm run build && npm run start      # development: npm run dev
```

Open https://localhost:3443. `npm run start` and `npm run dev` run `server.mjs`, which is needed for the localhost sign-in and for real client IPs in the Auth Log. `start:next` and `dev:next` run plain Next.js without it.

### HTTPS

The server is only served over HTTPS, port `3443`, with a self-signed certificate that it makes in `certs/` on first start, and again if the files are missing or damaged, the computer gets a new address or the certificate is within 30 days of running out. Port `3000` only redirects there (and hands out the certificate). If the certificate cannot be made or the port is taken, the server does not start. With Docker the certificate is in `data/certs` and is made for the names in `CAP_TLS_NAMES`.

```
> HTTPS: https://127.0.0.1:3443
> HTTPS: https://192.168.1.20:3443
> To trust it on a phone or another computer, open http://192.168.1.20:3000/ca.crt there and install it
```

A browser warns about the certificate until the device trusts it. On the server PC itself (Windows, for Chrome and Edge), run this in the CAPlayground folder, confirm the prompt and restart the browser:

```
certutil -user -addstore Root certs\ca.crt
```

Passkeys do not work on a page whose certificate is not trusted.

On an iPhone or iPad:

1. Open the `/ca.crt` link in Safari and tap **Allow**.
2. In **Settings**, tap **Profile Downloaded**, then **Install**.
3. In **Settings → General → About → Certificate Trust Settings**, switch on **CAPlayground on …**.
4. Open the `https://` link and sign in again.

Notes:

- The certificate lasts about two years. When a new one is made, install `ca.crt` again. Give the computer a fixed address on your router so that this stays rare.
- The key that signs the certificate is thrown away once it is made, so trusting `ca.crt` vouches for this one server certificate only. `certs/server.key` is the server's private key; `certs/` is not committed to git.
- Projects kept in browser storage belong to the address they were made on. With server storage (the default) they are the same over both.
- OPFS also needs iOS 26 or newer; older versions keep the warning over HTTPS too.
- Passkeys need a domain name, so they do not work on an IP address.
- If the page does not load from another device, allow ports `3443` and `3000` (for the certificate) through the computer's firewall.
- Behind a reverse proxy that handles TLS itself, set `TRUST_PROXY`: requests it forwards with `X-Forwarded-Proto: https` are served on port `3000`.

### First start

- If no admin exists yet, the server creates one named `admin` with a random password and prints it **once** in the terminal window. Keep that window visible on the first run. (The Docker installer does not: it gives you a setup token for the Get Started screen instead.)
- Started with `Start-CAPlayground.bat` and opened on that PC (`https://localhost:3443`), you are signed in as the local admin without a password. Every other device has to log in, as does the same PC by its network address, and every Linux or macOS install. `AUTH_BYPASS_LOCALHOST=true` or `false` in `caplayground.local.env` overrides this. Keep it off where a reverse proxy runs on the same computer; setting `TRUST_PROXY` or `AUTH_ORIGIN` for the proxy switches the Windows default off.
- Admins create further accounts on the **Users** page; there is no public sign-up. To choose the first admin's login yourself, set `INITIAL_ADMIN_USER` and `INITIAL_ADMIN_PASSWORD` in `caplayground.local.env`, or set `AUTH_STARTUP_ADMIN=false` to create the owner on the Get Started screen instead.
- Lost the admin password? On the server machine run `npm run reset-admin` in `apps/web` (or `node scripts/reset-admin.mjs [username]`). It prints a new password and signs that account out everywhere.

### Settings

All settings live in `caplayground.env` in the repository root: safe defaults, committed to git, one `KEY=VALUE` per line, `#` for comments, Windows paths written as they are. Put secrets and per-PC overrides in `caplayground.local.env` (same format, git-ignored, wins over the first file). A real environment variable wins over both. Restart the server after editing.

| Setting | Default | Meaning |
|---|---|---|
| `HTTPS_PORT` | `3443` | Port the app is served on, over HTTPS |
| `PORT` | `3000` | Plain http port: redirects to HTTPS (a TLS-ending reverse proxy connects here) |
| `CAPLAYGROUND_DIR` | `projects-data` | Data folder (see below); `browser` keeps projects in each browser |
| `IMPORTS_DIR` | `projects-data/imports` | Folder behind the gallery's Local tab |
| `AUTH_STORAGE` | `auto` | `auto`, `local` (SQLite file) or `supabase` |
| `AUTH_STARTUP_ADMIN` | `true` | Create `admin` with a random password on first start |
| `AUTH_BYPASS_LOCALHOST` | off (on with the Windows launcher) | Signed in automatically on the server PC |
| `DOWNLOAD_TAG_MATCH` | `any` | One allowed tag is enough (`any`) or every tag must be allowed (`all`) |
| `TRUST_PROXY`, `AUTH_ORIGIN`, `AUTH_RP_ID` | unset | Reverse proxy and passkey domain settings |

The complete list, with explanations, the reverse-proxy example and a test checklist, is in [`apps/web/AUTH.md`](apps/web/AUTH.md) and `apps/web/.env.example`.

### Where your data is

```
projects-data/            (git-ignored; set CAPLAYGROUND_DIR to move it)
  auth.sqlite             accounts, passkeys, groups, auth log
  projects/<id>/          your projects, shared by all accounts
  imports/                .tendies / .ca files for the gallery's Local tab; drop files in
  user imports/           .tendies / .ca / .zip files imported in the editor
```

**Local wallpapers:** put `.tendies` or zipped `.ca` files in `imports/` and open the Local tab on `/wallpapers`. A picture with the same name (`sunset.png` next to `sunset.tendies`) becomes its thumbnail. Admins can download them; other accounts need a group with the tag `source:local`.

To back up, copy the folder while the server is stopped. Projects from older layouts (`projects.txt`, `projects-data/local`, per-account folders) are moved into `projects/` automatically on first use.

### AI assistants (MCP)

`apps/mcp` is a [Model Context Protocol](https://modelcontextprotocol.io) server that lets an assistant such as Claude create, edit, import and export these projects. After `npm install` in `apps/web` and `apps/mcp`:

```
claude mcp add caplayground -- node /path/to/CAPlayground/apps/mcp/start.mjs
```

Other clients, the list of tools and the limits are in [`apps/mcp/README.md`](apps/mcp/README.md).

### Optional: Supabase

Instead of the local database you can store accounts in a Supabase project: set `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` and `SUPABASE_SERVICE_ROLE_KEY` in `caplayground.local.env` and apply the SQL files in `apps/web/supabase/migrations/`. Supabase also enables the original cloud features (cloud sign-in page, Google Drive sync, wallpaper submissions); without it those are hidden.

### Troubleshooting

- **"Local accounts need Node.js 22.13 or newer"**: update Node.js.
- **No admin password in the terminal**: it is only printed when the first admin is created. Use `npm run reset-admin`.
- **Projects missing**: check the `Data folder:` line the launcher prints. Projects kept in browser storage belong to the exact address you used (`localhost`, `127.0.0.1` and the network address each have their own).
- **Login works but you are sent back to the start page**: behind a proxy, set `TRUST_PROXY` and `AUTH_ORIGIN`; the server terminal explains any rejected request.

## Contributing

Read [CONTRIBUTING.md](.github/CONTRIBUTING.md)

## License

[Creative Commons License](LICENSE)

**Note:** The Creative Commons License applies to the source code. The original CAPlayground project's hosted service has its own Terms of Service, which cover that service and not a copy you host yourself.
