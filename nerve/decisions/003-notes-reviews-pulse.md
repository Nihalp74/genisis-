# 003 Notes, reviews and Pulse

29 December 2026. Accepted for 0.3.0. Self-reviewed.

- **A trace points at a version of the source.** Notes can be edited, so a task keeps the note version and line it came from. Atlas shows the old words and says the note has changed.
- **A review never changes a plan.** Points are recorded first. Approving them is a separate step that needs the write right and names the review and plan versions it was based on. If two approved points clash, none is applied.
- **Reviewers have their own right, `review`.** It allows recording an opinion and nothing else.
- **The offline checks are four fixed rules** and are always labelled as not an AI model.
- **Pulse runs inside the same commit as the change that caused it**, so a task cannot be completed without its follow-up or the other way round. A task that Pulse adds starts as not done, so rules cannot set each other off.
- **Whether a rule is on belongs to the workspace, not the project.** A restored or shared copy cannot start acting on its own.
- **Removing a task keeps its history**, so replay and copies still agree.
- **The object table no longer lists allowed kinds.** The contracts package checks them, and a new kind no longer needs a table rebuild.
