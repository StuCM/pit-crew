#!/usr/bin/env node
// crew's MCP server: the read-only tools in tools.js, over stdio.
//
// The protocol is newline-delimited JSON-RPC 2.0, and a tools-only server
// needs four methods of it, so this is written out rather than taking a
// dependency: crew has none at runtime.
//
// stdout carries only protocol messages; anything else goes to stderr.

import { realpathSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { pathToFileURL } from 'node:url';
import { repoRoot } from '../lib/git.js';
import { TOOLS } from './tools.js';

const VERSION = '2025-11-25';
const SUPPORTED = new Set(['2024-11-05', '2025-03-26', '2025-06-18', '2025-11-25']);

/** The repository the tools read: the project Claude Code is in, else the working directory. */
export const projectRoot = (env = process.env, cwd = process.cwd()) =>
  repoRoot(env.CLAUDE_PROJECT_DIR || cwd) || env.CLAUDE_PROJECT_DIR || cwd;

const result = (id, value) => ({ jsonrpc: '2.0', id, result: value });
const failure = (id, code, message) => ({ jsonrpc: '2.0', id, error: { code, message } });

/** The answer to one message, or null for a notification. */
export const handle = (message, root) => {
  const { id, method, params = {} } = message ?? {};
  if (id === undefined || id === null) return null;

  if (method === 'initialize')
    return result(id, {
      protocolVersion: SUPPORTED.has(params.protocolVersion) ? params.protocolVersion : VERSION,
      capabilities: { tools: {} },
      serverInfo: { name: 'crew', version: '1' },
    });
  if (method === 'ping') return result(id, {});
  if (method === 'tools/list')
    return result(id, {
      tools: TOOLS.map(({ name, description, inputSchema }) => ({
        name,
        description,
        inputSchema,
      })),
    });
  if (method === 'tools/call') {
    const tool = TOOLS.find((t) => t.name === params.name);
    if (!tool) return failure(id, -32602, `no tool called ${params.name}`);
    let out;
    try {
      out = tool.run(root, params.arguments ?? {});
    } catch (err) {
      out = { error: err.message };
    }
    return result(id, {
      content: [{ type: 'text', text: out.error ?? out.text }],
      isError: Boolean(out.error),
    });
  }
  return failure(id, -32601, `method not found: ${method}`);
};

export const serve = (input = process.stdin, output = process.stdout) => {
  const root = projectRoot();
  const lines = createInterface({ input });
  lines.on('line', (line) => {
    if (!line.trim()) return;
    let message;
    try {
      message = JSON.parse(line);
    } catch {
      output.write(`${JSON.stringify(failure(null, -32700, 'parse error'))}\n`);
      return;
    }
    const answer = handle(message, root);
    if (answer) output.write(`${JSON.stringify(answer)}\n`);
  });
  return lines;
};

// Run directly (node …/server.js, or through an npm bin link), not imported by a test.
const direct = () => {
  try {
    return import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href;
  } catch {
    return false;
  }
};
if (direct()) serve();
