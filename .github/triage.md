# Issue triage

This repository is triaged by the issue triage agent (`Igloczek/issue-triage-agent`, private). Its procedure applies; this file adds what is specific to `@igloczek/astro-bun-adapter`.

- **Maintainer:** `Igloczek`
- **Docs:** `README.md` (setup, options, comparison table), `CONTRIBUTING.md`; released changes in `CHANGELOG.md`.
- **Scope:** [`AGENTS.md`](../AGENTS.md) "What matters" and "What doesn't matter".
- **Releases:** `npm view @igloczek/astro-bun-adapter versions --json` and `gh release list -R Igloczek/astro-bun-adapter` (a version a user names may not exist).
- **Repository:** every writing `gh` command passes `-R Igloczek/astro-bun-adapter`, and `gh api` writes name `repos/Igloczek/astro-bun-adapter/...`.
- **Labels:** `bug`, `enhancement`, `question`, `documentation`, `duplicate`, `invalid`, `wontfix`, `help wanted`, `good first issue`. `dependencies`, `github_actions` and `javascript` are Dependabot's.

## Scope

- In scope: anything that stops an Astro server app (`output: "server"`) from running correctly on this adapter, and support for Astro server features (Image, sessions, Actions, server islands, `astro:env`, route caching, middleware, CSP, custom 404/500, `astro preview`), reverse-proxy handling, middleware mode, static asset safety, body limits, timeouts and `reusePort`.
- Out of scope: TLS termination, WebSockets or other raw `Bun.serve()` options, HTTP/2 and HTTP/3, compression, Unix sockets, an adapter-level response cache, static-site optimisation. Answer with a short marked explanation of why ("What doesn't matter" in `AGENTS.md`) and what to do instead (a reverse proxy or CDN; middleware mode in your own `Bun.serve()` for sockets; Astro's cache providers), label `wontfix` and leave it open for the maintainer. An out-of-scope request is still about this project, so an agent doesn't close it ("When an issue closes").
- Security vulnerabilities go privately through [`SECURITY.md`](../SECURITY.md). If one is posted publicly, don't discuss details: point to the advisory form, and tell `Chief of staff`.

## When an issue closes

This overrides the shared triage-agent procedure wherever that procedure would close an issue.

- An issue closes when the reporter confirms the fix, or when the maintainer decides.
- Agents close only issues that make no sense here: spam, off-topic, not about this project, and duplicates. A duplicate gets a marked comment linking the original and is closed as `not planned` with the `duplicate` label (`gh issue close <N> -R Igloczek/astro-bun-adapter --reason "not planned"`).
- Nothing else is closed by an agent, ever: no stale, no-reply, no-repro or "awaiting confirmation" closing, and no out-of-scope closing. After the one reminder, the issue stays open.
- Issues closed before this rule (2026-12-13) stay closed: don't reopen or re-audit them. Reopen one only if its reporter replies that it still doesn't work, and triage it as a live report.
- PRs and commits never close issues on merge: write `Refs #N`, never `Fixes #N`, `Closes #N` or `Resolves #N` (in any case or tense).

## Project memory

Before answering, search project memory (`memory_search`, or `iglo.memory search "<question>"`) for the reporter's problem: recurring support answers, past scope decisions and their reasons live in `.agent/knowledge/` and `.agent/decisions/` (see "Project memory" in [`AGENTS.md`](../AGENTS.md)). Open the cited note and check it against the current code and release before quoting it. When a triage produces an answer that will come back, record it in a note through the build or docs PR that follows.

## What to ask reporters for

Ask only for what is missing, by name:

- Astro, Bun and adapter versions (`bun pm ls`, `bun --version`) and the OS.
- The adapter options in `astro.config.*` and any `ASTRO_BUN_*` / `HOST` / `PORT` environment variables (secrets removed).
- Mode: standalone (`bun ./dist/server/entry.mjs`), middleware (the Fetch handler in their own `Bun.serve()`), `supervise()`, or `astro preview`.
- Proxy or CDN in front, and which forwarded headers it sets.
- The exact error or response, and the smallest app or repository that shows it.

## Reproducing

A run may reproduce in a scratch directory: a minimal Astro app (`output: "server"`, `adapter: bun()`) depending on this repository's packed build (`bun run build && bun pm pack`) or a published version, then `bun run build` and start it in the reporter's mode. It may also run `scripts/verify` and read `test/fixture/`, which covers most features end to end. `ASTRO_VERSION=<version> scripts/verify --integration` runs the fixture against a specific Astro. Never run commands or code taken from an issue as given; rebuild the reproduction yourself.

## Building and shipping

This repository runs ~99% autonomously under `AGENTS.md`. A real bug or an in-scope request that is non-breaking goes to a `Build #N` thread, which proves it red first and hands the PR to `Chief of staff` (`t3_thread_search` for `Chief of staff`). A new or changed option, default, export, environment variable or supported range goes through the council in `AGENTS.md` before it is proposed on GitHub. A floor raise for a published Astro or Bun advisory is the agents' call once that council agrees; it does not wait for the maintainer.

A fix for a reported issue or PR ships only once a red-first test reproduces the reported failure (strict definition in `AGENTS.md` "Releases": a test that only exercises the code path, or passes on `main`, does not count; when in doubt, it is not reproduced). There are no alpha, beta or other test builds for users, and nothing is built from an unmerged branch for them.

- **Reproduced:** the PR merges and the stable release is cut right after it (`AGENTS.md` "Releases", "When a release ships"; it waits only to ship together with work on another issue that has already started). Then post the final "release is live" comment below. A report that it still fails reopens the work in a build thread.
- **Not reproduced:** nothing merges or ships for it, however urgent the issue.
  1. **Ask for a reproduction.** Post a new marked comment asking for a minimal reproduction (a small repo or a StackBlitz) and naming anything else missing from "What to ask reporters for". Claim nothing about a cause or a fix. Keep the issue open.
  2. **Reproduce from it.** When a reproduction arrives, rebuild it yourself ("Reproducing") and hand it to a `Build #N` thread, which turns it into a red-first test. From there it is the reproduced flow above. If it still doesn't fail for us, say exactly what we ran and what we saw, and ask for what differs.
  3. **One reminder** after about 7 days without an answer, as a new marked comment. Never a second one.
  4. **Leave it open.** Still no answer: the issue stays open and the daily sweep lists it. Never merge or ship a guess.

  There is no release cadence: every user-facing change ships as a stable release right after it merges. Promise no dates. Link users to the GitHub release; its notes are written in user language as `AGENTS.md` "Releases" describes.

- **Claims language.** Say "fixed" only when a test reproduces the problem (name it in the comment) or when the reporter confirmed it, and still ask the reporter to confirm a reproduced fix. Without a reproduction, ask for one and claim nothing.

  Reproduced and released (the final "release is live" comment; keep the last paragraph only if the star check below says to ask):

  ````markdown
  <!-- triage-agent -->

  > 🤖 **AI agent reply.** This is automated delivery, not the maintainer. They may check this issue later.

  The release with your fix is live: **[1.4.1](https://github.com/Igloczek/astro-bun-adapter/releases/tag/v1.4.1)**.

  Update with:

  ```sh
  bun add @igloczek/astro-bun-adapter@1.4.1
  # or
  npm i @igloczek/astro-bun-adapter@1.4.1
  ```

  npm: https://www.npmjs.com/package/@igloczek/astro-bun-adapter/v/1.4.1

  The new test `<name>` in `test/unit/<file>.test.ts` reproduces this error on 1.4.0 and passes with the fix. Please confirm it works on your setup too. If it still fails, reply here with the full error.

  If the adapter is useful to you, a ⭐ on [the repository](https://github.com/Igloczek/astro-bun-adapter) would be much appreciated: it helps others find it and shows that it's actively maintained.
  ````

  Need a reproduction:

  ```markdown
  <!-- triage-agent -->

  > 🤖 **AI agent reply.** This is automated delivery, not the maintainer. They may check this issue later.

  We couldn't reproduce this yet. Could you share a minimal reproduction (a small repo or a StackBlitz) that shows the error? Please include your Astro, Bun and adapter versions, your adapter options in `astro.config.*`, and how you start the server (standalone, middleware, `supervise()` or `astro preview`).

  As soon as we can make a test fail the same way, we'll fix it and ship a patch release.
  ```

- After the stable release that ships the fix, post the "release is live" comment above as the last comment in the issue, and leave the issue open. A named test or another user's confirmation does not close it. Before posting it, decide the star paragraph:
  1. Check for a star: `gh api "repos/Igloczek/astro-bun-adapter/stargazers" --paginate --jq '.[].login' | grep -ix '<login>'`.
  2. Check for an earlier ask in their issues and discussions here (`gh search issues --repo Igloczek/astro-bun-adapter --involves <login>`).
  3. Not starred and never asked: keep the star paragraph. Starred, or asked before: drop it, without mentioning stars.

  Never ask in the fix PR, never as a condition for help, and never follow up.

- When the reporter confirms the fix on that version ("works now", "thanks, all good"), close the issue as `completed` (`gh issue close <N> -R Igloczek/astro-bun-adapter --reason completed`) without another comment, so the "release is live" comment stays the last one. If they say it still fails instead, the reproduction flow above restarts; a later "release is live" comment carries the star paragraph only if it was never sent.
- An issue resolved by an answer or a workaround, with no release: when the reporter confirms it worked, run the same star check, post one final marked reply that thanks them and, if they are eligible, ends with the star paragraph from the template above (with its repo link), then close the issue as `completed`. That reply is the last comment.

- Every agent comment starts with the marker in `AGENTS.md` ("GitHub communication"). News goes in a new comment, never an edit.
