/**
 * Shared filesystem, git-tracked discovery, and scan result recorder helpers for security-scan.
 */

const fs = require('node:fs');
const path = require('node:path');
const { execSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..', '..');

const state = {
  results: [],
  quiet: false,
  failuresOnly: false,
  skipAudit: false
};

function configureScanOptions({ quiet = false, failuresOnly = false, skipAudit = false } = {}) {
  state.quiet = Boolean(quiet || failuresOnly);
  state.failuresOnly = Boolean(failuresOnly);
  state.skipAudit = Boolean(skipAudit);
}

function resetResults() {
  state.results.length = 0;
}

function getResults() {
  return state.results;
}

function isSkipAudit() {
  return state.skipAudit;
}

function record(status, name, detail = '') {
  state.results.push({ status, name, detail });
  const shouldPrint = !state.quiet || status === 'FAIL' || (status === 'WARN' && !state.failuresOnly);
  if (!shouldPrint) return;
  const icon = status === 'PASS' ? '✅' : (status === 'WARN' ? '⚠️' : '❌');
  const suffix = detail ? ` — ${detail}` : '';
  console.log(`${icon} [${status}] ${name}${suffix}`);
}

function walkFiles(dir, extFilter = null) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === '.git' || entry.name === '.wrangler') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...walkFiles(full, extFilter));
    } else if (!extFilter || extFilter(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

function rel(filePath) {
  return path.relative(ROOT, filePath).replace(/\\/g, '/');
}

function getTrackedFiles() {
  try {
    // Include tracked files AND untracked-but-not-ignored files so anything that
    // `git add -A` would stage (e.g. a new .env.local) is scanned before release.
    const raw = execSync('git ls-files -z --cached --others --exclude-standard', { cwd: ROOT, stdio: ['ignore', 'pipe', 'ignore'] });
    return Array.from(new Set(raw.toString('utf8').split('\0').filter(Boolean)));
  } catch {
    return walkFiles(ROOT).map(rel);
  }
}

module.exports = {
  ROOT,
  configureScanOptions,
  resetResults,
  getResults,
  isSkipAudit,
  record,
  walkFiles,
  rel,
  getTrackedFiles
};
