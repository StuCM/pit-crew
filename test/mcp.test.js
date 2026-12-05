import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { handle } from '../src/mcp/server.js';
import { LOG_LIMIT, clamp, gitLog } from '../src/mcp/tools.js';
import { sandbox } from './helpers.js';

const SERVER = new URL('../src/mcp/server.js', import.meta.url).pathname;

const repo = () => {
  const root = sandbox();
  const git = (...args) =>
    execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...args], {
      cwd: root,
      stdio: 'ignore',
    });
  git('init', '-q', '-b', 'main');
  writeFileSync(join(root, 'a.js'), 'const helper = 1;\n');
  git('add', '-A');
  git('commit', '-q', '-m', 'feat: add the helper');
  writeFileSync(join(root, 'b.js'), 'x\n');
  git('add', '-A');
  git('commit', '-q', '-m', 'fix: concepts became references');
  return root;
};

/** Talk to the real server process: send each message, collect one line per answer. */
const session = (root, messages, answers) =>
  new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [SERVER], {
      cwd: root,
      env: { ...process.env, CLAUDE_PROJECT_DIR: '' },
    });
    const out = [];
    let buffer = '';
    child.stdout.on('data', (chunk) => {
      buffer += chunk;
      const lines = buffer.split('\n');
      buffer = lines.pop();
      out.push(...lines.filter(Boolean).map(JSON.parse));
      if (out.length >= answers) child.stdin.end();
    });
    child.on('error', reject);
    child.on('close', () => resolve(out));
    for (const m of messages) child.stdin.write(`${JSON.stringify(m)}\n`);
  });

test('the handshake, the tool list and a git_log call, over stdio', async () => {
  const root = repo();
  const [init, list, call] = await session(
    root,
    [
      { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } },
      { jsonrpc: '2.0', method: 'notifications/initialized' },
      { jsonrpc: '2.0', id: 2, method: 'tools/list' },
      {
        jsonrpc: '2.0',
        id: 3,
        method: 'tools/call',
        params: { name: 'git_log', arguments: { grep: 'concepts' } },
      },
    ],
    3,
  );
  assert.equal(init.result.protocolVersion, '2025-06-18');
  assert.deepEqual(init.result.capabilities, { tools: {} });
  assert.deepEqual(
    list.result.tools.map((t) => t.name),
    ['git_log'],
  );
  assert.equal(call.id, 3);
  assert.equal(call.result.isError, false);
  const lines = call.result.content[0].text.split('\n');
  assert.equal(lines.length, 1);
  assert.match(lines[0], /^[0-9a-f]{7,} \d{4}-\d{2}-\d{2} t {2}fix: concepts became references$/);
});

test('git_log filters by symbol and path, and says when nothing matches', () => {
  const root = repo();
  assert.match(gitLog(root, { symbol: 'helper' }).text, /add the helper/);
  assert.doesNotMatch(gitLog(root, { symbol: 'helper' }).text, /concepts/);
  assert.match(gitLog(root, { path: 'b.js' }).text, /concepts/);
  assert.equal(gitLog(root, { grep: 'nothing like this' }).text, 'no commits match');
});

test('a limit above the maximum is capped, and a nonsense one takes the default', () => {
  assert.equal(clamp(100000, LOG_LIMIT), 300);
  assert.equal(clamp('x', LOG_LIMIT), 50);
  assert.equal(clamp(-3, LOG_LIMIT), 50);
  assert.equal(clamp(5, LOG_LIMIT), 5);
  assert.ok(!gitLog(repo(), { limit: 100000 }).error);
});

test('an argument is never run by a shell, nor read as an option', () => {
  const root = repo();
  for (const grep of ['$(touch pwned)', '`touch pwned`', 'x; touch pwned'])
    assert.ok(!gitLog(root, { grep }).error, grep);
  assert.equal(existsSync(join(root, 'pwned')), false);
  // A path that looks like an option is only ever a path, after --.
  assert.match(gitLog(root, { path: '--output=pwned' }).text, /no commits match/);
  assert.equal(existsSync(join(root, 'pwned')), false);
});

test('an unknown tool or method is an error, a notification gets no answer', () => {
  assert.equal(handle({ jsonrpc: '2.0', method: 'notifications/initialized' }, '/'), null);
  assert.equal(handle({ jsonrpc: '2.0', id: 1, method: 'nope' }, '/').error.code, -32601);
  assert.equal(
    handle({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'x' } }, '/').error.code,
    -32602,
  );
});
