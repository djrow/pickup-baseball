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
 * Static CSP/HTML, client JS safety, SQL parameterization, policy/secret hygiene,
 * npm audit, PWA asset parity, and i18n key parity scanners.
 */

const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { execSync } = require('node:child_process');
const { ROOT, isSkipAudit, record, walkFiles, rel, getTrackedFiles } = require('./shared.js');

/**
 * 1. Check public/*.html for CSP compliance (no inline scripts or on* handlers)
 *    and verify public/_headers preserves required security directives.
 */
function checkHtmlAndCspHeaders() {
  const htmlFiles = walkFiles(path.join(ROOT, 'public'), (n) => n.endsWith('.html'));
  const inlineScriptFindings = [];
  const inlineHandlerFindings = [];
  const jsUriFindings = [];

  for (const file of htmlFiles) {
    const content = fs.readFileSync(file, 'utf8');
    // Match <script ...> without src= attribute and with non-whitespace body
    const scriptTags = content.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\b[^>]*>/gi);
    for (const m of scriptTags) {
      const attrs = m[1] || '';
      const body = (m[2] || '').trim();
      const hasSrc = /\bsrc\s*=/.test(attrs);
      const isJsonLd = /\btype\s*=\s*["']application\/ld\+json["']/i.test(attrs);
      if (!hasSrc && !isJsonLd && body.length > 0) {
        inlineScriptFindings.push(rel(file));
      }
    }

    // Match inline event handlers like onclick=, onload=, onerror= inside HTML tags
    const tagMatches = content.matchAll(/<[a-z][^>]*\son[a-z]+\s*=\s*(['"])/gi);
    for (const m of tagMatches) {
      inlineHandlerFindings.push(`${rel(file)} (${m[0].slice(0, 60).trim()})`);
    }

    if (/\b(?:href|src)\s*=\s*['"]\s*javascript:/i.test(content)) {
      jsUriFindings.push(rel(file));
    }
  }

  if (inlineScriptFindings.length || inlineHandlerFindings.length || jsUriFindings.length) {
    record(
      'FAIL',
      'HTML CSP Compliance (No inline scripts/handlers)',
      [
        inlineScriptFindings.length ? `inline <script>: ${inlineScriptFindings.join(', ')}` : '',
        inlineHandlerFindings.length ? `inline handlers: ${inlineHandlerFindings.join(', ')}` : '',
        jsUriFindings.length ? `javascript: URI: ${jsUriFindings.join(', ')}` : ''
      ].filter(Boolean).join('; ')
    );
  } else {
    record('PASS', 'HTML CSP Compliance (No inline scripts/handlers)', `${htmlFiles.length} HTML files clean`);
  }

  // Check WCAG landmarks, skip links, and single-h1 non-skipping heading hierarchy
  const a11yFindings = [];
  for (const file of htmlFiles) {
    const content = fs.readFileSync(file, 'utf8');
    const relFile = rel(file);

    // Skip link and main-content landmark
    if (!content.includes('href="#main-content"')) {
      a11yFindings.push(`${relFile}: missing #main-content skip link`);
    }
    if (!/<main\b[^>]*\bid=["']main-content["']/i.test(content)) {
      a11yFindings.push(`${relFile}: missing <main id="main-content"> landmark`);
    }

    // Navigation landmark with aria-label
    const navMatch = content.match(/<nav\b[^>]*>/i);
    if (!navMatch) {
      a11yFindings.push(`${relFile}: missing <nav> landmark`);
    } else if (!/\baria-label=["'][^"']+["']/i.test(navMatch[0])) {
      a11yFindings.push(`${relFile}: <nav> landmark missing aria-label attribute`);
    }

    // Heading hierarchy: single h1 and no skipping
    const headings = [];
    for (const m of content.matchAll(/<(h[1-6])\b[^>]*>([\s\S]*?)<\/\1>/gi)) {
      let headingText = m[2];
      let prevHeadingText;
      do {
        prevHeadingText = headingText;
        headingText = headingText.replace(/<[^>]*>/g, '');
      } while (headingText !== prevHeadingText);
      headings.push({ tag: m[1].toLowerCase(), text: headingText.replace(/[<>]/g, '').trim().slice(0, 30) });
    }
    const h1Count = headings.filter((h) => h.tag === 'h1').length;
    if (h1Count !== 1) {
      a11yFindings.push(`${relFile}: expected exactly one <h1>, found ${h1Count}`);
    }
    let prevLevel = 0;
    for (const h of headings) {
      const level = parseInt(h.tag[1], 10);
      if (prevLevel > 0 && level > prevLevel + 1) {
        a11yFindings.push(`${relFile}: heading hierarchy skipped from h${prevLevel} to h${level} ("${h.text}")`);
      }
      prevLevel = level;
    }
  }

  if (a11yFindings.length > 0) {
    record('FAIL', 'HTML Accessibility Landmarks & Heading Hierarchy', a11yFindings.join('; '));
  } else {
    record('PASS', 'HTML Accessibility Landmarks & Heading Hierarchy', `${htmlFiles.length} HTML files have valid skip links, nav landmarks, and single-h1 non-skipping headings`);
  }

  const headersPath = path.join(ROOT, 'public', '_headers');
  if (!fs.existsSync(headersPath)) {
    record('FAIL', 'Cloudflare _headers file', 'public/_headers missing');
    return;
  }
  const headersRaw = fs.readFileSync(headersPath, 'utf8');
  const requiredDirectives = [
    'X-Content-Type-Options: nosniff',
    'X-Frame-Options: DENY',
    'Referrer-Policy:',
    'Permissions-Policy:',
    'Strict-Transport-Security:',
    "object-src 'none'",
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    'upgrade-insecure-requests'
  ];
  const missing = requiredDirectives.filter((d) => !headersRaw.includes(d));

  // Verify public/_headers and src/server.js stay in sync on HTML CSP & Cross-Origin isolation headers
  const serverPath = path.join(ROOT, 'src', 'server.js');
  if (fs.existsSync(serverPath)) {
    const serverRaw = fs.readFileSync(serverPath, 'utf8');
    const edgeCspMatch = headersRaw.match(/Content-Security-Policy:\s*([^\r\n]+)/);
    const serverCspMatch = serverRaw.match(/setHeader\('Content-Security-Policy',\s*"([^"]+)"\)/);
    if (edgeCspMatch && serverCspMatch && edgeCspMatch[1].trim() !== serverCspMatch[1].trim()) {
      missing.push('CSP drift between public/_headers and src/server.js');
    }
    for (const hName of ['Cross-Origin-Opener-Policy', 'Cross-Origin-Resource-Policy', 'Cross-Origin-Embedder-Policy']) {
      if (headersRaw.includes(`${hName}:`) && !serverRaw.includes(`'${hName}'`)) {
        missing.push(`${hName} missing in src/server.js`);
      }
    }
  }

  if (missing.length) {
    record('FAIL', 'Cloudflare _headers directives', `Missing: ${missing.join(', ')}`);
  } else {
    record('PASS', 'Cloudflare _headers directives', 'All required security & CSP headers present');
  }
}

/**
 * 2. Scan client JavaScript for dangerous sinks (eval, new Function, document.write, location-tainted DOM).
 */
function checkClientJsSafety() {
  const jsFiles = [
    ...walkFiles(path.join(ROOT, 'public', 'js'), (n) => n.endsWith('.js')),
    ...(fs.existsSync(path.join(ROOT, 'public', 'sw.js')) ? [path.join(ROOT, 'public', 'sw.js')] : [])
  ];

  const badSinks = [];
  const syntaxErrors = [];

  for (const file of jsFiles) {
    const src = fs.readFileSync(file, 'utf8');
    const lines = src.split('\n');
    lines.forEach((line, idx) => {
      const trimmed = line.trim();
      if (trimmed.startsWith('//') || trimmed.startsWith('*')) return;
      if (/\beval\s*\(|\bnew\s+Function\s*\(|document\.write(ln)?\s*\(/.test(line)) {
        badSinks.push(`${rel(file)}:${idx + 1}`);
      }
      if (/\.innerHTML\s*=[\s\S]*(location\.(search|hash|href)|document\.URL)/.test(line)) {
        badSinks.push(`${rel(file)}:${idx + 1} (location-tainted innerHTML)`);
      }
    });

    try {
      new vm.Script(src, { filename: rel(file) });
    } catch (err) {
      syntaxErrors.push(`${rel(file)}: ${err.message}`);
    }
  }

  if (badSinks.length || syntaxErrors.length) {
    record(
      'FAIL',
      'Client JS Sink & Syntax Audit',
      [badSinks.length ? `sinks: ${badSinks.join(', ')}` : '', syntaxErrors.length ? `syntax: ${syntaxErrors.join(', ')}` : ''].filter(Boolean).join('; ')
    );
  } else {
    record('PASS', 'Client JS Sink & Syntax Audit', `${jsFiles.length} client JS files clean`);
  }
}

/**
 * 3. Scan server SQL .prepare() template literals to prevent unparameterized SQL interpolation.
 */
function checkSqlQueries() {
  const srcFiles = walkFiles(path.join(ROOT, 'src'), (n) => n.endsWith('.js'));
  // Allow only reviewed structural interpolations (placeholder lists, boolean-selected columns, fixed subqueries)
  const ALLOWED_SQL_EXPRESSIONS = [
    /^lightweight\s*\?/,
    /^AVATAR_EXPR$/,
    /^ph$/,
    /^placeholders$/,
    /^badgeCol$/,
    /^whereSql$/,
    /^whereClause$/,
    /^orderSql$/,
    /^filterSql$/,
    /^table$/,
    /^pref(Cols|Upserts|Sets)$/ // constant column lists from BOOL_PREFS in routes/push.js
  ];

  const suspicious = [];
  for (const file of srcFiles) {
    const src = fs.readFileSync(file, 'utf8');
    const prepareTemplates = src.matchAll(/\.prepare\(\s*`([\s\S]*?)`\s*\)/g);
    for (const m of prepareTemplates) {
      const sqlBody = m[1] || '';
      const exprMatches = sqlBody.matchAll(/\$\{([^}]+)\}/g);
      for (const em of exprMatches) {
        const expr = em[1].trim();
        const isAllowed = ALLOWED_SQL_EXPRESSIONS.some((rx) => rx.test(expr));
        if (!isAllowed) {
          suspicious.push(`${rel(file)} -> \${${expr}}`);
        }
      }
    }
  }

  if (suspicious.length) {
    record('FAIL', 'Server SQL Prepare Parameterization', `Unallowlisted interpolation: ${suspicious.join(', ')}`);
  } else {
    record('PASS', 'Server SQL Prepare Parameterization', `${srcFiles.length} server files checked`);
  }
}

function checkSecurityPolicyFiles() {
  const secTxtPath = path.join(ROOT, 'public', '.well-known', 'security.txt');
  const secMdPath = path.join(ROOT, 'SECURITY.md');

  if (!fs.existsSync(secMdPath)) {
    record('FAIL', 'SECURITY.md Policy File', 'Missing SECURITY.md');
  } else {
    record('PASS', 'SECURITY.md Policy File', 'Present');
  }

  if (!fs.existsSync(secTxtPath)) {
    record('FAIL', 'security.txt Freshness & Validity', 'Missing public/.well-known/security.txt');
    return;
  }

  const raw = fs.readFileSync(secTxtPath, 'utf8');
  const expMatch = raw.match(/^Expires:\s*(.+)$/im);
  if (!expMatch) {
    record('FAIL', 'security.txt Freshness & Validity', 'Missing Expires header');
    return;
  }
  const expDate = new Date(expMatch[1].trim());
  if (isNaN(expDate.getTime())) {
    record('FAIL', 'security.txt Freshness & Validity', `Invalid Expires timestamp: ${expMatch[1].trim()}`);
    return;
  }
  const daysLeft = Math.floor((expDate.getTime() - Date.now()) / (1000 * 60 * 60 * 24));
  if (daysLeft <= 0) {
    record('FAIL', 'security.txt Freshness & Validity', `Expired ${Math.abs(daysLeft)} days ago (${expDate.toISOString()})`);
  } else if (daysLeft < 30) {
    record('WARN', 'security.txt Freshness & Validity', `Expires soon in ${daysLeft} days (${expDate.toISOString()})`);
  } else {
    record('PASS', 'security.txt Freshness & Validity', `Valid (${daysLeft} days remaining)`);
  }
}

/**
 * 6. Secret & sensitive file tracking hygiene across tracked git files.
 */
function checkSecretAndFileHygiene() {
  const tracked = getTrackedFiles();
  const forbiddenTracked = tracked.filter((f) =>
    f !== '.env.example' &&
    /(^|\/)(\.env(\..*)?|\.dev\.vars)$|\.(db|sqlite|sqlite3)(-wal|-shm)?$|^d1.*_backup.*\.sql$|^(?:baseball|clubhouse_chat)_backup/i.test(f)
  );

  if (forbiddenTracked.length) {
    record('FAIL', 'Sensitive File Tracking Hygiene', `Forbidden tracked files: ${forbiddenTracked.join(', ')}`);
  } else {
    record('PASS', 'Sensitive File Tracking Hygiene', 'No .env, .dev.vars, DB, or backup files tracked');
  }

  const SECRET_PATTERNS = [
    { name: 'Private Key Block', rx: /-----BEGIN (?:RSA |EC |DSA |OPENSSH )?PRIVATE KEY-----/ },
    { name: 'Google OAuth Client Secret', rx: /\bGOCSPX-[A-Za-z0-9_-]{20,}\b/ },
    { name: 'Resend API Key', rx: /\bre_[A-Za-z0-9_]{20,}\b/ },
    { name: 'GitHub Token', rx: /\b(?:ghp_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/ },
    { name: 'AWS Access Key', rx: /\bAKIA[0-9A-Z]{16}\b/ },
    { name: 'Hardcoded Cloudflare Token', rx: /CLOUDFLARE_API_TOKEN\s*[:=]\s*['"][^'"]{20,}['"]/ }
  ];

  const secretHits = [];
  for (const relPath of tracked) {
    if (relPath === 'scripts/security-scan.js') continue;
    if (/\.(png|jpe?g|gif|webp|ico|woff2?|pdf)$/i.test(relPath)) continue;
    const full = path.join(ROOT, relPath);
    if (!fs.existsSync(full) || fs.statSync(full).size > 1024 * 1024) continue;
    const content = fs.readFileSync(full, 'utf8');
    for (const pat of SECRET_PATTERNS) {
      if (pat.rx.test(content)) {
        secretHits.push(`${relPath} (${pat.name})`);
      }
    }
  }

  if (secretHits.length) {
    record('FAIL', 'Hardcoded Secret Scan', secretHits.join('; '));
  } else {
    record('PASS', 'Hardcoded Secret Scan', `${tracked.length} tracked files clean`);
  }

  const LOCAL_MACHINE_PATH_RE = /(?:file:\/\/\/[a-z]:\/users\/|\b[a-z]:[\\/]+users[\\/]+)/i;
  const localPathHits = [];
  let localPathChecked = 0;
  for (const relPath of tracked) {
    if (relPath === 'scripts/security-scan.js' || relPath.startsWith('tests/')) continue;
    if (!(/\.(md|txt|js|mjs|cjs|ts|html|css|json|yml|yaml|toml|sql|ps1|sh)$/i.test(relPath))) continue;
    const full = path.join(ROOT, relPath);
    if (!fs.existsSync(full) || fs.statSync(full).size > 1024 * 1024) continue;
    localPathChecked++;
    const content = fs.readFileSync(full, 'utf8');
    if (LOCAL_MACHINE_PATH_RE.test(content)) {
      localPathHits.push(relPath);
    }
  }

  if (localPathHits.length) {
    record('FAIL', 'Local Machine Path Hygiene', localPathHits.join(', '));
  } else {
    record('PASS', 'Local Machine Path Hygiene', `${localPathChecked} tracked docs/source files clean`);
  }
}

/**
 * 7. npm dependency vulnerability audit (runtime deps, moderate+).
 */
function checkNpmAudit(options = {}) {
  const shouldSkip = typeof options.skipAudit === 'boolean' ? options.skipAudit : isSkipAudit();
  const report = typeof options.record === 'function' ? options.record : record;
  const runExec = typeof options.execSync === 'function' ? options.execSync : execSync;
  if (shouldSkip) {
    report('WARN', 'npm Dependency Audit', 'Skipped via --skip-audit');
    return { status: 'WARN', skipped: true };
  }
  try {
    runExec('npm audit --omit=dev --audit-level=moderate --json', {
      cwd: ROOT,
      stdio: ['ignore', 'pipe', 'pipe']
    });
    report('PASS', 'npm Dependency Audit', '0 moderate/high/critical runtime vulnerabilities');
    return { status: 'PASS', skipped: false };
  } catch (err) {
    const stdout = err.stdout ? err.stdout.toString('utf8') : '';
    try {
      const reportJson = JSON.parse(stdout || '{}');
      const vulns = (reportJson.metadata && reportJson.metadata.vulnerabilities) || {};
      const count = (vulns.moderate || 0) + (vulns.high || 0) + (vulns.critical || 0);
      if (count > 0) {
        report('FAIL', 'npm Dependency Audit', `moderate=${vulns.moderate || 0}, high=${vulns.high || 0}, critical=${vulns.critical || 0}`);
        return { status: 'FAIL', skipped: false, vulnerabilities: vulns };
      }
    } catch { /* ignore unparseable npm audit output */ }
    report('WARN', 'npm Dependency Audit', 'Could not complete audit (possibly offline)');
    return { status: 'WARN', skipped: false, offline: true };
  }
}

function toPosixAssetPath(publicDir, filePath) {
  return '/' + path.relative(publicDir, filePath).replace(/\\/g, '/');
}

function checkPwaAssetSync(rootDir = ROOT, options = {}) {
  const report = typeof options.record === 'function'
    ? options.record
    : (options.silent ? () => {} : record);
  const publicDir = path.join(rootDir, 'public');
  const swPath = path.join(publicDir, 'sw.js');
  const swSrc = fs.readFileSync(swPath, 'utf8');
  const verSrc = fs.readFileSync(path.join(rootDir, 'src', 'app', 'version.js'), 'utf8');
  const verMatch = verSrc.match(/CURRENT_APP_VERSION\s*=\s*'(\d+)'/);
  const appVer = verMatch ? verMatch[1] : null;

  const htmlFilePaths = walkFiles(publicDir, (f) => f.endsWith('.html'));
  const CORE_PRECACHE_HTML = new Set(['/index.html', '/event.html', '/404.html']);
  const expectedAssetSet = new Set();
  const versionIssues = [];

  if (!appVer) {
    versionIssues.push('Could not parse CURRENT_APP_VERSION in src/app/version.js');
  } else if (!swSrc.includes(`pbf-cache-v${appVer}`)) {
    versionIssues.push(`sw.js CACHE_NAME missing pbf-cache-v${appVer}`);
  }

  for (const htmlFilePath of htmlFilePaths) {
    const htmlPosix = toPosixAssetPath(publicDir, htmlFilePath);
    const isCoreHtml = CORE_PRECACHE_HTML.has(htmlPosix);
    if (isCoreHtml) expectedAssetSet.add(htmlPosix);

    const htmlRel = path.relative(publicDir, htmlFilePath).replace(/\\/g, '/');
    const html = fs.readFileSync(htmlFilePath, 'utf8');
    for (const m of html.matchAll(/(?:src|href)=(["'])(\/(?:js|css)\/[^"']+)\1/g)) {
      const refUrl = m[2];
      const cleanPath = refUrl.split('?')[0];
      if (!fs.existsSync(path.join(publicDir, cleanPath.replace(/^\//, '')))) {
        versionIssues.push(`${htmlRel} -> ${cleanPath} (missing on disk)`);
      }
      if (appVer && !refUrl.endsWith(`?v=${appVer}`)) {
        versionIssues.push(`${htmlRel} -> ${refUrl} (expected ?v=${appVer})`);
      }
      if (isCoreHtml) expectedAssetSet.add(cleanPath);
    }
  }

  const swAssetSet = new Set();
  const staticBlockMatch = swSrc.match(/const\s+STATIC_ASSETS\s*=\s*\[([\s\S]*?)\];/);
  if (staticBlockMatch) {
    for (const m of staticBlockMatch[1].matchAll(/['"]([^'"]+)['"]/g)) {
      swAssetSet.add(m[1]);
    }
  }

  const expectedAssets = Array.from(expectedAssetSet);
  const missingFromSw = expectedAssets.filter((p) => !swAssetSet.has(p));
  const staleInSw = Array.from(swAssetSet).filter(
    (p) => p !== '/' && !fs.existsSync(path.join(publicDir, p.replace(/^\//, '')))
  );

  const details = [
    ...missingFromSw.map((p) => `missing from sw.js: ${p}`),
    ...staleInSw.map((p) => `stale in sw.js: ${p}`),
    ...versionIssues
  ];
  const status = details.length ? 'FAIL' : 'PASS';
  const detail = details.length
    ? details.join('; ')
    : `${expectedAssets.length} core shell assets synced at v${appVer} (${swAssetSet.size} total precached)`;
  report(status, 'PWA Asset & Version Parity', detail);

  return {
    status,
    name: 'PWA Asset & Version Parity',
    detail,
    expectedAssets,
    missingFromSw,
    staleInSw,
    versionIssues,
    appVer
  };
}

/**
 * 9. Audit i18n dictionary completeness against canonical bundles across
 * Core, Clubhouse, and Admin surfaces (Issue #62).
 */
function checkI18nKeyParity() {
  const i18nFile = fs.existsSync(path.join(ROOT, 'public', 'js', 'api', 'i18n.js'))
    ? path.join(ROOT, 'public', 'js', 'api', 'i18n.js')
    : path.join(ROOT, 'public', 'js', 'api.js');
  const apiSrc = fs.readFileSync(i18nFile, 'utf8');
  const enMatch = apiSrc.match(/(?:const|var)\s+EN_DICT\s*=\s*\{([\s\S]*?)\n\s*\};/);
  if (!enMatch) {
    record('FAIL', 'i18n Translation Key Parity', 'Could not locate EN_DICT in ' + rel(i18nFile));
    return;
  }

  const enObj = vm.runInNewContext(`({${enMatch[1]}})`);
  const enKeys = Object.keys(enObj);

  const i18nDir = path.join(ROOT, 'public', 'i18n');
  const surfaces = [
    { name: 'Core', dir: i18nDir, canonical: path.join(i18nDir, 'en.json') },
    { name: 'Clubhouse', dir: path.join(i18nDir, 'clubhouse'), canonical: path.join(i18nDir, 'clubhouse', 'en.json') },
    { name: 'Admin', dir: path.join(i18nDir, 'admin'), canonical: path.join(i18nDir, 'admin', 'en.json') }
  ];

  const expectedLangs = ['en', 'ar', 'es', 'fa', 'fr', 'hi', 'hy', 'ja', 'ko', 'pa', 'pt', 'ru', 'tl', 'vi', 'zh'];
  const issues = [];
  let totalBundlesChecked = 0;
  let splitKeysCount = 0;

  for (const surface of surfaces) {
    if (!fs.existsSync(surface.canonical)) {
      issues.push(`Missing canonical ${surface.name} bundle: ${rel(surface.canonical)}`);
      continue;
    }
    let refDict;
    try {
      refDict = JSON.parse(fs.readFileSync(surface.canonical, 'utf8'));
    } catch (err) {
      issues.push(`Invalid JSON in ${surface.name} canonical bundle: ${err.message}`);
      continue;
    }
    const refKeys = Object.keys(refDict);
    splitKeysCount += refKeys.length;

    for (const lang of expectedLangs) {
      const file = path.join(surface.dir, `${lang}.json`);
      if (!fs.existsSync(file)) {
        issues.push(`${surface.name} bundle missing for locale ${lang} (${rel(file)})`);
        continue;
      }
      totalBundlesChecked++;
      try {
        const dict = JSON.parse(fs.readFileSync(file, 'utf8'));
        const missing = refKeys.filter((k) => !(k in dict));
        if (missing.length) {
          issues.push(`${surface.name}/${lang}.json missing ${missing.length} key(s): ${missing.slice(0, 3).join(', ')}`);
        }
      } catch (err) {
        issues.push(`${surface.name}/${lang}.json invalid JSON (${err.message})`);
      }
    }
  }

  // Also verify that EN_DICT contains every key across all split bundles
  const missingInEnDict = [];
  for (const surface of surfaces) {
    if (fs.existsSync(surface.canonical)) {
      const refDict = JSON.parse(fs.readFileSync(surface.canonical, 'utf8'));
      for (const k of Object.keys(refDict)) {
        if (!(k in enObj)) {
          missingInEnDict.push(`${surface.name}:${k}`);
        }
      }
    }
  }
  if (missingInEnDict.length) {
    issues.push(`EN_DICT missing ${missingInEnDict.length} key(s) from split bundles: ${missingInEnDict.slice(0, 3).join(', ')}`);
  }

  if (issues.length) {
    record('FAIL', 'i18n Translation Key Parity', issues.join('; '));
  } else {
    record(
      'PASS',
      'i18n Translation Key Parity',
      `${totalBundlesChecked} split bundles (Core, Clubhouse, Admin across 15 locales) match all ${splitKeysCount} keys in parity with EN_DICT (${enKeys.length} keys)`
    );
  }
}

const LICENSE_HEADER_DIRS = ['src', 'functions', 'public', 'scripts', 'workers', 'types', 'tests'];
const LICENSE_HEADER_EXTRA_FILES = ['eslint.config.js'];
const LICENSE_HEADER_EXTS = new Set(['.js', '.mjs', '.cjs', '.ts', '.html', '.css', '.ps1', '.gs']);

/**
 * 10. Verify Apache License 2.0 compliance: top-level LICENSE & NOTICE files
 *     and Apache-2.0 boilerplate headers on original source files.
 */
function checkLicenseCompliance(rootDir = ROOT, options = {}) {
  const report = typeof options.record === 'function'
    ? options.record
    : (options.silent ? () => {} : record);

  const missingFiles = [];
  const licensePath = path.join(rootDir, 'LICENSE');
  if (!fs.existsSync(licensePath)) {
    missingFiles.push('missing root LICENSE');
  } else {
    const licenseText = fs.readFileSync(licensePath, 'utf8');
    if (!licenseText.includes('Apache License') || !licenseText.includes('Version 2.0, January 2004')) {
      missingFiles.push('LICENSE does not contain Apache License Version 2.0 text');
    }
  }

  const noticePath = path.join(rootDir, 'NOTICE');
  if (!fs.existsSync(noticePath)) {
    missingFiles.push('missing root NOTICE');
  } else {
    const noticeText = fs.readFileSync(noticePath, 'utf8').trim();
    if (!noticeText || !/copyright/i.test(noticeText)) {
      missingFiles.push('NOTICE is empty or missing copyright attribution');
    }
  }

  const candidateFiles = [];
  for (const relExtra of LICENSE_HEADER_EXTRA_FILES) {
    const full = path.join(rootDir, relExtra);
    if (fs.existsSync(full)) candidateFiles.push(full);
  }
  for (const dir of LICENSE_HEADER_DIRS) {
    const fullDir = path.join(rootDir, dir);
    candidateFiles.push(...walkFiles(fullDir, (name) => LICENSE_HEADER_EXTS.has(path.extname(name).toLowerCase())));
  }

  const missingHeaders = [];
  for (const filePath of candidateFiles) {
    const head = fs.readFileSync(filePath, 'utf8').slice(0, 1200);
    if (
      !head.includes('Licensed under the Apache License, Version 2.0') ||
      !head.includes('http://www.apache.org/licenses/LICENSE-2.0')
    ) {
      missingHeaders.push(path.relative(rootDir, filePath).replace(/\\/g, '/'));
    }
  }

  const issues = [...missingFiles];
  if (missingHeaders.length) {
    const preview = missingHeaders.slice(0, 10).join(', ');
    const suffix = missingHeaders.length > 10 ? ` (+${missingHeaders.length - 10} more)` : '';
    issues.push(`${missingHeaders.length} file(s) missing Apache-2.0 header: ${preview}${suffix}`);
  }

  const status = issues.length ? 'FAIL' : 'PASS';
  const detail = issues.length
    ? issues.join('; ')
    : `LICENSE, NOTICE, and ${candidateFiles.length} source files carry Apache-2.0 headers`;
  report(status, 'Apache-2.0 License & Header Compliance', detail);

  return {
    status,
    name: 'Apache-2.0 License & Header Compliance',
    detail,
    missingFiles,
    missingHeaders,
    checkedFiles: candidateFiles.length
  };
}

module.exports = {
  checkHtmlAndCspHeaders,
  checkClientJsSafety,
  checkSqlQueries,
  checkSecurityPolicyFiles,
  checkSecretAndFileHygiene,
  checkNpmAudit,
  checkPwaAssetSync,
  checkI18nKeyParity,
  checkLicenseCompliance
};
