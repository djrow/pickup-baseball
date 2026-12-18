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

const express = require('express');
const fs = require('fs');
const path = require('path');
const { initDatabase, baseballD1, chatD1, d1 } = require('./db');
const { createNodeHttpBridge, getFullRequestUrl, sendWebResponse } = require('./d1-sqlite');
const { app: honoApp } = require('./app/index.js');
const { CURRENT_APP_VERSION } = require('./app/version.js');
const { renderFeedXmlResponse } = require('./app/feeds.js');
const { resolveConfig } = require('./app/config.js');

const app = express();
app.disable('x-powered-by');
const PORT = process.env.PORT || 3000;

app.use((req, res, next) => {
  res.setHeader('X-App-Version', CURRENT_APP_VERSION);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(self), microphone=(self), display-capture=(self), geolocation=(), payment=()');
  res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains; preload');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  const unsafeNonePaths = ['/gallery', '/gallery.html', '/profile', '/profile.html', '/clubhouse', '/clubhouse.html', '/admin', '/admin.html'];
  res.setHeader('Cross-Origin-Embedder-Policy', unsafeNonePaths.includes(req.path) ? 'unsafe-none' : 'credentialless');
  if (!req.path.startsWith('/api/')) {
    res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self' https://static.cloudflareinsights.com; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https:; connect-src 'self' https://www.googleapis.com https://api.open-meteo.com https://geocoding-api.open-meteo.com https://cloudflareinsights.com; frame-src https://www.youtube-nocookie.com https://www.youtube.com https://drive.google.com; media-src 'self' https: data: blob:; object-src 'none'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'; upgrade-insecure-requests;");
  }
  next();
});

app.get(['/handbook', '/rules'], (req, res) => {
  const handbookUrl = resolveConfig(process.env).HANDBOOK_URL;
  if (!handbookUrl) {
    return res.status(404).type('text/plain').send('Community handbook link is not configured.');
  }
  res.writeHead(301, {
    'Location': handbookUrl,
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Strict-Transport-Security': 'max-age=31536000; includeSubDomains; preload',
    'Content-Security-Policy': "default-src 'self'; frame-ancestors 'none'",
    'Content-Length': '0'
  });
  res.end();
});

app.get(['/clubhouse', '/chat'], (req, res) => {
  res.writeHead(301, {
    'Location': '/clubhouse.html',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Strict-Transport-Security': 'max-age=31536000; includeSubDomains; preload',
    'Content-Security-Policy': "default-src 'self'; frame-ancestors 'none'",
    'Content-Length': '0'
  });
  res.end();
});

app.get('/health', (req, res) => {
  res.json({ status: 'ok', uptime: process.uptime(), timestamp: new Date().toISOString() });
});

app.get('/feed.xml', async (req, res) => {
  const webRes = await renderFeedXmlResponse(d1, getFullRequestUrl(req), process.env);
  await sendWebResponse(webRes, res);
});

app.use('/api', createNodeHttpBridge(honoApp, () => ({
  ...process.env,
  BASEBALL_DB: baseballD1 || d1,
  CHAT_DB: chatD1,
  DB: baseballD1 || d1
})));
const publicDir = path.join(__dirname, '..', 'public');
app.use('/.well-known', express.static(path.join(publicDir, '.well-known'), { dotfiles: 'allow' }));
app.use(express.static(publicDir, {
  setHeaders(res, filePath) {
    const rel = '/' + path.relative(publicDir, filePath).replace(/\\/g, '/');
    if (rel === '/sw.js' || rel.startsWith('/css/') || rel.startsWith('/js/')) {
      res.setHeader('Cache-Control', 'public, max-age=0, must-revalidate');
    } else if (rel.startsWith('/i18n/')) {
      res.setHeader('Cache-Control', 'public, max-age=86400, stale-while-revalidate=604800');
    }
  }
}));

const notFoundHtml = fs.readFileSync(path.join(publicDir, '404.html'), 'utf8');

app.get('/{*splat}', (req, res) => {
  res.status(404).type('html').send(notFoundHtml);
});

let server = null;

function shutdown() {
  if (!server) {
    process.exit(0);
    return;
  }
  server.close(() => process.exit(0));
}

process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);

initDatabase()
  .then(() => {
    server = app.listen(PORT, '0.0.0.0', () => {
      const cfg = resolveConfig(process.env);
      const icon = cfg.COMMUNITY_PRESET === 'pickup-baseball' ? '⚾' : '🌐';
      console.log(`${icon} ${cfg.COMMUNITY_NAME} running on http://localhost:${PORT} (v${CURRENT_APP_VERSION})`);
    });
  })
  .catch((err) => {
    console.error('[Server] Database schema initialization failed:', err);
    process.exit(1);
  });

module.exports = app;
