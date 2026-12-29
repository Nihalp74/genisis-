# Genesis

Turn a conversation into finished work, and keep every task tied to the words it came from.

This is 0.1.0, the first demonstration from the Genesis master specification. It covers six of the 144 planned applications in a small form: Home, HERO, Tasks, Projects, Atlas and Backup. The rest do not exist yet.

## Use it on Windows

Unzip `Genesis-0.1.0-windows-x64.zip` and double-click **Start Genesis**. Nothing else needs installing.

## Work on it

Needs Node.js 22.18 or newer.

```
npm ci
npm run build
npm start            # http://localhost:4144
npm run check        # types, module boundaries, versions, NERVE records
npm test             # contracts, authority, storage, transfer
npm run e2e          # the whole demonstration in a real browser, on both editions
npm run nerve        # what is done, what is next, what is unverified
```

`npm run e2e` needs Chromium. Set `CHROME` to its path, or run `npx playwright-core install chromium`.

## Where things are

| Folder | Holds |
|---|---|
| `packages/contracts` | Object, event and export formats, and the checks on untrusted input |
| `packages/kernel` | Commands, history, replay and who may do what |
| `packages/hero` | Reading conversations, offline planning rules, plans pasted in by hand |
| `packages/atlas` | Tracing a task to its source |
| `packages/transfer` | Export, inspection and restore |
| `packages/storage` | SQLite, IndexedDB and in-memory storage behind one interface |
| `packages/host` | The operations the interface can call |
| `apps/server`, `apps/shell` | The local server and the interface |
| `nerve` | Task records, decisions and the recovery checkpoint |

## What to know

- Your work stays on the device. Genesis makes no network requests of its own.
- The offline planner is a set of text rules, not an AI model.
- Copies are not encrypted, and profiles have no password.
