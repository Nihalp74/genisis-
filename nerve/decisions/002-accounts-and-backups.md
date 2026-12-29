# 002 Accounts, workspaces and backups

29 December 2026. Accepted for 0.2.0. Self-reviewed.

- **One table decides rights.** `NEEDS` in `packages/host` names the right for every operation, and the type checker rejects an operation that is missing. The grant is read on every call, so a removal takes effect at once.
- **An outsider cannot tell a private workspace from one that does not exist.**
- **Taking a copy is its own right.** The specification treats sharing as a specific grant.
- **No administrator over content.** The first account owns only what existed before accounts, not what others create later.
- **Passwords use scrypt** (N 2^17, r 8, p 1) from Node.js. Sessions are random tokens in an HttpOnly, SameSite=Strict cookie and last 30 days from their last use.
- **Password reset needs the computer itself.** There is no mail service at zero spend, and whoever can run the reset can already read the files.
- **Backups are whole database copies**, checked for damage and replayed against their history when made and again when restored. They restore into a new workspace and never overwrite one. Seven are kept.
- **Deletion reaches backups.** The cost is that a project deleted on purpose cannot come back from a backup. The person has to type its name first.
- **When a workspace database gets its first migration**, the copy made before the update must join the deletion scope as well. The registry copy made for 0.2.0 holds only workspace names.
- **The server still answers only this computer.** Use across a network needs HTTPS and the hosting review the specification asks for.
