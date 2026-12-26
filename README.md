# Terse report

Make Claude Code and Codex finish with a three-line report instead of an essay:

```text
Changed: Fixed registry timeout handling without changing publish semantics.
Tests: PASS — 184 tests.
Risk/Blocker: Production deploy still needs DEPLOY_TOKEN.
```

Only the report gets shorter. Reasoning, testing and verification stay as they are, and errors,
failed tests and security warnings are still shown in full. Ask for an explanation and you get one.

The reasoning behind it: [Claude Code](https://blog.subzerodev.com/i-made-claude-code-shut-the-fuck-up)
and [Codex](https://blog.subzerodev.com/i-made-codex-shut-the-fuck-up-too).

## Claude Code

```sh
claude plugin install terse-report --marketplace The-Running-Dev/SubZeroDev.TerseReport
```

Before Claude Code 2.1.292, use two commands:

```sh
claude plugin marketplace add The-Running-Dev/SubZeroDev.TerseReport
claude plugin install terse-report@subzerodev
```

Then run `/reload-plugins` or start a new session. While the plugin is enabled its style takes
priority over your own `outputStyle`, which is not modified. To remove it:

```sh
claude plugin uninstall terse-report@subzerodev
```

## Codex

Needs Node.js 22 or later and Git. The installer runs straight from this repository.

```sh
npx github:The-Running-Dev/SubZeroDev.TerseReport codex
```

This sets two values in `~/.codex/config.toml` and adds a marked block of instructions to
`~/.codex/AGENTS.md` (or to `AGENTS.override.md` if you use one, because Codex then ignores the
other file):

| Setting | Value |
| --- | --- |
| `model_verbosity` | `"low"` |
| `model_reasoning_summary` | `"none"` |

## Optional: economy settings

These cap tool output, context size and parallel agents. They change how the tools work, not only
how they report: long command output is cut, and conversations compact sooner.

```sh
npx github:The-Running-Dev/SubZeroDev.TerseReport codex --economy
npx github:The-Running-Dev/SubZeroDev.TerseReport claude --economy
```

| Codex | Value |
| --- | --- |
| `tool_output_token_limit` | `3000` |
| `model_auto_compact_token_limit` | `100000` |
| `model_auto_compact_token_limit_scope` | `"total"` |
| `skills.max_context_tokens` | `4000` |
| `agents.max_concurrent_threads_per_session` | `4` |

| Claude Code | Value |
| --- | --- |
| `env.BASH_MAX_OUTPUT_LENGTH` | `"20000"` |
| `env.MAX_MCP_OUTPUT_TOKENS` | `"10000"` |
| `env.CLAUDE_CODE_MAX_CONCURRENT_SUBAGENTS` | `"4"` |
| `env.CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH` | `"2"` |
| `autoCompactWindow` | `200000` |
| `autoCompactEnabled` | `true` |

## What the installer does to your files

- It shows every change and asks before writing. `--dry-run` only shows; `--yes` skips the question.
- It backs up each file first, in `.terse-report/backups` next to the file.
- It keeps your comments and formatting, and writes through symlinks.
- It leaves a setting alone if you already gave it another value, and tells you. `--force` replaces it.
- It never touches your model, reasoning effort, sandbox, approvals, MCP servers or plugins.
- `CODEX_HOME` and `CLAUDE_CONFIG_DIR` are honoured.

To undo it:

```sh
npx github:The-Running-Dev/SubZeroDev.TerseReport uninstall
```

That puts back your earlier values and keeps anything you changed since. Backups stay on disk.

## Development

```sh
npm ci
npm test
```

The tests use temporary config folders, never your own. The prompt tests run the real `claude` and
`codex` commands, if installed, and check that the instructions reach the prompt. They call no model.

## License

[MIT](LICENSE)
