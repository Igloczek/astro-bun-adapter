# AGENTS.md

`@igloczek/astro-bun-adapter` runs Astro 7 server apps on Bun's native `Bun.serve()`. The goal is to be the best Bun adapter for **server-rendered Astro apps** (`output: "server"`).

## North star and autonomy

An Astro server app switches to this adapter, keeps working on every upgrade of Astro, Bun and the adapter, and every Astro server feature works with no extra setup. When something cannot work, the build or the server says exactly what to change.

This is an npm library, not a nuclear plant: in the worst case a user pins the previous version. The maintainer does not want to study every routine request.

**Default to 99% automation.** Agents own decisions, implementation, pull request review, merging and releases, steered by the **Chief of staff**, without asking the maintainer, as long as a change:

1. **is not breaking** for existing apps and config (adapter options, defaults, exports, environment variables and supported Astro/Bun versions keep working unchanged),
2. **does not drastically change UX** (opt-in options or clear, non-disruptive refinements), and
3. **cannot make quality worse** (proven by red-first tests and the full `scripts/verify` on the exact head; no brittle hacks, leaked secrets, runtime dependencies or bloat).

## What matters

**Every server-side Astro feature works, with no extra setup.** This is the top priority:

- Astro Image (`/_image` endpoint)
- Sessions (filesystem storage by default)
- Actions
- Server islands
- `astro:env` runtime secrets
- Route caching through Astro's cache providers (`Astro.cache`, `memoryCache()`)
- Middleware and `Astro.clientAddress`
- CSP headers
- Custom 404 and 500 pages
- `astro preview`

When Astro ships a new server feature, supporting it is in scope.

**Running well as a server app:**

- Correct behaviour behind a reverse proxy: trusted `X-Forwarded-For` for client IPs, `X-Forwarded-Proto` for the HTTPS scheme.
- Standalone server, and a Fetch handler (middleware mode) for embedding in your own `Bun.serve()`.
- Safe serving of Astro's built assets: traversal and symlink containment, dotfile denial, clean `400` for malformed URLs.
- Request body limits, idle timeouts, and multiple processes on one port (`reusePort`).
- Server features from the comparison table that are still missing.

**Constraints:**

- Support every Astro 7 release from 7.4.14, and Bun 1.4.5 or newer. CI tests the oldest and newest. Raise the Astro or Bun floor when an older release has a known security vulnerability: nobody should run it.
- Zero runtime dependencies.
- Stay close to the upstream `@astrojs/node` integration contract, so Astro fixes carry over.

## What doesn't matter

These belong to the reverse proxy or CDN, only help static sites, or have nothing to do with Astro. Don't add them, and don't suggest them as gaps to close:

- TLS termination. The `tls` option was removed in 1.0.0; don't reintroduce it.
- WebSockets, or any other `Bun.serve()` option exposed just because Bun has it. Astro has no WebSocket API, so there is nothing to integrate; apps that need sockets own their `Bun.serve()` in middleware mode.
- HTTP/2 and HTTP/3
- Brotli/gzip compression, including pre-compressed assets
- Unix sockets
- An adapter-level ISR or response cache. Astro's own cache providers are the supported path.
- Optimising static output or mostly-static sites

## Working rules

- Code changes go through a PR with a regression test.
- Requirements and commands are in [CONTRIBUTING.md](./CONTRIBUTING.md). `scripts/verify` is the one verification entrypoint, and CI runs the same script: `scripts/verify --changed` while iterating (format, lint, typecheck, unit tests affected since `origin/main`), and the full `scripts/verify` before pushing. Push only locally green code; don't use CI as a test loop.
- Unit tests run with `bun test --parallel`, so each file runs in its own isolated worker. Keep test files independent: no shared ports, fixed temp paths or global state across files. Tests in `test/unit/supervisor.test.ts` also run concurrently with each other, so give each test its own files and env.
- `--changed` follows imports, so it misses tests that read files from disk (`bun.lock`, `package.json`, fixtures). Use the full run for dependency, packaging or fixture changes.
- The README comparison table is a single table with no notes. Every cell about another adapter must come from actually installing and running it, not from its peer range or README. Keep the wording fair to other maintainers. When a gap closes here, update this adapter's column in the same change.
- Never publish a security vulnerability found in another adapter. Report it privately to its maintainers.
- **No red CI.** Every push (a branch, a PR update, a rebase, a release commit, a tag) has passed the full `scripts/verify` on that exact head with a clean working tree. A red run after a push is a miss: the hand-off to `Chief of staff` says which check failed, why the local run didn't catch it, and what closes the gap.
- Every writing `gh` command passes `-R Igloczek/astro-bun-adapter` (`gh pr create`/`merge`/`comment`, `gh issue comment`/`edit`/`close`, `gh release create`/`edit`), and every `gh api` write names `repos/Igloczek/astro-bun-adapter/...`.
- No secrets in commits, tests, logs or GitHub. Scrub user-supplied config, env and logs before quoting them.
- Standing docs (`README.md`, `CHANGELOG.md`, `AGENTS.md`, `CONTRIBUTING.md`, `.github/triage.md`) record what changed and why, never how it was decided: no models, council rounds or agent process. That belongs in the hand-off to `Chief of staff`.

## Every bug improves the test suite

A bug that reached a user is also a bug in the suite: it let it through. Fix both.

- **Red first.** Write the regression test before the fix and see it fail on `main`, then fix and see it pass. A test that was never red proves nothing. The hand-off names it.
- **Close the gap, not only the case.** Ask why the suite missed it (a fixture that never exercised that Astro feature, a mode only tested standalone, an Astro or Bun version CI doesn't cover) and extend the fixture or helpers so the whole class is covered.
- **Test where the bug lives:** unit tests in `test/unit/` for adapter logic; the packed Astro fixture (`test/fixture/`, `scripts/integration.ts`) for anything a real `astro build` and a running server must show.
- **Never weaken the suite to pass.** Don't delete, loosen or skip a test. A flaky test is a bug of its own.

## API changes go through a council

The public API is everything users configure or import: adapter options and their defaults; the package exports (`.`, `./server.js`, `./supervisor`, `./preview.js`) and their signatures; environment variables; CLI and `supervise()` behaviour; and the supported Astro and Bun ranges. An API cannot be taken back without breaking someone, so no API shape ships on one agent's judgement: no option bolted on beside a similar one, no magic value, no shape that only fits the issue that asked for it.

- **Any agent that adds or changes the API convenes a council before building it.** `Chief of staff` delegates the design and its council to a new thread. The council is an adversarial reviewer: `delegate_task` with `target: {providerInstanceId: "claudeAgent", model: "claude-opus-5-5", options: {effort: "high"}}` and `role: "review"`. Brief it with the problem, the request, the code, the existing options around it and what `@astrojs/node` does. Don't send your conclusion.
- **Debate until no objection stands.** Answer each objection or change the design, and send the revision back to the same reviewer. When you cannot agree, it goes to the maintainer as a bucket 3 decision.
- **Nothing reaches users before the council.** Don't post an API shape on GitHub, build on it or merge it before agreement. The PR hand-off to `Chief of staff` carries the council record (who reviewed, which objections changed the design); `Chief of staff` merges no API change without one.

## Who decides what ships

1. **Agents decide, merge and ship (~99%).** Bug fixes, support for new Astro server features, opt-in options with agreed defaults, docs, dependency bumps, refactors and non-disruptive refinements, proven with red-first tests and the full `scripts/verify`.
   A fix for a user-reported issue or PR is decided here too. If we reproduced the reported failure, it merges and ships at once. If we couldn't, the reporter gates its merge: it ships only as an alpha from the unmerged branch, and the PR merges only after the reporter or another affected user confirms the alpha fixes it ("Releases"). If nobody answers after one reminder, `Chief of staff` escalates it to the maintainer; it is never merged blind.
2. **Agents decide after a council.** Any change to the public API (above). Once the council agrees and the change is non-breaking, it ships like bucket 1.
   A security floor raise belongs here too: dropping Astro or Bun releases that have a published advisory. The council reviews the exact new floor, a red-first test exercises the advisory where the adapter could be exposed, and it ships as a minor release. Afterwards `Chief of staff` tells the maintainer in one line; it is not escalated and not recorded as a pending decision.
3. **The maintainer decides (~1%).** Breaking changes, major versions, drastic UX changes, quality risks (a runtime dependency, narrowing a supported Astro or Bun range for any reason other than a security floor, diverging from the `@astrojs/node` contract) and unresolved council questions. Only `Chief of staff` escalates, in chat, never on GitHub: the problem, the options, a recommendation and one yes/no question.

## Project memory

Project facts and past decisions that the code and this file don't show live in `.agent/knowledge/` (one fact per file) and `.agent/decisions/` (one decision per file, `YYYY-MM-DD-<slug>.md`, dated when it was made, with its reason). `iglo.memory` indexes them into `.agent/memory-vectors/`. Rules stay in this file; memory holds facts and decisions.

- **Search before guessing.** Before guessing a project fact (why a version floor, option or scope call is the way it is, what a user was told before) or asking the maintainer, search memory (`memory_search`, or `iglo.memory search "<question>"`), then open the cited file and check it against the code: results can be stale.
- **Record what is durable.** A thread that learns something a later thread will need again (a decision and its reason, a lesson from a bug or a failed approach, a support answer that will come back, a toolchain trap) adds or updates a note in the same PR, citing the PR, issue or commit it comes from. Correct or delete a note that turns out wrong.
- **Commit the vectors.** After editing notes, run `iglo.memory prepare` and commit `.agent/memory-vectors/` with them. `.agent/memory-index/` is a local cache and stays ignored.
- **The daily sweep fills gaps.** It adds a note for any merged decision, scope call, or toolchain or upstream quirk that has none yet.
- **The weekly run prunes.** Its refactor round corrects or deletes notes in `.agent/knowledge/` and `.agent/decisions/` that the code, a release or a later decision has made wrong. When notes change, it runs `iglo.memory prepare` and `iglo.memory gc` and commits `.agent/memory-vectors/`.
- **The repository is public.** Notes ship publicly and their text is sent to an embedding provider: no secrets, tokens, private data about the maintainer or users, internal machine names, hostnames, IPs or local paths. Public issue and PR links are fine.

## Chief of staff

A standing pinned thread titled `Chief of staff` owns day-to-day delivery. It makes sure the job gets done; it does not do the job itself. Scheduled tasks feed it:

- `Chief of staff (daily sweep)`, 09:30: open PRs and issues (including alphas still waiting on a reporter, reminded and unanswered ones escalated), `main` CI, security alerts, the upstream watch ("Dependencies, vulnerabilities and upstream") and notes for merged decisions and quirks that have none ("Project memory").
- `Issue triage (GitHub webhook)`: one `Triage #N` thread per new issue or comment, following [`.github/triage.md`](.github/triage.md).
- `PR review (GitHub webhook)`: one `PR #N` thread per PR event from anyone but the maintainer, Dependabot included.
- `Weekly maintenance + release (Wednesday)`, 10:00: a refactor round on the week's code and stale memory notes ("Project memory"), dependency bumps, the security audit, the upstream Astro/Bun review, then the weekly release ("Releases").

Rules:

- **`Chief of staff` delegates every hands-on task** (code, docs including `AGENTS.md`, release work, GitHub comments, CI fixes, investigations, councils) to its own top-level worktree thread (`thread_launch`) or a scheduled task, never a `delegate_task` child: stopping `Chief of staff` would kill it. It keeps reading threads, PRs, CI and issues; deciding; briefing and steering threads; reviewing each PR's design and diff; merging a reviewed PR whose checks pass; settling threads; talking to the maintainer and the sister `Chief of staff`.
- **Report in only when it matters.** Every thread messages `Chief of staff` (`t3_thread_send`) only when finished, blocked, failed or needing a decision, in one or two lines (PR or issue link, head SHA, checks, result or question; the council record for an API change). No start messages or chatter. Every brief that creates a thread includes this step.
- **Every brief carries the memory step.** Each brief `Chief of staff` writes, and each scheduled task's prompt, tells the thread to search project memory before guessing a fact or asking, and to record what it learned that is durable, with `iglo.memory prepare`, in its PR ("Project memory").
- **Never wait on a PR you haven't looked at.** Before ending a turn, run `gh pr list -R Igloczek/astro-bun-adapter --state open` and read the threads you depend on.
- **Threads settle themselves** (`t3_thread_organize` `settle`) once their work is merged, released or handed off with nothing left to do.
- **Sister project sync.** `Igloczek/astro-electron` runs under the same model with its own `Chief of staff`. Every new rule, correction or way of working the maintainer gives either `Chief of staff` goes to the other in the same turn, unprompted: the instruction in their words, what changed (commits, scheduled tasks) and what the other must do. Locate the other thread live every time (`t3_environment_links`, then `t3_thread_list` with `settled: false` and `titleContains: "Chief of staff"` in the local and every linked environment); never reuse a cached thread id. Only project-specific instructions stay local.

## GitHub communication

Every comment an agent posts starts with:

```markdown
<!-- triage-agent -->

> 🤖 **AI agent reply.** This is automated delivery, not the maintainer. They may check this issue later.
```

- **Lead the communication.** State the concrete result and the next step: what shipped (version), what to run, what to report back. No "we're working on it" comments: if nothing concrete happened yet, post nothing.
- **Notify, don't rewrite.** GitHub notifies new comments, not edits. News (a release, a request to test, closing) goes in a new comment; never edit an earlier one to add news or mentions.
- **Never merge an external contributor's PR silently:** post a marked thank-you comment saying what happened and the version it ships in.
- **Claim only what a reproduction or the reporter proves.** Say a problem is fixed only when we reproduced it ("Releases") and name the test or the verification in the comment, or when the reporter or another affected user confirmed the fix. A reproduced fix still asks the reporter to confirm it on their setup. Otherwise keep the issue open and write "This should fix it, but we couldn't verify it on your setup. Please install `@igloczek/astro-bun-adapter@X.Y.Z-alpha.N.n` and let us know if it works."
- **One reminder, then escalate.** If the reporter hasn't answered a request to test about 7 days later, post one polite reminder in a new comment. After that, leave the issue and the PR open: the daily sweep lists it and `Chief of staff` escalates to the maintainer. Never merge on the assumption that it works.
- **Ask for a star once, after a confirmed fix.** When a reporter confirms that a fix, an answer or a workaround solved their problem, check whether they starred the repo (`gh api "repos/Igloczek/astro-bun-adapter/stargazers" --paginate --jq '.[].login' | grep -ix '<login>'`). If they haven't, the marked thank-you also asks politely for a ⭐ if the project helped them; if they have, just thank them. Ask each user at most once (check their earlier issues and discussions for an earlier ask), never before they confirm success, never in a fix PR, never as a condition for help, and never follow up. The project is free, and stars are its most visible public signal of quality and support. Steps are in [`.github/triage.md`](.github/triage.md).

## Releases

- **A fix for a user-reported issue or PR ships only once we are sure it works.** No stable or beta release carries it before that, however urgent the issue.
  - **Reproduced:** a red-first test fails on `main` with the reported failure (the same error, status or wrong output, under the conditions the report names) and passes with the fix, or we saw that failure on a setup we have and saw it gone with the fix. A test that only exercises the code path, or that passes on `main`, does not count; when in doubt, it is not reproduced. The PR merges and ships at once as a patch release. The issue gets a new marked comment with the version, `bun add @igloczek/astro-bun-adapter@X.Y.Z`, the test or verification that proves it, and a request to confirm on their setup.
  - **Not reproduced:** the fix depends on an environment, platform, deployment or setup we don't have. It ships only as an alpha (below), and the PR merges only after the reporter or another affected user confirms the alpha works; then it ships at once as a patch release, announced the same way.
- **A merged fix for a bug that breaks users but that no one reported** ships at once as a patch release.
- **Everything else** (dependency bumps, refactors, features, docs) ships in the Wednesday weekly release when anything changed since the last tag: minor if it adds a feature, patch otherwise. A raised Astro or Bun floor, for security or any other reason, is always at least a minor. A major version needs the maintainer (bucket 3).
- **Mechanics.** A `Release X.Y.Z` PR sets `package.json` `version`, adds the `CHANGELOG.md` section (user language, `### Added` / `### Changed` / `### Fixed`, crediting reporters and contributors) and updates the README "Latest version" row. After it merges, tag the merge commit and push the tag by name (`git tag vX.Y.Z <sha> && git push origin vX.Y.Z`; never `--tags`). `.github/workflows/publish.yml` then checks the tag matches `package.json`, runs `scripts/verify --full`, publishes to npm with provenance (trusted publishing, `npm` environment; skipped if the version already exists) and creates the GitHub release with generated notes.
- **Alpha releases for user-reported fixes we couldn't reproduce.** Each build of an unmerged fix for issue or PR #N is `X.Y.Z-alpha.N.n`, where X.Y.Z is the version the fix would ship in and n counts builds for that issue from 1 (`1.4.1-alpha.60.1`, then `.2`).
  1. On the fix branch only, set `package.json` `version` to the alpha version in its own commit. No CHANGELOG section and no README "Latest version" change.
  2. Run the full `scripts/verify` on that commit, push the branch, then tag the commit and push the tag by name (`git tag vX.Y.Z-alpha.N.n <sha> && git push origin vX.Y.Z-alpha.N.n`).
  3. `publish.yml` publishes it to npm under the `alpha` dist-tag and creates a GitHub pre-release; `scripts/release-channel.ts` picks the channel from the version and fails on any version it doesn't recognise, so an alpha can never become npm `latest` or the GitHub "Latest" release. Replace the generated notes with a short note: what the build changes, what to test, and `bun add @igloczek/astro-bun-adapter@X.Y.Z-alpha.N.n`.
  4. Post a new marked comment on the issue asking the reporter to install the alpha and report back, in the claims language of "GitHub communication".
  5. After the confirmation, set `version` on the branch back to the `main` value, so the stable `Release X.Y.Z` PR sets it as usual, then merge and ship the patch release. A later fix for the same issue gets the next build number.
- **Beta versions** (`X.Y.Z-beta.n`, npm `beta`, GitHub pre-release) are only for builds of `main` already known to work, never for unmerged branches.
- **Release notes.** Generated notes (a PR list) are never left in place: replace them with user-language notes from the CHANGELOG section, `gh release edit vX.Y.Z -R Igloczek/astro-bun-adapter --notes-file <file>`. First read the last few hand-written releases (`gh release view vX.Y.Z -R Igloczek/astro-bun-adapter`) and match their style: an optional one-paragraph lead, then `### Breaking` / `### New` / `### Changed` / `### Fixes` (and `### Clarified` for documented behaviour that didn't change) with only the sections that apply, bullets that open with a bold user-facing sentence and then explain in user language, and a closing `**Full changelog:** https://github.com/Igloczek/astro-bun-adapter/compare/vA...vB` line. CHANGELOG headings are `Breaking` / `Added` / `Changed` / `Fixed`; in the release notes `Added` becomes `New` and `Fixed` becomes `Fixes`. Leave out internal tooling and Dependabot bumps users don't feel.
- **Done** means `npm view @igloczek/astro-bun-adapter version` shows `X.Y.Z` and `main` CI is green. Never move or reuse a pushed tag; if the publish run fails, fix it on `main` and release the next patch.
- **Close fixed issues only after the stable release that ships the fix**, never on an alpha, and only when a named test reproduces the failure or the reporter or another affected user confirmed the fix. A fix verified only by hand stays open until someone confirms it. Close with a new marked "Fixed in X.Y.Z" comment (release link, the test that reproduces it or who confirmed it on which version, and that replying with a problem on that version reopens it).

## Dependencies, vulnerabilities and upstream

- **Dependabot** ([`.github/dependabot.yml`](.github/dependabot.yml)) opens weekly version updates for Bun packages (dev dependencies grouped) and GitHub Actions, and security updates. `@types/bun` stays pinned to the minimum supported Bun, so newer Bun APIs fail typechecking instead of breaking users on the oldest Bun. The `PR review` thread reviews each Dependabot PR and merges it when the full `scripts/verify` passes on its head and the bump is a safe drop-in.
- **Astro and Bun bumps get an upstream review, not a blind merge:** a bump of `astro`, or of Bun (`packageManager`, CI) across a minor or major, needs the changelog read and the checks run on both the oldest supported and the newest release (below).
- **Security**, in the daily sweep and the weekly run: `bun audit`, `gh api repos/Igloczek/astro-bun-adapter/dependabot/alerts`, `.../code-scanning/alerts` and `.../secret-scanning/alerts`, and the upstream repository advisories checked against the declared floors (`gh api "repos/withastro/astro/security-advisories?state=published&sort=published"` and the same for `oven-sh/bun`): `bun audit` only sees our own lockfile, and GitHub's global advisory search can miss them. A vulnerable Astro or Bun release raises the floor (see "Constraints").
- **Upstream watch**, daily: new releases of `astro` and `@astrojs/node` in the last 24 hours (`npm view <pkg> time --json`) and of Bun (`gh release list -R oven-sh/bun`). For anything that could affect us, read the changelog or blog post and run the checks against it locally; launch a build thread when a fix is needed or a new Astro server feature can be supported. `@astrojs/node` is not a dependency: its changes are the contract reference to carry over.
- **Running against a given version locally** (what CI's integration matrix does): `ASTRO_VERSION=<version> scripts/verify --integration` builds the packed fixture against that Astro. For another Bun, install it in a scratch directory with Bun's installer (`curl -fsSL https://bun.sh/install | BUN_INSTALL="$TMPDIR/bun-<version>" bash -s bun-v<version>`), put its `bin` first on `PATH`, then `bun install --frozen-lockfile` and the same command.
- **No scheduled GitHub CI for these checks.** Agents run them locally; the maintainer doesn't want failed-CI e-mails.
