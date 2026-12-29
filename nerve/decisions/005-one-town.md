# 005 One town

29 December 2026. Accepted for 0.6.0. Self-reviewed.

- **The state is whole numbers only, in fixed steps of fifteen minutes.** Fractions can round differently on different devices, and then a replay would not match.
- **Every chance is named by the seed, the day, the person and what it decides.** Adding or skipping one draw never shifts the others. Both branches of a fork therefore face the same luck, and the difference comes from the change.
- **A town is its seed and its log.** The stored state is checked against a full replay by fingerprint. `MODEL` rises whenever a rule changes, and a town made with other rules can be looked at but not continued.
- **A branch copies what it needs.** It outlives the town it came from.
- **The screen shows steps before they are stored, but the host lives them again itself.** The browser cannot send in a result.
- **A town left running lives at most one of its days** while nobody looks, and says how much it skipped.
- **No dialogue.** The specification allows dialogue written by a model and saved as events. There is no model here, so nobody speaks.
- **The scene is flat.** The 3D scene in the specification is optional and is not built.
- Towns touch no project. There is no way to move anything from a town into real work.
