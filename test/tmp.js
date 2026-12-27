import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Loaded with --import, so every fixture lands under one folder that goes when
// the run ends. Left behind, they used up every inode on a tmpfs /tmp, and
// commands failed with "disk full" while it still had space.
const root = mkdtempSync(join(tmpdir(), 'crew-run-'));
process.env.TMPDIR = root;
process.on('exit', () => rmSync(root, { recursive: true, force: true, maxRetries: 3 }));
