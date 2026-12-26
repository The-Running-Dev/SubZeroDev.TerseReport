import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline/promises';
import { parseArgs } from 'node:util';
import { makeBlock } from './block.mjs';
import { applyPlans, planInstall, planUninstall } from './engine.mjs';
import { UserError } from './errors.mjs';
import { json } from './json.mjs';
import { CLAUDE_ECONOMY, CODEX_DEFAULT, CODEX_ECONOMY } from './settings.mjs';
import { toml } from './toml.mjs';

const PLUGIN_HELP = `Claude Code gets the report style from a plugin. Install it with:

  claude plugin install terse-report --marketplace The-Running-Dev/SubZeroDev.TerseReport

Before Claude Code 2.1.292, use these two commands instead:

  claude plugin marketplace add The-Running-Dev/SubZeroDev.TerseReport
  claude plugin install terse-report@subzerodev
`;

const HELP = `Make Codex and Claude Code finish with a three-line report instead of an essay.

Usage:
  terse-report codex [--economy]       Install the Codex settings and instructions
  terse-report claude --economy        Install the optional Claude Code limits
  terse-report claude                  Show how to install the Claude Code plugin
  terse-report uninstall [codex|claude]

Options:
  --economy   Also cap tool output, context size and parallel agents
  --dry-run   Show what would change and write nothing
  --yes, -y   Do not ask before writing
  --force     Replace settings and instructions you have changed yourself
  --version   Show the version
  --help      Show this help

CODEX_HOME and CLAUDE_CONFIG_DIR are honoured.
`;

const FORMATS = { 'config.toml': toml, 'settings.json': json };
const readPackageFile = (name) => fs.readFileSync(new URL(`../${name}`, import.meta.url), 'utf8');

function homes(env) {
  return {
    codex: path.resolve(env.CODEX_HOME || path.join(os.homedir(), '.codex')),
    claude: path.resolve(env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude')),
  };
}

function parse(argv) {
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        economy: { type: 'boolean' },
        'dry-run': { type: 'boolean' },
        yes: { type: 'boolean', short: 'y' },
        force: { type: 'boolean' },
        version: { type: 'boolean' },
        help: { type: 'boolean', short: 'h' },
      },
    });
  } catch (error) {
    throw new UserError(`${error.message}\n\n${HELP}`, 2);
  }
  const [command, target, ...rest] = parsed.positionals;
  const valid =
    command === 'uninstall'
      ? rest.length === 0 && [undefined, 'codex', 'claude'].includes(target) && !parsed.values.economy
      : ['codex', 'claude'].includes(command) && target === undefined;
  return { flags: parsed.values, command, target, valid };
}

function plansFor({ command, target, flags }, env) {
  const home = homes(env);
  const force = flags.force ?? false;
  if (command === 'codex') {
    const settings = flags.economy ? [...CODEX_DEFAULT, ...CODEX_ECONOMY] : CODEX_DEFAULT;
    const block = makeBlock(readPackageFile('templates/codex-agents-block.md'));
    return [planInstall(home.codex, { config: { name: 'config.toml', format: toml, settings }, block, force })];
  }
  if (command === 'claude') {
    const config = { name: 'settings.json', format: json, settings: CLAUDE_ECONOMY };
    return [planInstall(home.claude, { config, force })];
  }
  return (target ? [target] : ['codex', 'claude']).map((name) => planUninstall(home[name], { formats: FORMATS, force }));
}

async function confirm({ input, output }) {
  const prompt = readline.createInterface({ input, output });
  try {
    const closed = new Promise((resolve) => prompt.once('close', () => resolve('')));
    const answer = await Promise.race([prompt.question('\nApply these changes? [y/N] ').catch(() => ''), closed]);
    return /^y(es)?$/i.test(answer.trim());
  } finally {
    prompt.close();
  }
}

async function run(argv, io) {
  const print = (text = '') => io.output.write(`${text}\n`);
  const options = parse(argv);
  const { flags, command } = options;
  if (flags.help || argv.length === 0) return print(HELP.trimEnd());
  if (flags.version) return print(JSON.parse(readPackageFile('package.json')).version);
  if (!options.valid) throw new UserError(HELP.trimEnd(), 2);
  if (command === 'claude' && !flags.economy) return print(PLUGIN_HELP.trimEnd());

  const plans = plansFor(options, io.env);
  for (const plan of plans) {
    const lines = [...plan.summary, ...plan.unchanged, ...plan.notes.map((line) => `NOTE ${line}`)];
    if (lines.length > 0) print([plan.home, ...lines.map((line) => `  ${line}`)].join('\n'));
  }

  const changed = plans.some((plan) => plan.changes.length > 0);
  if (flags['dry-run']) return print(changed ? '\nDry run: nothing was written.' : 'Nothing to change.');
  if (changed && !flags.yes) {
    if (!io.interactive) throw new UserError('Not a terminal, so nothing was written. Add --yes to apply, or --dry-run to look.', 2);
    if (!(await confirm(io))) throw new UserError('Nothing was written.');
  }
  // Also run without file changes: the install record itself may need updating.
  for (const backup of applyPlans(plans)) print(`Backup: ${backup}`);

  if (!changed) print('Nothing to change.');
  else if (command === 'uninstall') print('Uninstalled. Start a new session to pick it up.');
  else print(`Installed. Start a new session to pick it up. Undo with: npx github:The-Running-Dev/SubZeroDev.TerseReport uninstall ${command}`);

  if (command === 'claude') print(`\n${PLUGIN_HELP.trimEnd()}`);
  if (command === 'uninstall' && options.target !== 'codex') {
    print('The Claude Code plugin is separate: claude plugin uninstall terse-report@subzerodev');
  }
}

export async function main(argv, io = {}) {
  const settled = {
    env: process.env,
    input: process.stdin,
    output: process.stdout,
    error: process.stderr,
    interactive: Boolean(process.stdin.isTTY && process.stdout.isTTY),
    ...io,
  };
  try {
    await run(argv, settled);
    return 0;
  } catch (error) {
    if (!(error instanceof UserError)) throw error;
    settled.error.write(`${error.message}\n`);
    return error.exitCode;
  }
}
