# 004 Apps are data

29 December 2026. Accepted for 0.5.0. Self-reviewed.

- **An app holds no code.** It is a description that Genesis checks and draws. An app from a file is as harmless as text until someone installs it.
- **Two permissions exist**, reading open task names and adding tasks. The host checks them on each use against what the person agreed to, not against what the app says about itself.
- **Agreement is tied to a fingerprint.** Installing sends the fingerprint and permissions the person was shown. If the catalog entry changed in between, the install is refused.
- **An update asks again** and marks new permissions. A permission the new release gives up is taken away.
- **Going back adds a revision.** The later ones stay, up to the 50 newest.
- **The catalog is local to one workspace.** It is not public distribution, and the screen says so.
- **Apps are kept beside projects, not inside them.** A project copy never carries an app, so restoring a copy cannot install one. Backups include them.
- **Tasks name the app that added them.** This is a new field, so project copies from 0.5.0 do not open in older versions.
