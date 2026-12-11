# Ask for a star once, after a reporter confirms a fix

**Decision:** when a reporter confirms that a fix, an answer or a workaround solved their problem, the agent checks the stargazers list (`gh api "repos/Igloczek/astro-bun-adapter/stargazers" --paginate --jq '.[].login' | grep -ix '<login>'`). If they haven't starred the repo, the marked thank-you reply politely asks for a ⭐ if the project helped; if they have, it only thanks them.

**Why:** the maintainer asked for it on 2026-12-11. The project is completely free, and stars are its most visible public signal of quality and support.

**Guardrails:** at most once per user per repo (check their earlier issues and discussions first); only after they confirm success, never in the fix PR; never a condition for help; never a follow-up or reminder.

**How to apply:** the rule lives in `AGENTS.md` "GitHub communication", and the steps in `.github/triage.md` "Building and shipping".
