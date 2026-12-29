# 001 Foundations

29 December 2026. Accepted for 0.1.0. Self-reviewed.

- **One kernel, two editions.** The same TypeScript modules run in a local Node server with SQLite and in a browser page with IndexedDB. A phone cannot run the server, and the specification moves projects between devices by export and import, so each device owns its data.
- **History is the source of truth.** Every change is an event that holds the new objects and links and the hash of the event before it. The stored board is a projection. Restore replays the history and compares the result with the board in the file and again with what was written to storage.
- **The hash chain shows accidental or careless changes, not forgery.** Someone who rewrites the whole file can recompute it. Signing needs identities, which belong to phase 02.
- **Copies fast-forward or stop.** A copy that continues the local history updates it. If both sides changed, the restore is refused and another profile can hold the second copy. Merging comes later, with conflict resolution.
- **Exports are named `.gproj.json`.** Phones and file pickers treat plain `.gproj` as unknown.
- **The offline planner is text rules.** It carries the label "offline rules" in data and on screen. It cannot count as model integration.
- **No accounts yet.** Profiles separate data for one person and are not a security boundary against someone else using the same computer.
- **Runtime dependencies: Preact only.** SQLite comes with Node.js.
