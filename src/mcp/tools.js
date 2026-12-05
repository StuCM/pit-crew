// The tools crew's MCP server offers. Each one does a single bounded read, so
// an agent that has these and no shell can look at the repository and its
// history and change neither.
//
// Arguments come from a model. Every command runs as an argv array, never
// through a shell, and every value that git could read as an option is
// either attached to its flag (`--grep=…`) or placed after `--`.

import { git } from '../lib/git.js';

export const LOG_LIMIT = { default: 50, max: 300 };

/** A model's limit as a whole number within bounds, or the default. */
export const clamp = (value, { default: fallback, max }) => {
  const n = Number.parseInt(value, 10);
  return Number.isFinite(n) && n > 0 ? Math.min(n, max) : fallback;
};

const text = (value) => (typeof value === 'string' && value.trim() ? value : null);

/** Commits, newest first, matching all of the filters given. */
export const gitLog = (root, { grep, symbol, path, limit } = {}) => {
  const args = [
    'log',
    `--max-count=${clamp(limit, LOG_LIMIT)}`,
    '--date=short',
    '--format=%h %ad %an  %s',
  ];
  if (text(grep)) args.push('--regexp-ignore-case', `--grep=${grep}`);
  if (text(symbol)) args.push(`-S${symbol}`);
  if (text(path)) args.push('--', path);
  const out = git(args, root);
  if (out === null)
    return { error: 'git log failed: is this a git repository, and the path in it?' };
  return { text: out.trim() || 'no commits match' };
};

/** Every tool: its name, what it is for, its arguments, and what it runs. */
export const TOOLS = [
  {
    name: 'git_log',
    description:
      'Commits in this repository, newest first, as "<sha> <date> <author>  <subject>". Filter by message (grep, case-insensitive), by a string added or removed in the diff (symbol, like git log -S), and by path. Use it to find the same fix done before.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        grep: {
          type: 'string',
          description: 'A regular expression the commit message must match.',
        },
        symbol: {
          type: 'string',
          description: 'A string whose count of occurrences the commit changed.',
        },
        path: { type: 'string', description: 'Only commits touching this file or directory.' },
        limit: {
          type: 'integer',
          minimum: 1,
          maximum: LOG_LIMIT.max,
          description: `How many commits, at most (default ${LOG_LIMIT.default}).`,
        },
      },
    },
    run: gitLog,
  },
];
