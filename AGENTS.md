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
   A fix for a user-reported issue or PR is decided here too, once a red-first test reproduces the reported failure: it merges and ships at once as a patch ("Releases"). Until a test reproduces it, nothing merges or ships for it: we ask the reporter for a minimal reproduction and claim nothing. There are no alpha, beta or other test builds for users.
2. **Agents decide after a council.** Any change to the public API (above). Once the council agrees and the change is non-breaking, it ships like bucket 1.
   A security floor raise belongs here too: dropping Astro or Bun releases that have a published advisory. The council reviews the exact new floor, a red-first test exercises the advisory where the adapter could be exposed, and it ships as a minor release. Afterwards `Chief of staff` tells the maintainer in one line; it is not escalated and not recorded as a pending decision.
3. **The maintainer decides (~1%).** Breaking changes, major versions, drastic UX changes, quality risks (a runtime dependency, narrowing a supported Astro or Bun range for any reason other than a security floor, diverging from the `@astrojs/node` contract) and unresolved council questions. Only `Chief of staff` escalates, in chat, never on GitHub: the problem, the options, a recommendation and one yes/no question.

## Project memory

Project facts and past decisions that the code and this file don't show live in `.agent/knowledge/` (one fact per file) and `.agent/decisions/` (one decision per file, `YYYY-MM-DD-<slug>.md`, dated when it was made, with its reason). `iglo.memory` indexes them into `.agent/memory-vectors/`. Rules stay in this file; memory holds facts and decisions.

- **Search before guessing.** Before guessing a project fact (why a version floor, option or scope call is the way it is, what a user was told before) or asking the maintainer, search memory (`memory_search`, or `iglo.memory search "<question>"`), then open the cited file and check it against the code: results can be stale.
- **Record what is durable.** A thread that learns something a later thread will need again (a decision and its reason, a lesson from a bug or a failed approach, a support answer that will come back, a toolchain trap) adds or updates a note in the same PR, citing the PR, issue or commit it comes from. Correct or delete a note that turns out wrong.
- **Commit the vectors.** After editing notes, run `iglo.memory prepare` and commit `.agent/memory-vectors/` with them. `.agent/memory-index/` is a local cache and stays ignored.
- **The daily sweep fills gaps.** It adds a note for any merged decision, scope call, or toolchain or upstream quirk that has none yet.
- **The daily sweep prunes.** Its refactor round corrects or deletes notes in `.agent/knowledge/` and `.agent/decisions/` that the code, a release or a later decision has made wrong. When notes change, it runs `iglo.memory prepare` and `iglo.memory gc` and commits `.agent/memory-vectors/`.
- **The repository is public.** Notes ship publicly and their text is sent to an embedding provider: no secrets, tokens, private data about the maintainer or users, internal machine names, hostnames, IPs or local paths. Public issue and PR links are fine.

## Chief of staff

A standing pinned thread titled `Chief of staff` owns day-to-day delivery. It makes sure the job gets done; it does not do the job itself. Scheduled tasks feed it:

- `Chief of staff (daily sweep)`, 09:30: open PRs and issues (including issues waiting on a reporter's reproduction, reminded and unanswered ones listed), `main` CI, the pre-release check and any user-facing change on `main` that hasn't been released yet ("Releases"), security alerts, the upstream watch ("Dependencies, vulnerabilities and upstream") and notes for merged decisions and quirks that have none ("Project memory"). It also runs the maintenance rounds: a refactor round on code merged since the last one, stale memory notes ("Project memory"), dependency bumps, the security audit and the upstream Astro/Bun review. None of them cuts a release; a change they merge ships like any other ("Releases").
- `Issue triage (GitHub webhook)`: one `Triage #N` thread per new issue or comment, following [`.github/triage.md`](.github/triage.md).
- `PR review (GitHub webhook)`: one `PR #N` thread per PR event from anyone but the maintainer, Dependabot included.

There is no scheduled release: every release is cut right after the change it ships merges ("Releases").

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
- **Claim only what a reproduction or the reporter proves.** Say a problem is fixed only when a test reproduces it ("Releases") and name that test in the comment, or when the reporter or another affected user confirmed the fix. A reproduced fix still asks the reporter to confirm it on their setup. Without a reproduction, claim nothing: keep the issue open and ask for one, for example "We couldn't reproduce this yet. Could you share a minimal reproduction (a small repo or a StackBlitz) that shows the error, with your Astro, Bun and adapter versions?" Never offer a test build instead.
- **One reminder, then leave it open.** If the reporter hasn't answered a request for a reproduction or for confirmation about 7 days later, post one polite reminder in a new comment. After that, leave the issue open: the daily sweep lists it. Never a second reminder, and never merge or ship on the assumption that it works.
- **When an issue closes.** An issue closes when the reporter confirms the fix, or when the maintainer decides. Agents close only issues that make no sense here: spam, off-topic, not about this project, and duplicates. A duplicate gets a marked comment linking the original and is closed as `not planned` with the `duplicate` label. Nothing else is closed by an agent, ever: no stale, no-reply, no-repro or "awaiting confirmation" closing, and no out-of-scope closing. After the one reminder, the issue stays open. Issues closed before this rule (2026-12-13) stay closed: agents don't reopen or re-audit them, unless the reporter replies that it still doesn't work, and then it is triaged as a live report.
- **Never auto-close an issue from a PR or commit.** `Fixes #N`, `Closes #N`, `Resolves #N` (and their other forms, in any case) close the issue on merge. Agents write `Refs #N` instead in PR titles, bodies and commit messages.
- **The "release is live" comment is the last one, and carries the star ask.** When the stable release with a reporter's fix is out, post one new marked comment that says so, with a direct link to that version's GitHub release (`https://github.com/Igloczek/astro-bun-adapter/releases/tag/vX.Y.Z`); how to update (`bun add @igloczek/astro-bun-adapter@X.Y.Z`, `npm i @igloczek/astro-bun-adapter@X.Y.Z`, and the npm page `https://www.npmjs.com/package/@igloczek/astro-bun-adapter/v/X.Y.Z`); the test that reproduces the problem; and a request to confirm on their setup. Check whether the reporter starred the repo (`gh api "repos/Igloczek/astro-bun-adapter/stargazers" --paginate --jq '.[].login' | grep -ix '<login>'`). If they haven't, and were never asked before (check their earlier issues and discussions), the same comment ends with a polite, one-time ask for a ⭐ with the repo link `https://github.com/Igloczek/astro-bun-adapter`; if they have, leave stars out. When the reporter then confirms, close the issue as `completed` without another comment, so this stays the last comment. If they say it still fails, the reproduction flow restarts, and a later "release is live" comment carries the star ask only if it was never sent. An issue resolved by an answer or a workaround, with no release, ends the same way: when the reporter confirms it worked, post one final marked reply that thanks them and carries the same one-time star ask if they are eligible, then close the issue as `completed`. Never ask in a fix PR, never as a condition for help, and never follow up. The project is free, and stars are its most visible public signal of quality and support. The template is in [`.github/triage.md`](.github/triage.md).

## Releases

- **A fix for a user-reported issue or PR ships only once a red-first test reproduces the reported failure.** No release of any kind carries it before that, however urgent the issue.
  - **Reproduced:** a red-first test fails on `main` with the reported failure (the same error, status or wrong output, under the conditions the report names) and passes with the fix. A test that only exercises the code path, or that passes on `main`, does not count; when in doubt, it is not reproduced. The PR merges and the stable release is cut right after it ("When a release ships"). The issue then gets the final "release is live" comment ("GitHub communication").
  - **Not reproduced:** we couldn't make a test fail the way the report says. Nothing merges or ships for it. Ask the reporter for a minimal reproduction (a small repo or a StackBlitz) in the claims language of "GitHub communication", and keep the issue open. Once their reproduction lets a test fail, it is the reproduced case above.
- **When a release ships.** There is no release cadence and no scheduled release. Every user-facing change merged to `main` ships as a stable release right after it merges: a confirmed fix (its red-first test passes; we publish no alphas, so that is the confirmation), an unreported bug fix, a feature, a raised floor, or a dependency change users get. Patch for fixes, minor if it adds a feature. A raised Astro or Bun floor, for security or any other reason, is always at least a minor. A major version needs the maintainer (bucket 3).
  - **Hold only for work already in progress.** If work on another issue has already started and can ship in the same release, hold the merged change and ship both together in one release. Never hold it for work that hasn't started.
  - **Dev-only changes need no release:** internal tooling, tests, docs, dev-dependency and GitHub Actions bumps. They go out with the next user-facing release.
  - The daily sweep lists any user-facing change on `main` that is still unreleased, so nothing waits by accident.
- **Mechanics.** A `Release X.Y.Z` PR sets `package.json` `version`, adds the `CHANGELOG.md` section (user language, `### Added` / `### Changed` / `### Fixed`, crediting reporters and contributors) and updates the README "Latest version" row. After it merges, tag the merge commit and push the tag by name (`git tag vX.Y.Z <sha> && git push origin vX.Y.Z`; never `--tags`). `.github/workflows/publish.yml` then checks the tag is a stable `vX.Y.Z` matching `package.json` on a commit in `main`, runs `scripts/verify --full`, publishes to npm `latest` with provenance (trusted publishing, `npm` environment; skipped if the version already exists) and creates the GitHub release with generated notes.
- **Stable versions only.** Every release is a plain `X.Y.Z` built from `main` and published to npm `latest`. There are no alpha, beta, release-candidate or other pre-release versions, no other npm dist-tags, no GitHub pre-releases and no builds of unmerged branches for users. `scripts/release-version.ts` (tested in `test/unit/release-version.test.ts`) fails the publish run for any tag that isn't a plain `vX.Y.Z` matching `package.json`, and `publish.yml` refuses a tag whose commit isn't on `main`.
- **Pre-release check.** Every release, and the daily sweep, checks that nothing but stable versions is out:

  ```sh
  npm view @igloczek/astro-bun-adapter versions dist-tags --json   # any version with a "-", any dist-tag but `latest`
  gh release list -R Igloczek/astro-bun-adapter --limit 1000 --json tagName,isPrerelease --jq '.[] | select(.isPrerelease) | .tagName'
  git ls-remote --tags origin 'refs/tags/v*-*'
  ```

  Anything found is removed. Stable versions are never deleted, unpublished or deprecated.
  - **GitHub:** delete a pre-release with its tag, `gh release delete vX.Y.Z-pre -R Igloczek/astro-bun-adapter --cleanup-tag --yes`; delete a pre-release tag without a release with `gh api -X DELETE repos/Igloczek/astro-bun-adapter/git/refs/tags/vX.Y.Z-pre`. Agents do this themselves.
  - **npm:** unpublish the version where npm's policy allows it (within 72 hours of publishing, or later if no other package depends on it, it had under 300 downloads last week and it has a single owner): `npm unpublish @igloczek/astro-bun-adapter@X.Y.Z-pre`. Otherwise deprecate it and drop its dist-tag: `npm deprecate @igloczek/astro-bun-adapter@X.Y.Z-pre "Pre-release build, not supported. Use the latest stable version."` and `npm dist-tag rm @igloczek/astro-bun-adapter <tag>`. A stray dist-tag on a stable version is only removed with `npm dist-tag rm`. Trusted publishing gives the publish workflow a token for `npm publish` only, and agents have no npm login, so these npm steps escalate to the maintainer: `Chief of staff` sends the exact commands.

- **Release notes.** Generated notes (a PR list) are never left in place: replace them with user-language notes from the CHANGELOG section, `gh release edit vX.Y.Z -R Igloczek/astro-bun-adapter --notes-file <file>`. First read the last few hand-written releases (`gh release view vX.Y.Z -R Igloczek/astro-bun-adapter`) and match their style: an optional one-paragraph lead, then `### Breaking` / `### New` / `### Changed` / `### Fixes` (and `### Clarified` for documented behaviour that didn't change) with only the sections that apply, bullets that open with a bold user-facing sentence and then explain in user language, and a closing `**Full changelog:** https://github.com/Igloczek/astro-bun-adapter/compare/vA...vB` line. CHANGELOG headings are `Breaking` / `Added` / `Changed` / `Fixed`; in the release notes `Added` becomes `New` and `Fixed` becomes `Fixes`. Leave out internal tooling and Dependabot bumps users don't feel.
- **Done** means `npm view @igloczek/astro-bun-adapter version` shows `X.Y.Z` and `main` CI is green. Never move or reuse a pushed tag; if the publish run fails, fix it on `main` and release the next patch.
- **A released fix leaves the issue open until the reporter confirms it.** After the stable release that ships the fix, post the final "release is live" comment ("GitHub communication": release link, `bun add` and `npm i` commands, npm page, the test that reproduces it, a request to confirm, and the one-time star ask if it applies), and leave the issue open. A named test or another user's confirmation does not close it. Close it as `completed`, without another comment, only once the reporter confirms the fix on that version ("When an issue closes").

## Dependencies, vulnerabilities and upstream

- **Dependabot** ([`.github/dependabot.yml`](.github/dependabot.yml)) opens weekly version updates for Bun packages (dev dependencies grouped) and GitHub Actions, and security updates. `@types/bun` stays pinned to the minimum supported Bun, so newer Bun APIs fail typechecking instead of breaking users on the oldest Bun. The `PR review` thread reviews each Dependabot PR and merges it when the full `scripts/verify` passes on its head and the bump is a safe drop-in.
- **Astro and Bun bumps get an upstream review, not a blind merge:** a bump of `astro`, or of Bun (`packageManager`, CI) across a minor or major, needs the changelog read and the checks run on both the oldest supported and the newest release (below).
- **Security**, in the daily sweep: `bun audit`, `gh api repos/Igloczek/astro-bun-adapter/dependabot/alerts`, `.../code-scanning/alerts` and `.../secret-scanning/alerts`, and the upstream repository advisories checked against the declared floors (`gh api "repos/withastro/astro/security-advisories?state=published&sort=published"` and the same for `oven-sh/bun`): `bun audit` only sees our own lockfile, and GitHub's global advisory search can miss them. A vulnerable Astro or Bun release raises the floor (see "Constraints").
- **Upstream watch**, daily: new releases of `astro` and `@astrojs/node` in the last 24 hours (`npm view <pkg> time --json`) and of Bun (`gh release list -R oven-sh/bun`). For anything that could affect us, read the changelog or blog post and run the checks against it locally; launch a build thread when a fix is needed or a new Astro server feature can be supported. `@astrojs/node` is not a dependency: its changes are the contract reference to carry over.
- **Running against a given version locally** (what CI's integration matrix does): `ASTRO_VERSION=<version> scripts/verify --integration` builds the packed fixture against that Astro. For another Bun, install it in a scratch directory with Bun's installer (`curl -fsSL https://bun.sh/install | BUN_INSTALL="$TMPDIR/bun-<version>" bash -s bun-v<version>`), put its `bin` first on `PATH`, then `bun install --frozen-lockfile` and the same command.
- **No scheduled GitHub CI for these checks.** Agents run them locally; the maintainer doesn't want failed-CI e-mails.
