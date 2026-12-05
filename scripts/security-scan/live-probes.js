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
 * Live production TLS certificate, HTTPS redirect, security headers, and auth-boundary probes.
 */

const tls = require('node:tls');
const { record } = require('./shared.js');

async function checkTlsCertificate(hostname) {
  return new Promise((resolve) => {
    const socket = tls.connect(443, hostname, { servername: hostname, timeout: 8000 }, () => {
      const cert = socket.getPeerCertificate();
      const authorized = socket.authorized;
      socket.end();
      if (!cert || !cert.valid_to) {
        resolve({ ok: false, reason: 'No peer certificate returned' });
        return;
      }
      const exp = new Date(cert.valid_to);
      const daysLeft = Math.floor((exp.getTime() - Date.now()) / (1000 * 60 * 60 * 24));
      resolve({ ok: authorized && daysLeft > 14, authorized, daysLeft, validTo: cert.valid_to });
    });
    socket.on('error', (err) => resolve({ ok: false, reason: err.message }));
    socket.on('timeout', () => {
      socket.destroy();
      resolve({ ok: false, reason: 'TLS handshake timed out' });
    });
  });
}

async function checkLiveProduction(origin) {
  let parsedUrl;
  try {
    parsedUrl = new URL(origin);
  } catch {
    record('FAIL', 'Live URL Check', `Invalid URL: ${origin}`);
    return;
  }

  // TLS certificate check
  const tlsRes = await checkTlsCertificate(parsedUrl.hostname);
  if (!tlsRes.ok) {
    record('FAIL', 'Live TLS Certificate', tlsRes.reason || `authorized=${tlsRes.authorized}, daysLeft=${tlsRes.daysLeft}`);
  } else if (tlsRes.daysLeft < 30) {
    record('WARN', 'Live TLS Certificate', `Expires in ${tlsRes.daysLeft} days`);
  } else {
    record('PASS', 'Live TLS Certificate', `Valid (${tlsRes.daysLeft} days remaining)`);
  }

  // HTTP -> HTTPS redirect check
  try {
    const httpRes = await fetch(`http://${parsedUrl.host}/`, { redirect: 'manual' });
    const loc = httpRes.headers.get('location') || '';
    if ([301, 302, 307, 308].includes(httpRes.status) && loc.startsWith('https://')) {
      record('PASS', 'Live HTTP->HTTPS Redirect', `${httpRes.status} -> ${loc}`);
    } else {
      record('FAIL', 'Live HTTP->HTTPS Redirect', `Expected 301/308 to https://, got ${httpRes.status} (${loc || 'no location'})`);
    }
  } catch (err) {
    record('FAIL', 'Live HTTP->HTTPS Redirect', err.message);
  }

  // Live security headers on HTML + API + .ics routes
  const pathsToCheck = ['/', '/clubhouse.html', '/api/version', '/api/events', '/api/events/calendar.ics'];
  for (const p of pathsToCheck) {
    try {
      const res = await fetch(`${origin}${p}`);
      const h = res.headers;
      const hsts = h.get('strict-transport-security') || '';
      const csp = h.get('content-security-policy') || '';
      const xcto = h.get('x-content-type-options') || '';
      const xfo = h.get('x-frame-options') || '';
      const acao = h.get('access-control-allow-origin') || '';
      const acac = h.get('access-control-allow-credentials') || '';

      const issues = [];
      if (!hsts.includes('max-age=')) issues.push('missing HSTS');
      if (xcto.toLowerCase() !== 'nosniff') issues.push(`x-content-type-options=${xcto || 'missing'}`);
      if (xfo.toUpperCase() !== 'DENY') issues.push(`x-frame-options=${xfo || 'missing'}`);
      if (!p.endsWith('.ics')) {
        if (!csp.includes("object-src 'none'")) issues.push("CSP missing object-src 'none'");
        if (!csp.includes("frame-ancestors 'none'")) issues.push("CSP missing frame-ancestors 'none'");
      }
      if (acao === '*' && acac.toLowerCase() === 'true') {
        issues.push('unsafe wildcard CORS with credentials');
      }

      if (issues.length) {
        record('FAIL', `Live Headers (${p})`, issues.join(', '));
      } else {
        record('PASS', `Live Headers (${p})`, `HTTP ${res.status} compliant`);
      }
    } catch (err) {
      record('FAIL', `Live Headers (${p})`, err.message);
    }
  }

  // Live auth-boundary probes (unauthenticated)
  const boundaryProbes = [
    { path: '/api/auth/users', expectedStatuses: [401, 403] },
    { path: '/api/events/admin/backup-db', expectedStatuses: [401, 403] },
    { path: '/api/events/calendar.ics?cal_token=invalid_probe_token_0123456789abcdef01234567', expectedStatuses: [401] }
  ];

  for (const probe of boundaryProbes) {
    try {
      const res = await fetch(`${origin}${probe.path}`);
      const bodyText = await res.text();
      const leakedStack = /SqliteError|at Object\.|node:internal/i.test(bodyText);
      if (!probe.expectedStatuses.includes(res.status) || leakedStack) {
        record(
          'FAIL',
          `Live Auth Boundary (${probe.path.split('?')[0]})`,
          `status=${res.status}${leakedStack ? ' + stack/SQL error leak' : ''}`
        );
      } else {
        record('PASS', `Live Auth Boundary (${probe.path.split('?')[0]})`, `Blocked cleanly with HTTP ${res.status}`);
      }
    } catch (err) {
      record('FAIL', `Live Auth Boundary (${probe.path.split('?')[0]})`, err.message);
    }
  }
}

module.exports = {
  checkTlsCertificate,
  checkLiveProduction
};
