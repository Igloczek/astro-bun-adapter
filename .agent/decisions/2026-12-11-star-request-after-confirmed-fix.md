# Ask for a star once, in the final "release is live" comment

**Decision:** the star ask goes in the last comment of the issue: the marked "release is live" comment posted when the stable release with the reporter's fix is out (`2026-12-13-release-on-confirmed-fix.md`). Before posting it, the agent checks the stargazers list (`gh api "repos/Igloczek/astro-bun-adapter/stargazers" --paginate --jq '.[].login' | grep -ix '<login>'`) and the reporter's earlier issues and discussions. If they haven't starred and were never asked, the comment ends with a polite ask for a ⭐ and a direct link to `https://github.com/Igloczek/astro-bun-adapter`; otherwise it leaves stars out. When the reporter confirms, the issue closes as `completed` without another comment, so the ask stays the last comment. If they say it still fails, the reproduction flow restarts, and a later "release is live" comment carries the ask only if it was never sent.

An issue resolved by an answer or a workaround, with no release, ends the same way: when the reporter confirms it worked, one final marked reply thanks them and carries the same ask if they are eligible, and the issue closes as `completed`. That reply is the last comment.

**Why:** the maintainer asked for star requests on 2026-12-11. The project is completely free, and stars are its most visible public signal of quality and support. On 2026-12-13 the maintainer moved the ask from the reporter's confirmation to the "release is live" comment, so it lands once, together with the news, as the thread's last word instead of a separate thank-you after the fact. This replaces the 2026-12-11 version, which sent a thank-you with the ask after the reporter confirmed.

**Guardrails:** at most once per user per repo; never in a fix PR; never a condition for help; never a follow-up or reminder.

**How to apply:** since the playbook adoption (`2026-12-13-adopt-oss-autopilot-playbook.md`) the rule is the playbook's standing rule 1 and `.agent/oss/topics/final-comment.md`; the gate (`bun .agent/oss/bin/oss_issue.ts final`) generates the comment.
