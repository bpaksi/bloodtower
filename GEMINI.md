# Antigravity (T3 Code) conventions

See [AGENTS.md](AGENTS.md) for all Agentic SDLC rules, Bloodtower project conventions, commands, repo map, safety rules, and guardrails. Antigravity loads `AGENTS.md` automatically.

## Tool and subagent mapping

Docs, skills, and playbooks under `.agents/` sometimes use Claude Code tool names and model tiers. When running in Antigravity via T3 Code:

| Doc / skill reference | Antigravity (T3 Code) equivalent |
| --- | --- |
| `Bash` | `run_command` |
| `Read` | `read_file` |
| `Edit` / `Write` | `edit_file` / `write_file` |
| `Grep` | `grep_search` |
| `Glob` | `find_by_name` |
| `Skill` | `invoke_skill` |
| `AskUserQuestion` | `ask_question` |
| `Agent` (subagents) | `invoke_subagent` / `define_subagent` (or T3 `delegate_task` for cross-provider or worktree tasks) |
| `model: opus` / `sonnet` / `haiku` | `pro` / `inherit` / `flash` (unverified: check against the models T3 Code offers) |

Antigravity is an interactive tool only here, not a worker Hammer dispatches (AGENTS.md, Local overrides). Its limits: a skill is preloaded up to 24,000 bytes, and one read returns at most 800 lines or 45 KiB, so read a longer file in parts.

## Shared configuration

`.agents/` is the vendor-neutral home of everything Claude Code and Antigravity share. `.claude/` only points into it: `.claude/skills` and `.claude/agents` are relative symlinks, and `.claude/settings.json` runs the hooks from `.agents/hooks/`.

- **Skills:** `.agents/skills/` holds them, and `.agents/skills.json` loads them from there.
- **Hooks:** `.agents/hooks/` holds the guards, and `.agents/hooks.json` runs the same ones as `.claude/settings.json` through `run-guards.mjs`, from the list in `.agents/hooks/guards.json` (`protect-env`, `worktree-guard`, `no-main-commit`, `protect-intent`, `pin-guard`, `test-lock`, `pr-body-guard`, `no-agent-merge`), plus post-edit Biome formatting. Run `/hooks` to see that the guards are loaded.
- **PR template:** `pr-body-guard` blocks `gh pr create` unless its body has `.github/pull_request_template.md`'s `## For Bob` section filled in (not missing, empty, or left as `<...>` placeholders). Pass the whole body with `--body` or `--body-file`.
- **Role playbooks:** `.agents/roles/*.md` are canonical; read them with `read_file` when acting as or delegating one of those roles.
