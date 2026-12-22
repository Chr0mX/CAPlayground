<table width="100%">
  <tr>
    <td align="right" width="120">
      <img src="apps/web/public/icon-dark.png" alt="CAPlayground Logo" width="100" />
    </td>
    <td align="left">
      <h1>CAPlayground</span></h1>
      <h3 style="margin-top: -10px;">Create beautiful animated wallpapers for iOS and iPadOS on any desktop computer.</h3>
    </td>
  </tr>
</table>

## Overview

CAPlayground is a web-based Core Animation editor for making stunning wallpapers for your iOS Devices. Check out the [roadmap](https://caplayground.vercel.app/roadmap) to see progress.

## Getting Started

### Prerequisites

- Node.js 22.5 or newer (accounts are stored in a local SQLite file via `node:sqlite`)
- npm (comes with Node). Bun also works for development, but `package-lock.json` is the lockfile the Windows launcher installs from.

### Windows: one click

Double-click `Start-CAPlayground.bat`. It installs dependencies, builds when the code changed, starts the server on port 3000 and opens the browser. The first time, the terminal prints the password of the `admin` account once. Opened on that PC you are signed in automatically; every other device logs in.

### Any platform

```bash
cd apps/web
npm ci
npm run build && npm run start      # development: npm run dev
```

Open http://localhost:3000. `npm run start` and `npm run dev` run `server.mjs` (needed for the localhost sign-in and for real client IPs in the Auth Log); `start:next` / `dev:next` run plain Next.js without it.

### Settings

Everything is configured in `caplayground.env` in the repository root (safe defaults, committed). Put secrets and per-PC overrides in `caplayground.local.env` (same format, git-ignored, wins over the first file). A real environment variable wins over both. Restart the server after editing. The full list is in [`apps/web/AUTH.md`](apps/web/AUTH.md) and `apps/web/.env.example`.

Accounts and server-side projects live in one data folder (default `projects-data/`):

```
projects-data/
  auth.sqlite        accounts, passkeys, groups, auth log
  projects/<id>/     your projects
  imports/           .tendies library
  user imports/      files imported in the editor
```

Optional: use a Supabase project for accounts instead (`NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, then apply `apps/web/supabase/migrations/*.sql`). Supabase also enables the original cloud features (cloud sign-in page, Google Drive sync, wallpaper submissions); without it those are hidden.

Lost the admin password? On the server machine run `npm run reset-admin` in `apps/web` (or `node scripts/reset-admin.mjs`).

## Contributing

Read [CONTRIBUTING.md](.github/CONTRIBUTING.md)

## License

[Creative Commons License](LICENSE)

**Note:** The Creative Commons License applies to the source code. Use of the hosted service at caplayground.vercel.app is subject to our [Terms of Service](https://caplayground.vercel.app/tos), which includes attribution requirements for shared content.

## Star History

[![Star History Chart](https://api.star-history.com/svg?repos=caplayground/caplayground&type=Date)](https://www.star-history.com/#caplayground/caplayground&Date)
