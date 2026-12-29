import Link from "next/link"
import type { Metadata } from "next"
import type { ReactNode } from "react"
import { PageShell } from "@/components/auth/page-shell"

export const metadata: Metadata = {
  title: "CAPlayground - Documentation",
}

// Offline documentation: everything here is served by this server, with no links out to the original project's site.

const SECTIONS = [
  ["start", "Getting started"],
  ["accounts", "Accounts & sign-in"],
  ["projects", "Projects"],
  ["editor", "The editor"],
  ["export", "Exporting"],
  ["gallery", "Wallpaper gallery & downloads"],
  ["admin", "Administration"],
  ["data", "Where your data lives"],
  ["settings", "Settings file"],
  ["proxy", "Behind a reverse proxy"],
  ["troubleshooting", "Troubleshooting"],
] as const

function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section id={id} className="scroll-mt-24 space-y-3">
      <h2 className="font-heading text-2xl md:text-3xl font-bold">{title}</h2>
      <div className="space-y-3 text-muted-foreground leading-relaxed [&_strong]:text-foreground [&_code]:rounded [&_code]:bg-muted [&_code]:px-1.5 [&_code]:py-0.5 [&_code]:text-sm [&_code]:text-foreground [&_a]:text-accent [&_a]:underline-offset-2 hover:[&_a]:underline [&_ul]:list-disc [&_ul]:pl-6 [&_ul]:space-y-1 [&_ol]:list-decimal [&_ol]:pl-6 [&_ol]:space-y-1">
        {children}
      </div>
    </section>
  )
}

export default function DocsPage() {
  return (
    <PageShell title="Documentation" description="Everything you need to run and use this CAPlayground server. This page works offline.">
      <div className="grid gap-10 lg:grid-cols-[220px_1fr]">
        <nav aria-label="Documentation sections" className="lg:sticky lg:top-24 h-fit">
          <ul className="space-y-1 text-sm">
            {SECTIONS.map(([id, label]) => (
              <li key={id}>
                <a href={`#${id}`} className="block rounded-md px-3 py-1.5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground">
                  {label}
                </a>
              </li>
            ))}
          </ul>
        </nav>

        <div className="max-w-3xl space-y-12">
          <Section id="start" title="Getting started">
            <p>
              CAPlayground is a Core Animation editor for making animated iOS and iPadOS wallpapers in the browser. This copy runs on your own
              server, so your projects, imports and accounts stay on it.
            </p>
            <ol>
              <li>Sign in (see <a href="#accounts">Accounts</a>). On a Windows server PC you are signed in automatically as the local admin.</li>
              <li>Open <Link href="/projects">Projects</Link> and create a project, or import a <code>.tendies</code>, <code>.ca</code> or <code>.zip</code> file.</li>
              <li>Design it in the editor, then export it as a <code>.tendies</code> file or a <code>.ca</code> bundle (<a href="#export">Exporting</a>).</li>
              <li>Browse ready-made wallpapers in the <Link href="/wallpapers">gallery</Link>.</li>
            </ol>
          </Section>

          <Section id="accounts" title="Accounts & sign-in">
            <ul>
              <li><strong>First start.</strong> If no admin exists, the server creates one named <code>admin</code> with a random password and prints it once in its terminal window. Sign in with it and change it under <Link href="/security">Account &amp; Security</Link>. A server set up with the Linux installer shows <em>Get Started</em> instead and asks for the setup token the installer printed.</li>
              <li><strong>Creating accounts.</strong> There is no public sign-up. An admin creates accounts on the <Link href="/admin/users">Users</Link> page.</li>
              <li><strong>Passkeys.</strong> Under <Link href="/security">Account &amp; Security</Link> you can add several passkeys with your own names (for example &ldquo;MacBook Touch ID&rdquo;) and remove them again. Then use <em>Sign in with Passkey</em> on the log-in screen.</li>
              <li><strong>On the server PC.</strong> When the server was started with <code>Start-CAPlayground.bat</code>, opening it on that PC (<code>localhost</code>) makes you the local admin without signing in. Elsewhere you sign in as usual. If a reverse proxy runs on the same computer, set <code>TRUST_PROXY</code> or <code>AUTH_ORIGIN</code>, which switches this off.</li>
              <li><strong>Signed-in devices.</strong> <Link href="/security">Account &amp; Security</Link> lists every device you are signed in on and can sign any of them out. Sessions stay alive while you use them and end after 30 days at most.</li>
              <li><strong>Lost admin password.</strong> On the server machine run <code>npm run reset-admin</code> in <code>apps/web</code> (it prints a new password; with the Linux installer, run <code>reset-admin</code> in the container&rsquo;s terminal, or <code>sudo docker compose exec caplayground reset-admin</code> in <code>/opt/caplayground</code>), or, where the server PC is signed in automatically, open the app there and reset it on the <Link href="/admin/users">Users</Link> page.</li>
            </ul>
          </Section>

          <Section id="projects" title="Projects">
            <p>The <Link href="/projects">Projects</Link> page lists your projects and starts new ones.</p>
            <ul>
              <li><strong>Import.</strong> <code>.tendies</code>, <code>.ca</code> and <code>.zip</code> files can be imported. A copy of each imported file is also kept on the server in the <code>user imports</code> folder.</li>
              <li><strong>Storage.</strong> With server storage on (the default for the Windows launcher), projects are saved in the <code>projects</code> folder of the data folder and are the same from every browser and device. With it off they stay in the browser that created them.</li>
              <li><strong>Existing browser projects.</strong> The first time a browser opens the list with server storage on, its own projects are copied to the server. The browser copy is kept.</li>
            </ul>
          </Section>

          <Section id="editor" title="The editor">
            <p>The editor has a layers panel, a canvas with a device preview, an inspector, a states panel and a timeline.</p>
            <ul>
              <li><strong>Layers:</strong> basic shapes, text, images, video, gradients, particle emitters, replicators and liquid-glass layers can be combined and nested.</li>
              <li><strong>Inspector tabs:</strong> Geometry, Compositing (blending), Content, Text, Gradient, Image, Video, Animations, Gyro, Emitter, Replicator and Filters. Only the tabs that apply to the selected layer are shown.</li>
              <li><strong>States and animations:</strong> define states, set what each state changes, and animate between them on the timeline.</li>
              <li><strong>Gyro:</strong> parallax layers react to device motion on wallpapers that support it.</li>
            </ul>
          </Section>

          <Section id="export" title="Exporting">
            <p>Use <em>Export</em> in the editor and choose a format:</p>
            <ul>
              <li><strong>Tendies</strong>: a <code>.tendies</code> wallpaper file compatible with Nugget and Pocket Poster.</li>
              <li><strong>.ca bundle</strong>: a <code>.zip</code> containing your <code>Background.ca</code> and <code>Floating.ca</code> files.</li>
            </ul>
            <p>The <Link href="/tendies-check">Tendies check</Link> page inspects a <code>.tendies</code>, <code>.ca</code> or <code>.zip</code> file for problems before you install it.</p>
          </Section>

          <Section id="gallery" title="Wallpaper gallery & downloads">
            <p>The <Link href="/wallpapers">gallery</Link> lists community wallpapers. You can download a wallpaper or open it in the editor.</p>
            <ul>
              <li><strong>Admins</strong> can download everything.</li>
              <li><strong>Other users</strong> can download a wallpaper when one of its tags (or every tag, if the server is set to <code>DOWNLOAD_TAG_MATCH=all</code>) is allowed by a group they belong to. No group, or a group without tags, means no downloads. Buttons are disabled for wallpapers you may not download, and the server enforces it too.</li>
              <li>Every wallpaper carries <code>source:&lt;origin&gt;</code> and <code>creator:&lt;name&gt;</code> tags automatically. Admins add their own tags on the <Link href="/admin/groups">Groups</Link> page.</li>
            </ul>
          </Section>

          <Section id="admin" title="Administration">
            <ul>
              <li><Link href="/admin/users">Users</Link>: create accounts, set role (admin or user), assign groups, reset passwords, revoke passkeys, disable or delete accounts. Disabling or deleting signs the person out immediately.</li>
              <li><Link href="/admin/groups">Groups</Link>: create groups, choose the library tags they may download, and manage members.</li>
              <li><Link href="/admin/auth-log">Auth Log</Link>: sign-ins, failures, passkey changes, account changes and denied downloads, with the full client IP. Filter by event, user, IP and date range.</li>
            </ul>
            <p>The last enabled admin cannot be demoted, disabled or deleted, so you cannot lock yourself out.</p>
          </Section>

          <Section id="data" title="Where your data lives">
            <p>Everything is in one data folder (default: <code>projects-data</code> next to the launcher):</p>
            <ul>
              <li><code>projects\&lt;id&gt;</code>: one folder per project, shared by all accounts.</li>
              <li><code>imports</code>: a read-only library of <code>.tendies</code> and <code>.ca</code> (zipped) files, shown on the gallery&apos;s Local tab. Drop files in, with an optional picture of the same name; they are not modified. Members need the <code>source:local</code> tag through a group to download them.</li>
              <li><code>user imports</code>: copies of files imported through the editor.</li>
              <li><code>auth.sqlite</code>: accounts, passkeys, groups and the Auth Log (when using local accounts).</li>
            </ul>
            <p>To back up, copy the folder while the server is stopped.</p>
          </Section>

          <Section id="settings" title="Settings file">
            <p>
              Settings live in <code>caplayground.env</code> in the repository root: one <code>KEY=VALUE</code> per line, <code>#</code> for comments, Windows
              paths written as they are. It holds safe defaults and is committed. Secrets such as Supabase keys or a chosen admin password go in{" "}
              <code>caplayground.local.env</code>, which is not committed and overrides the first file. Real environment variables override both.
              Restart the server after editing.
            </p>
            <ul>
              <li><code>CAPLAYGROUND_DIR</code>: the data folder. <code>HTTPS_PORT</code>: the port the app is served on, over HTTPS (default 3443). <code>PORT</code>: the plain http port that redirects there (default 3000).</li>
              <li><code>AUTH_STARTUP_ADMIN</code>, <code>INITIAL_ADMIN_USER</code>, <code>INITIAL_ADMIN_PASSWORD</code>: how the first admin is created.</li>
              <li><code>AUTH_BYPASS_LOCALHOST</code>: whether the server PC is signed in automatically. Unset, it is on only with the Windows launcher.</li>
              <li><code>AUTH_STORAGE</code>: <code>auto</code>, <code>local</code> or <code>supabase</code>.</li>
            </ul>
          </Section>

          <Section id="proxy" title="Behind a reverse proxy">
            <p>Set <code>TRUST_PROXY</code> to the proxy&rsquo;s address, <code>AUTH_ORIGIN</code> to the public URL and <code>AUTH_RP_ID</code> to its host name so passkeys and secure cookies work. Forward <code>Host</code>, <code>X-Forwarded-For</code> and <code>X-Forwarded-Proto</code>, and turn proxy buffering off so file downloads and seeking stay fast, and allow large uploads (in nginx, <code>client_max_body_size</code>). Requests that carry the proxy&rsquo;s forwarding headers always need a sign-in. A complete example is in <code>apps/web/AUTH.md</code> in the repository.</p>
          </Section>

          <Section id="troubleshooting" title="Troubleshooting">
            <ul>
              <li><strong>No admin password in the terminal.</strong> It is printed only when the first admin is created. If an admin already exists, reset it from the server PC on the Users page.</li>
              <li><strong>Projects missing.</strong> Check the <em>Data folder</em> line in the server&rsquo;s terminal. Projects in browser storage belong to the exact address you used (<code>localhost</code>, <code>127.0.0.1</code> and the LAN address each have their own).</li>
              <li><strong>&ldquo;Local accounts need Node.js 22.13 or newer&rdquo;.</strong> Update Node.js.</li>
              <li><strong>Port already in use.</strong> Change <code>PORT</code> in <code>caplayground.env</code>.</li>
            </ul>
          </Section>
        </div>
      </div>
    </PageShell>
  )
}
