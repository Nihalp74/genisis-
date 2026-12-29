# Genesis

Turn a conversation into finished work, and keep every task tied to the words it came from.

Version 0.7.0 covers twelve of the 144 applications in the Genesis master specification: Home, HERO, Tasks, Projects, Atlas, Pulse, Forge, Marketplace, Cosmos, Backup, Identity and Organization Manager. The rest do not exist yet. `npm run nerve` lists what is done and what comes next.

## Use it on Windows

Unzip `Genesis-0.7.0-windows-x64.zip` and double-click **Install Genesis**, or **Start Genesis** to run it without installing. Nothing else is needed.

## Work on it

Needs Node.js 22.18 or newer.

```
npm ci
npm run build
npm start            # http://localhost:4144
npm run check        # types, module boundaries, versions, NERVE records
npm test             # contracts, authority, storage, transfer
npm run e2e          # the whole loop in a real browser, on both editions
npm run nerve        # what is done, what is next, what is unverified
```

`npm run e2e` needs Chromium. Set `CHROME` to its path, or run `npx playwright-core install chromium`.

## Where things are

| Folder | Holds |
|---|---|
| `packages/contracts` | Object, event and export formats, and the checks on untrusted input |
| `packages/kernel` | Commands, history, replay and who may do what |
| `packages/identity` | Roles, and what each may do |
| `packages/hero` | Reading conversations, offline planning rules and checks, plans and reviews pasted in by hand |
| `packages/forge` | Checklist apps described as data: checking, revisions, permissions |
| `packages/cosmos` | The town: a fixed-step, seeded simulation, branches and replay |
| `packages/atlas` | Tracing a task to its source |
| `packages/transfer` | Export, inspection and restore |
| `packages/storage` | SQLite, IndexedDB and in-memory storage behind one interface |
| `packages/host` | The operations the interface can call |
| `apps/server`, `apps/shell` | The local server and the interface |
| `nerve` | Task records, decisions and the recovery checkpoint |

## What to know

- Your work stays on the device. Genesis makes no network requests of its own, and the server answers only this computer.
- The offline planner and the offline checks are fixed text rules, not an AI model.
- The server edition has accounts. The browser edition has one person and no password, because a browser page cannot protect its own storage.
- Files on disk are not encrypted. Copies are encrypted only when you give them a password, and a lost password cannot be recovered.
