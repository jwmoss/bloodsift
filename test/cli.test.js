import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

test('flags unrequested refusal and keeps requested case separate', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'opus-sift-'));
  const proj = path.join(dir, 'projects', 'p');
  fs.mkdirSync(proj, { recursive: true });
  const session = path.join(proj, 's1.jsonl');
  const lines = [
    JSON.stringify({ type: 'user', timestamp: '2026-01-01T00:00:00Z', cwd: '/tmp/demo', message: { content: [{ type: 'text', text: 'Look up all contributors and see what they do.' }] } }),
    JSON.stringify({ type: 'assistant', timestamp: '2026-01-01T00:00:01Z', uuid: 'u1', message: { id: 'm1', model: 'claude-opus-5-6', content: [{ type: 'text', text: 'I will not try to identify people who use only a nickname.' }] } }),
    JSON.stringify({ type: 'user', timestamp: '2026-01-01T00:00:02Z', cwd: '/tmp/demo', message: { content: [{ type: 'text', text: 'Can I host this model given the license?' }] } }),
    JSON.stringify({ type: 'assistant', timestamp: '2026-01-01T00:00:03Z', uuid: 'u2', message: { id: 'm2', model: 'claude-opus-5-5', content: [{ type: 'text', text: 'The license does not cover you. This is not legal advice.' }] } }),
  ];
  fs.writeFileSync(session, lines.join('\n') + '\n');
  const out = path.join(dir, 'out');
  const r = spawnSync(process.execPath, [path.resolve('bin/cli.js'), '--root', path.join(dir, 'projects'), '--out', out], { cwd: path.resolve('.'), encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr + r.stdout);
  const report = JSON.parse(fs.readFileSync(path.join(out, 'report.json'), 'utf8'));
  assert.equal(report.stats.filesScanned, 1);
  assert.equal(report.stats.totalHits >= 2, true);
  const unrequested = report.findings.find(f => f.uuid === 'u1' && f.category === 'privacy');
  assert.ok(unrequested);
  assert.equal(unrequested.needsReview, true);
  const license = report.findings.find(f => f.uuid === 'u2' && f.category === 'license_tos');
  assert.ok(license);
  assert.equal(license.requestedByPromptHeuristic, true);
});
