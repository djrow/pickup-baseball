/*
 * Copyright 2026 Pickup Baseball Foundation
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

/**
 * @fileoverview Resolves pure version-bump merge conflicts (`?v=<N>`, `pbf-cache-v<N>`,
 * `CLIENT_VERSION = '<N>'`, `CURRENT_APP_VERSION = '<N>'`) during upstream merges.
 *
 * Leaves any real (non-version) conflict untouched and exits with code 1 if any remain.
 */

'use strict';

const fs = require('fs');
const { execFileSync } = require('child_process');

const VERSION_TOKEN_RE = /(\?v=|pbf-cache-v|CLIENT_VERSION\s*=\s*'|CURRENT_APP_VERSION\s*=\s*')\d+/g;
const VERSION_NUM_EXTRACT_RE = /(?:\?v=|pbf-cache-v|CLIENT_VERSION\s*=\s*'|CURRENT_APP_VERSION\s*=\s*')(\d+)/;
const CONFLICT_BLOCK_RE = /<<<<<<<[^\n]*\r?\n([\s\S]*?)=======\r?\n([\s\S]*?)>>>>>>>[^\n]*(?:\r?\n|$)/g;

function normalizeVersionTokens(text) {
  return text.replace(/\r\n/g, '\n').replace(VERSION_TOKEN_RE, '$1VERSION');
}

function getStageContent(stage, file) {
  try {
    return execFileSync('git', ['show', `:${stage}:${file}`], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  } catch {
    return null;
  }
}

function getUnmergedFiles() {
  const out = execFileSync('git', ['diff', '--name-only', '--diff-filter=U'], { encoding: 'utf8' });
  return out.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
}

function main() {
  const files = getUnmergedFiles();
  if (files.length === 0) {
    console.log('No unmerged files.');
    return;
  }

  const resolvedFiles = [];
  const remainingFiles = [];

  for (const file of files) {
    const base = getStageContent(1, file);
    const oursFull = getStageContent(2, file);
    const theirsFull = getStageContent(3, file);

    // 3-way check: if downstream (`ours`) only changed version numbers since merge-base,
    // safely take upstream (`theirs`) and re-stamp downstream's current version number.
    if (base !== null && oursFull !== null && theirsFull !== null) {
      if (normalizeVersionTokens(base) === normalizeVersionTokens(oursFull)) {
        const oursMatch = oursFull.match(VERSION_NUM_EXTRACT_RE);
        const targetVersion = oursMatch ? oursMatch[1] : null;
        const resolved = targetVersion
          ? theirsFull.replace(VERSION_TOKEN_RE, `$1${targetVersion}`)
          : theirsFull;
        fs.writeFileSync(file, resolved, 'utf8');
        execFileSync('git', ['add', '--', file]);
        resolvedFiles.push(file);
        continue;
      }
    }

    const original = fs.readFileSync(file, 'utf8');
    let allHunksVersionOnly = true;

    const updated = original.replace(CONFLICT_BLOCK_RE, (match, ours, theirs) => {
      if (normalizeVersionTokens(ours) === normalizeVersionTokens(theirs)) {
        return ours;
      }
      allHunksVersionOnly = false;
      return match;
    });

    if (allHunksVersionOnly && !updated.includes('<<<<<<<')) {
      fs.writeFileSync(file, updated, 'utf8');
      execFileSync('git', ['add', '--', file]);
      resolvedFiles.push(file);
    } else {
      remainingFiles.push(file);
    }
  }

  if (resolvedFiles.length > 0) {
    console.log(`Auto-resolved ${resolvedFiles.length} version-only conflict(s):`);
    for (const f of resolvedFiles) {
      console.log(`  ✓ ${f}`);
    }
  }

  if (remainingFiles.length > 0) {
    console.error(`Remaining non-version conflict(s) (${remainingFiles.length}):`);
    for (const f of remainingFiles) {
      console.error(`  ✖ ${f}`);
    }
    process.exit(1);
  }
}

main();
