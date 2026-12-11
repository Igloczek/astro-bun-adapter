# Support: sessions lost or not writable after upgrading to 1.4.0

Since 1.4.0 (#70), default filesystem sessions live in `node_modules/.astro/sessions` relative to the directory the server starts from, as in `@astrojs/node`, instead of the absolute path where the project was built.

- Started from the project or deployment directory: nothing changes.
- Started from elsewhere (a monorepo root, a systemd unit without `WorkingDirectory=`): existing sessions start fresh once, or the store cannot be written. Fix by starting from the app directory or setting `session.driver` to pin a location.
- `session: false` turns sessions off entirely (fixed in 1.0.0; before that the adapter re-enabled filesystem sessions, #33).
