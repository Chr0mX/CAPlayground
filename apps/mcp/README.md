# CAPlayground MCP server

Lets an AI assistant work on CAPlayground projects: create wallpapers, add and change layers, animations, lock screen states and tilt effects, import `.tendies` / `.ca` / `.zip` files and export to an iPhone-ready `.tendies`. It uses the web app's own serializer and parser, so a project moves freely between the assistant and the web editor.

It speaks MCP over stdio and works directly on the data folder, so it runs on the computer that has that folder. The web server does not need to be running.

## Set up

Node.js 22.13 or newer. From the repository root:

```bash
npm --prefix apps/web install
```

```bash
npm --prefix apps/mcp install
```

### Claude Code

```bash
claude mcp add caplayground -- node /path/to/CAPlayground/apps/mcp/start.mjs
```

### Claude Desktop, and other clients configured with JSON

Use the full path. On Windows, double the backslashes:

```json
{
  "mcpServers": {
    "caplayground": {
      "command": "node",
      "args": ["D:\\GitHub\\CAPlayground\\apps\\mcp\\start.mjs"]
    }
  }
}
```

## Settings

The server reads the same settings as the web app (`caplayground.local.env`, then `caplayground.env`; real environment variables win) and so finds the same `projects-data` folder. A relative `CAPLAYGROUND_DIR` is taken relative to `apps/web`. It cannot work with `CAPLAYGROUND_DIR=browser`, where projects exist only inside each browser.

## Tools

| Tool | What it does |
|---|---|
| `list_projects`, `get_project` | Projects; a project's layer tree, states, animations, tilt effects, assets |
| `list_devices`, `create_project` | Device sizes; a new normal or gyro project |
| `update_project`, `delete_project` | Rename, background colour; move to the trash folder |
| `add_layer`, `update_layer`, `move_layer`, `delete_layer` | Basic, text, image, gradient, emitter, replicator, transform and liquid glass layers |
| `set_animation` | Looping keyframe animation of one property |
| `set_state_value` | A property's value in Locked, Unlock or Sleep |
| `set_parallax` | How a gyro wallpaper's transform layer follows tilt |
| `view_asset` | Shows a picture stored in a project |
| `list_import_files`, `import_wallpaper` | Make a project from a `.tendies`, `.ca` or `.zip` |
| `export_project` | Write a `.tendies` or a `.ca` zip |

## Good to know

- **Reload the editor after the assistant edits.** A tab that already has the project open holds the old version and writes it back on its next save.
- **No preview.** The assistant cannot see the rendered wallpaper; check it in the editor or on the phone.
- **Access.** There is no sign-in: whoever can start the server can read and change every project, because it can read and write the folder. It accepts no network connections.
- **Files it reads.** Images are accepted only if their content is PNG or JPEG. `import_wallpaper` opens any `.tendies`, `.ca` or `.zip` path you give it.
- **Undo.** Every `main.caml` is copied to `projects-data/mcp-backups/<id>/` before it is replaced (the last 30 per project). Deleted projects go to `projects-data/.trash/` (older versions used `trash/`, which the web server now leaves alone). To restore, stop using the project and copy the file or folder back.
- **Exports** are written to `projects-data/exports/`.
- **Not possible here:** creating video layers (the editor extracts the frames in the browser), GIF or SVG images, and licence files in exports.
- **Kept by the file format:** background and border only on basic and image layers. To give text a background, put it inside a basic layer.
- A change keeps what the web editor would keep. Properties of an imported wallpaper that the editor does not understand are lost on the first edit, here as there; the original import file and the backups stay.

## Development

```bash
npm --prefix apps/mcp run typecheck
```

```bash
npm --prefix apps/mcp test
```

The tests start the server over stdio on a temporary data folder. They need the dependencies of both `apps/web` and `apps/mcp`.

The shared pieces are in `apps/web`: `lib/ca/project-format.ts` (how a project is saved and read, also used by the editor), `lib/ca/serialize`, `lib/ca/caml.ts` and `lib/server/project-store.ts`. `src/transfer.ts` follows the editor's export dialog and the Projects page's import; change them together.
