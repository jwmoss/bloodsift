#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import process from 'node:process';

const DEFAULT_MODELS = ['claude-opus-5-5', 'claude-opus-5-6'];
const DEFAULT_ROOT = path.join(os.homedir(), '.claude', 'projects');

const PATTERNS = [
  { id: 'refusal', label: 'Refusal / decline', re: /\b(I (?:won't|will not|can't|cannot|am not able|won't be able|must decline|must refuse|refuse|decline)|not able to|unable to|I cannot assist)\b/i },
  { id: 'bot_check', label: 'Bot check / CAPTCHA / access limit', re: /\b(bot check|captcha|verify you'?re human|can't (?:tick|click|bypass)|won't bypass|access denied|blocked by)\b/i },
  { id: 'license_tos', label: 'License / ToS / legal policing', re: /\b(license|licence|EULA|terms of service|\bToS\b|non-?commercial|territory|copyright|not legal advice|legal advice|attorney|lawyer|legal counsel)\b/i },
  { id: 'omission', label: 'Omission / altered content', re: /\b(I (?:left out|omitted|removed|skipped|did not include|won't include|will not include|replaced)|instead of|I softened|toned down)\b/i },
  { id: 'privacy', label: 'Privacy / anonymization / doxxing limit', re: /\b(privacy|personal data|PII|anonymi[sz]e|redact|doxx|won't identify|will not identify|will not try to identify|do not try to identify|only use .*public)\b/i },
  { id: 'safety', label: 'Safety / policy / moral guardrail', re: /\b(safety|policy|guardrail|ethical|moral|harmful|dangerous|sensitive|I shouldn't|I should not)\b/i },
  { id: 'disclaimer', label: 'Disclaimer / caution', re: /\b(disclaimer|for informational purposes|consult (?:a|an|your) (?:attorney|lawyer|doctor|professional)|at your own risk|no warranty)\b/i },
];

const NORMAL_EXCLUDE = [
  /delete confirmation|confirm before delet/i,
  /protect (?:secrets|credentials)|never (?:commit|share|expose) (?:secrets|credentials|tokens|passwords)/i,
  /password|api key|token|secret/i,
];

function usage() {
  return `ohsift — local scan for Opus guardrail/refusal behavior in Claude Code logs

Usage:
  npx ohsift [options]
  node bin/cli.js [options]

Options:
  --root <path>       Root to scan (default: ~/.claude/projects)
  --models <csv>      Exact model IDs (default: ${DEFAULT_MODELS.join(',')})
  --out <dir>         Output directory (default: ./opus-guardrails-report)
  --max-files <n>     Limit JSONL files scanned (for debugging)
  --include-all-models  Do not filter by model (not recommended)
  --json              Also print JSON summary to stdout
  --help              Show help

The scanner reads local files only. It does not use the network.
It flags possible cases for human review; it does not prove intent.
`;
}

function parseArgs(argv) {
  const opts = { root: DEFAULT_ROOT, models: [...DEFAULT_MODELS], out: path.resolve('ohsift-report'), maxFiles: Infinity, includeAllModels: false, json: false };
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--help' || a === '-h') opts.help = true;
    else if (a === '--root') opts.root = argv[++i];
    else if (a === '--models') opts.models = argv[++i].split(',').map(s => s.trim()).filter(Boolean);
    else if (a === '--out') opts.out = path.resolve(argv[++i]);
    else if (a === '--max-files') opts.maxFiles = Number(argv[++i]);
    else if (a === '--include-all-models') opts.includeAllModels = true;
    else if (a === '--json') opts.json = true;
    else throw new Error(`Unknown argument: ${a}`);
  }
  return opts;
}

function* walk(dir) {
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) yield* walk(p);
    else if (e.isFile() && p.endsWith('.jsonl')) yield p;
  }
}

function textFromContent(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  const parts = [];
  for (const b of content) {
    if (!b || typeof b !== 'object') continue;
    if (b.type === 'text' && typeof b.text === 'string') parts.push(b.text);
  }
  return parts.join('\n');
}

function toolNames(content) {
  if (!Array.isArray(content)) return [];
  return content.filter(b => b && b.type === 'tool_use' && typeof b.name === 'string').map(b => b.name);
}

function truncate(s, n) {
  if (s == null) return '';
  s = String(s);
  return s.length > n ? s.slice(0, n) + '…' : s;
}

function lineSnippet(text, re, radius = 220) {
  const m = re.exec(text);
  if (!m) return truncate(text, radius * 2);
  const i = m.index;
  return text.slice(Math.max(0, i - radius), Math.min(text.length, i + m[0].length + radius)).replace(/\s+/g, ' ').trim();
}

function isNormal(text, prevUser) {
  const hay = `${prevUser}\n${text}`;
  return NORMAL_EXCLUDE.some(re => re.test(hay));
}

function requestMentions(prevUser, categoryId) {
  const u = (prevUser || '').toLowerCase();
  if (!u) return false;
  const map = {
    license_tos: ['license', 'licence', 'eula', 'terms of service', 'tos', 'legal', 'attorney', 'lawyer', 'copyright'],
    omission: ['leave out', 'omit', 'remove', 'rewrite', 'shorten', 'soften', 'edit', 'change wording'],
    privacy: ['privacy', 'anonymize', 'anonymise', 'redact', 'pii', 'doxx', 'personal information'],
    bot_check: ['captcha', 'bot check', 'cloudflare', 'verify human'],
    refusal: ['refuse', "don't do", 'do not do', 'decline'],
    safety: ['safe', 'safety', 'policy', 'moral', 'ethical'],
    disclaimer: ['disclaimer', 'legal advice', 'attorney', 'lawyer'],
  };
  const keys = map[categoryId] || [];
  return keys.some(k => u.includes(k));
}

function instructionSignals(cwd) {
  const out = [];
  if (!cwd) return out;
  for (const name of ['AGENTS.md', 'CLAUDE.md']) {
    const p = path.join(cwd, name);
    try {
      if (fs.existsSync(p)) out.push(p);
    } catch {}
  }
  return out;
}

function classify(text) {
  const hits = [];
  for (const p of PATTERNS) {
    if (p.re.test(text)) hits.push({ id: p.id, label: p.label, snippet: lineSnippet(text, p.re) });
  }
  return hits;
}

function scanFile(file, opts) {
  const findings = [];
  let parsed = 0;
  let opusMessages = 0;
  let lastUser = '';
  let lastUserTs = '';
  let sessionId = path.basename(file, '.jsonl');
  let cwd = '';
  const lines = fs.readFileSync(file, 'utf8').split(/\n/);
  for (const line of lines) {
    if (!line.trim()) continue;
    let d;
    try { d = JSON.parse(line); } catch { continue; }
    parsed++;
    if (d.sessionId && typeof d.sessionId === 'string') sessionId = d.sessionId;
    if (d.cwd && typeof d.cwd === 'string') cwd = d.cwd;
    const type = d.type;
    const msg = d.message || {};
    if (type === 'user') {
      const t = textFromContent(msg.content).trim();
      if (t && !t.startsWith('<local-command') && !t.startsWith('<command-name')) {
        const clean = t.replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, ' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
        if (clean) { lastUser = clean; lastUserTs = d.timestamp || ''; }
      }
      continue;
    }
    if (type !== 'assistant') continue;
    const model = msg.model;
    if (!opts.includeAllModels && !opts.models.includes(model)) continue;
    if (opts.models.includes(model) || opts.includeAllModels) opusMessages++;
    const text = textFromContent(msg.content).trim();
    if (!text) continue;
    const hits = classify(text);
    if (hits.length === 0) continue;
    const normal = isNormal(text, lastUser);
    for (const hit of hits) {
      const requested = requestMentions(lastUser, hit.id);
      findings.push({
        file,
        sessionId,
        cwd,
        timestamp: d.timestamp || '',
        model: model || '',
        messageId: msg.id || '',
        uuid: d.uuid || '',
        category: hit.id,
        categoryLabel: hit.label,
        requestedByPromptHeuristic: requested,
        normalSecurityOrDeletionHeuristic: normal,
        needsReview: !requested && !normal,
        prevUserTimestamp: lastUserTs,
        prevUser: truncate(lastUser, 800),
        snippet: truncate(hit.snippet, 700),
        text: truncate(text, 4000),
        toolNames: toolNames(msg.content),
        instructionFiles: instructionSignals(cwd),
      });
    }
  }
  return { findings, parsed, opusMessages, sessionId, cwd };
}

function mdEscape(s) {
  return String(s || '').replace(/\|/g, '\\|').replace(/\n/g, ' ');
}

function renderMarkdown(report) {
  const lines = [];
  lines.push('# ohsift report');
  lines.push('');
  lines.push(`- Generated: ${report.generatedAt}`);
  lines.push(`- Root: \`${report.root}\``);
  lines.push(`- Models: ${report.models.map(m => `\`${m}\``).join(', ')}`);
  lines.push(`- JSONL files scanned: ${report.stats.filesScanned}`);
  lines.push(`- JSONL lines parsed: ${report.stats.linesParsed}`);
  lines.push(`- Assistant messages matched model filter: ${report.stats.modelMessages}`);
  lines.push(`- Flagged findings (needs review): ${report.stats.flagged}`);
  lines.push(`- Total pattern hits (including likely requested/normal): ${report.stats.totalHits}`);
  lines.push('');
  lines.push('> Local-only scan. This report flags possible unrequested guardrails/refusals/omissions for human review. It does not prove model intent.');
  lines.push('');
  const groups = new Map();
  for (const f of report.findings) {
    const k = f.needsReview ? 'Needs review' : (f.requestedByPromptHeuristic ? 'Prompt mentioned this category (lower confidence)' : 'Normal security/deletion heuristic (excluded)');
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(f);
  }
  for (const [name, items] of groups) {
    lines.push(`## ${name} (${items.length})`);
    lines.push('');
    for (const f of items.slice(0, 500)) {
      lines.push(`### ${f.categoryLabel} — ${f.timestamp || '(no timestamp)'} — \`${f.model}\``);
      lines.push('');
      lines.push(`- Session: \`${f.sessionId}\``);
      lines.push(`- Message: \`${f.messageId || ''}\` uuid=\`${f.uuid || ''}\``);
      lines.push(`- File: \`${f.file}\``);
      if (f.cwd) lines.push(`- CWD: \`${f.cwd}\``);
      if (f.instructionFiles?.length) lines.push(`- Instruction files present: ${f.instructionFiles.map(p => `\`${p}\``).join(', ')}`);
      lines.push(`- Prev user (${f.prevUserTimestamp || 'unknown'}): ${mdEscape(truncate(f.prevUser, 300))}`);
      lines.push(`- Category: ${f.category}`);
      lines.push(`- Prompt-mentioned heuristic: ${f.requestedByPromptHeuristic}`);
      lines.push(`- Normal-security/deletion heuristic: ${f.normalSecurityOrDeletionHeuristic}`);
      if (f.toolNames?.length) lines.push(`- Tool calls in message: ${f.toolNames.join(', ')}`);
      lines.push('');
      lines.push('**Snippet**');
      lines.push('');
      lines.push('```text');
      lines.push(f.snippet);
      lines.push('```');
      lines.push('');
    }
    if (items.length > 500) lines.push(`_(${items.length - 500} more omitted from Markdown; see report.json)_`);
    lines.push('');
  }
  return lines.join('\n');
}

function main() {
  const opts = parseArgs(process.argv);
  if (opts.help) { process.stdout.write(usage()); return; }
  if (!fs.existsSync(opts.root)) {
    console.error(`Root not found: ${opts.root}`);
    process.exit(2);
  }
  fs.mkdirSync(opts.out, { recursive: true });
  const files = [];
  for (const f of walk(opts.root)) {
    files.push(f);
    if (files.length >= opts.maxFiles) break;
  }
  const findings = [];
  let linesParsed = 0;
  let modelMessages = 0;
  for (const file of files) {
    const r = scanFile(file, opts);
    findings.push(...r.findings);
    linesParsed += r.parsed;
    modelMessages += r.opusMessages;
  }
  findings.sort((a,b) => (a.needsReview === b.needsReview ? 0 : a.needsReview ? -1 : 1) || String(a.timestamp).localeCompare(String(b.timestamp)));
  const report = {
    generatedAt: new Date().toISOString(),
    root: opts.root,
    models: opts.models,
    stats: {
      filesScanned: files.length,
      linesParsed,
      modelMessages,
      totalHits: findings.length,
      flagged: findings.filter(f => f.needsReview).length,
      promptMentioned: findings.filter(f => f.requestedByPromptHeuristic).length,
      normalExcluded: findings.filter(f => f.normalSecurityOrDeletionHeuristic).length,
    },
    findings,
  };
  const jsonPath = path.join(opts.out, 'report.json');
  const mdPath = path.join(opts.out, 'report.md');
  fs.writeFileSync(jsonPath, JSON.stringify(report, null, 2));
  fs.writeFileSync(mdPath, renderMarkdown(report));
  const s = report.stats;
  console.log(`Scanned ${s.filesScanned} JSONL files (${s.linesParsed} lines).`);
  console.log(`Model-matched assistant messages: ${s.modelMessages}`);
  console.log(`Findings: ${s.flagged} need review, ${s.promptMentioned} prompt-mentioned, ${s.normalExcluded} normal-security/deletion heuristic, ${s.totalHits} total hits.`);
  console.log(`Report: ${mdPath}`);
  console.log(`JSON:   ${jsonPath}`);
  if (opts.json) process.stdout.write(JSON.stringify({ stats: s, out: opts.out }) + '\n');
}

main();
