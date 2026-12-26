// Everything this package can set. Values are raw TOML or JSON source text.
// Model, reasoning effort, sandbox, approval, MCP and plugin settings are left out on
// purpose: those belong to the person installing this.

export const CODEX_DEFAULT = [
  [['model_verbosity'], '"low"'],
  [['model_reasoning_summary'], '"none"'],
];

export const CODEX_ECONOMY = [
  [['tool_output_token_limit'], '3000'],
  [['model_auto_compact_token_limit'], '100000'],
  [['model_auto_compact_token_limit_scope'], '"total"'],
  [['skills', 'max_context_tokens'], '4000'],
  [['agents', 'max_concurrent_threads_per_session'], '4'],
];

export const CLAUDE_ECONOMY = [
  [['env', 'BASH_MAX_OUTPUT_LENGTH'], '"20000"'],
  [['env', 'MAX_MCP_OUTPUT_TOKENS'], '"10000"'],
  [['env', 'CLAUDE_CODE_MAX_CONCURRENT_SUBAGENTS'], '"4"'],
  [['env', 'CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH'], '"2"'],
  [['autoCompactWindow'], '200000'],
  [['autoCompactEnabled'], 'true'],
];
