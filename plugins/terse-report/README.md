# Terse report

An output style for Claude Code. Claude still investigates, reasons, edits and
tests as usual, but finishes with a short report instead of an essay:

```text
Changed: Fixed registry timeout handling without changing publish semantics.
Tests: PASS — 184 tests.
```

The style is on whenever the plugin is enabled, and takes priority over your own
`outputStyle` setting. Your setting is not modified: disable or uninstall the
plugin and it applies again. Run `/reload-plugins` or start a new session after
installing.

The plugin contains one Markdown file. It has no hooks, commands, MCP servers or
network access.
