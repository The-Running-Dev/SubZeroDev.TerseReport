// One entry per site. Every statement comes from the named repository's source on 2026-12-30.
const gh = (r) => `https://github.com/The-Running-Dev/SubZeroDev.${r}`;

export const site = { name: "terse-report", title: "Terse Report", projects: "TerseReport", group: "Developer Tools",
  card: "Claude Code and Codex finish with a three-line report.",
  headline: "Three Lines at the End, Not an Essay",
  source: gh("TerseReport"), licence: "MIT",
  intro: "Terse Report makes Claude Code and Codex finish with a short report. Only the report gets shorter. Reasoning, testing and verification stay as they are, and errors, failed tests and security warnings are still shown in full.",
  picture: (h) => h.code("Changed: Fixed registry timeout handling without changing publish semantics.\nTests: PASS — 184 tests.\nRisk/Blocker: Production deploy still needs DEPLOY_TOKEN.", "The whole final report"),
  overview: (h) => h.part("What You Get", ["A Claude Code plugin with its own output style.", "A Codex installer that runs straight from the repository.", "Optional economy settings that cap tool output, context size and parallel agents.", "Ask for an explanation and you still get one."]),
  docs: (h) => h.head("Claude Code") + h.code("claude plugin install terse-report --marketplace The-Running-Dev/SubZeroDev.TerseReport") + h.p("Before Claude Code 2.1.292, use two commands:") + h.code("claude plugin marketplace add The-Running-Dev/SubZeroDev.TerseReport\nclaude plugin install terse-report@subzerodev") + h.p("Then run /reload-plugins or start a new session. To remove it:") + h.code("claude plugin uninstall terse-report@subzerodev")
    + h.head("Codex") + h.p("Needs Node.js 22 or later and Git.") + h.code("npx github:The-Running-Dev/SubZeroDev.TerseReport codex")
    + h.part("What the Installer Does to Your Files", ["It shows every change and asks before writing. --dry-run only shows; --yes skips the question.", "It backs up each file first, in .terse-report/backups next to the file.", "It leaves a setting alone if you already gave it another value. --force replaces it.", "It never touches your model, reasoning effort, sandbox, approvals, MCP servers or plugins."])
    + h.head("Undo") + h.code("npx github:The-Running-Dev/SubZeroDev.TerseReport uninstall") };
