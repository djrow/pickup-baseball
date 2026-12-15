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
 * scripts/browser-smoke.js
 * Zero-dependency headless Chrome/Edge CDP real-browser interactive smoke suite.
 * Uses the isolated Dual-D1 test harness and verifies:
 *  1. Public shell, ☰ Menu, PBFDialog, Error Diagnostic Copy, Dark/RTL/Mobile, and Theme modal
 *  2. Interactive form submissions: Visitor RSVP (create/edit/cancel), Member Login, Admin Event + Task creation, Waiver signing
 *  3. Two-context Clubhouse E2EE passphrase unlock/restore, encrypted DM exchange, and mocked WebRTC voice signaling UI
 *  4. Service Worker registration, precaching, and CDP offline shell emulation
 */

const fs = require('fs');
const path = require('path');
const os = require('os');
const net = require('net');
const http = require('http');
const { spawn } = require('child_process');
const { createClubhouseTestContext } = require('../tests/helpers/test-harness');

function findBrowserExecutable() {
  const candidates = [
    process.env.CHROME_BIN,
    process.env.EDGE_BIN,
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge'
  ].filter(Boolean);

  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  return null;
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

function fetchJson(url, method = 'GET') {
  return new Promise((resolve, reject) => {
    const req = http.request(url, { method }, (res) => {
      let data = '';
      res.on('data', (chunk) => { data += chunk; });
      res.on('end', () => {
        try { resolve(JSON.parse(data)); } catch (err) { reject(err); }
      });
    });
    req.setTimeout(1500, () => req.destroy(new Error('HTTP timeout')));
    req.on('error', reject);
    req.end();
  });
}

async function waitForBrowserWsUrl(cdpPort, procState, timeoutMs = 20000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (procState.exited) {
      throw new Error(`Browser exited early (code=${procState.code}, signal=${procState.signal}): ${procState.stderr.trim()}`);
    }
    try {
      const info = await fetchJson(`http://127.0.0.1:${cdpPort}/json/version`);
      if (info && info.webSocketDebuggerUrl) {
        return info.webSocketDebuggerUrl;
      }
    } catch (_) { /* DevTools /json/version not ready yet; retry on next poll */ }
    await new Promise((r) => setTimeout(r, 150));
  }
  const detail = procState.stderr.trim();
  throw new Error(`Timed out waiting for Chrome DevTools on port ${cdpPort}${detail ? ` (stderr: ${detail})` : ''}`);
}

class CdpSession {
  constructor(browser, sessionId, browserContextId = null, targetId = null) {
    this.browser = browser;
    this.sessionId = sessionId;
    this.browserContextId = browserContextId;
    this.targetId = targetId;
    this.events = [];
    this.allowConsoleErrors = false;
  }

  send(method, params = {}) {
    return this.browser.send(method, params, this.sessionId);
  }

  async init() {
    await this.send('Page.enable');
    await this.send('Runtime.enable');
    await this.send('Network.enable');
    await this.setViewport(1280, 900);
  }

  async evaluate(expression) {
    const res = await this.send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
      userGesture: true
    });
    if (res && res.exceptionDetails) {
      const desc = (res.exceptionDetails.exception && res.exceptionDetails.exception.description)
        || res.exceptionDetails.text
        || JSON.stringify(res.exceptionDetails);
      throw new Error(`Page eval error: ${desc}`);
    }
    return res && res.result ? res.result.value : undefined;
  }

  async waitFor(predicateExpr, timeoutMs = 8000) {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      const ok = await this.evaluate(`Boolean(${predicateExpr})`);
      if (ok) return true;
      await new Promise((r) => setTimeout(r, 80));
    }
    throw new Error(`Timed out waiting for: ${predicateExpr}`);
  }

  async setViewport(width, height) {
    await this.send('Emulation.setDeviceMetricsOverride', {
      width,
      height,
      deviceScaleFactor: 1,
      mobile: width < 640
    });
  }

  async setCookie(cookieStr, baseUrl) {
    const eqIdx = cookieStr.indexOf('=');
    const name = cookieStr.slice(0, eqIdx);
    const value = cookieStr.slice(eqIdx + 1);
    await this.send('Network.setCookie', {
      name,
      value,
      url: baseUrl,
      httpOnly: true,
      sameSite: 'Lax',
      path: '/'
    });
  }

  async navigateAndCheck(url, pageLabel, tracker) {
    const beforeIdx = this.events.length;
    await this.send('Page.navigate', { url });
    await this.waitFor('document.readyState === "complete"', 10000);
    await new Promise((r) => setTimeout(r, 250));
    this.collectErrorsSince(beforeIdx, pageLabel, tracker);
  }

  collectErrorsSince(startIndex, label, tracker) {
    for (let i = startIndex; i < this.events.length; i++) {
      const ev = this.events[i];
      if (ev.method === 'Runtime.exceptionThrown') {
        const details = ev.params && ev.params.exceptionDetails;
        const text = (details && details.exception && details.exception.description)
          || (details && details.text)
          || 'Uncaught exception';
        tracker.exceptions.push(`${label}: ${text}`);
      } else if (!this.allowConsoleErrors && ev.method === 'Runtime.consoleAPICalled' && ev.params && ev.params.type === 'error') {
        const argsText = Array.isArray(ev.params.args)
          ? ev.params.args.map((a) => a.value || a.description || '').filter(Boolean).join(' ')
          : '';
        tracker.consoleErrors.push(`${label}: console.error(${argsText})`);
      }
    }
  }
}

class CdpBrowser {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.nextId = 1;
    this.pending = new Map();
    this.sessions = new Map();
  }

  async connect() {
    await new Promise((resolve, reject) => {
      this.ws.addEventListener('open', resolve, { once: true });
      this.ws.addEventListener('error', (e) => reject(e.error || new Error('CDP WebSocket error')), { once: true });
    });
    this.ws.addEventListener('message', (ev) => {
      let msg;
      try { msg = JSON.parse(String(ev.data)); } catch (_) { return; }
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message || JSON.stringify(msg.error)));
        else resolve(msg.result);
      } else if (msg.method && msg.sessionId && this.sessions.has(msg.sessionId)) {
        this.sessions.get(msg.sessionId).events.push(msg);
      }
    });
  }

  send(method, params = {}, sessionId = null) {
    const id = this.nextId++;
    const payload = { id, method, params };
    if (sessionId) payload.sessionId = sessionId;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify(payload));
    });
  }

  async attachDefaultSession() {
    const { targetInfos } = await this.send('Target.getTargets');
    let page = Array.isArray(targetInfos) ? targetInfos.find((t) => t.type === 'page') : null;
    if (!page) {
      const created = await this.send('Target.createTarget', { url: 'about:blank' });
      page = { targetId: created.targetId };
    }
    const { sessionId } = await this.send('Target.attachToTarget', {
      targetId: page.targetId,
      flatten: true
    });
    const session = new CdpSession(this, sessionId, null, page.targetId);
    this.sessions.set(sessionId, session);
    await session.init();
    return session;
  }

  async createIsolatedContext(preloadScript = null) {
    const { browserContextId } = await this.send('Target.createBrowserContext', {});
    const { targetId } = await this.send('Target.createTarget', {
      url: 'about:blank',
      browserContextId
    });
    const { sessionId } = await this.send('Target.attachToTarget', {
      targetId,
      flatten: true
    });
    const session = new CdpSession(this, sessionId, browserContextId, targetId);
    this.sessions.set(sessionId, session);
    await session.init();
    if (preloadScript) {
      await session.send('Page.addScriptToEvaluateOnNewDocument', { source: preloadScript });
    }
    return session;
  }

  async disposeSessionContext(session, label, tracker) {
    if (!session) return;
    session.collectErrorsSince(0, label, tracker);
    this.sessions.delete(session.sessionId);
    if (session.browserContextId) {
      try {
        await this.send('Target.disposeBrowserContext', { browserContextId: session.browserContextId });
      } catch (_) { /* best-effort incognito browser context disposal */ }
    }
  }

  close() {
    try { this.ws.close(); } catch (_) { /* best-effort CDP socket close */ }
  }
}

function assert(cond, msg) {
  if (!cond) throw new Error(`Assertion failed: ${msg}`);
}

async function fillInput(session, selector, value) {
  const ok = await session.evaluate(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    if (!el) return false;
    el.focus();
    el.value = ${JSON.stringify(String(value))};
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  })()`);
  assert(ok, `Input element not found: ${selector}`);
}

async function clickEl(session, selector) {
  const ok = await session.evaluate(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    if (!el) return false;
    el.click();
    return true;
  })()`);
  assert(ok, `Clickable element not found: ${selector}`);
}

async function clickPointer(session, selector) {
  const box = await session.evaluate(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    if (!el) return null;
    el.scrollIntoView({ block: 'center', inline: 'center' });
    const r = el.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width, h: r.height };
  })()`);
  assert(box && box.w > 0 && box.h > 0, `Pointer target visible: ${selector}`);
  await session.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: box.x, y: box.y });
  await session.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: box.x, y: box.y, button: 'left', clickCount: 1 });
  await session.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: box.x, y: box.y, button: 'left', clickCount: 1 });
}

async function clickCoords(session, x, y) {
  await session.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
  await session.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
  await session.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
}

/**
 * Injected into Clubhouse contexts via Page.addScriptToEvaluateOnNewDocument so
 * WebRTC voice/signaling flows run cleanly with zero external STUN/TURN traffic.
 */
const WEBRTC_MOCK_PRELOAD_SCRIPT = `(() => {
  const instances = [];
  window.__rtcMockInstances = instances;

  function createMockTrack(kind, id) {
    return {
      kind,
      id: id || ('mock-' + kind + '-' + Math.random().toString(36).slice(2, 8)),
      enabled: true,
      readyState: 'live',
      onended: null,
      stop() {
        this.readyState = 'ended';
      }
    };
  }

  function createMockStream(tracks) {
    const list = tracks || [];
    return {
      id: 'mock-stream-' + Math.random().toString(36).slice(2, 8),
      getTracks() { return list.slice(); },
      getAudioTracks() { return list.filter((t) => t.kind === 'audio'); },
      getVideoTracks() { return list.filter((t) => t.kind === 'video'); }
    };
  }

  class MockRTCPeerConnection {
    constructor(config) {
      this.config = config || {};
      this.signalingState = 'stable';
      this.connectionState = 'new';
      this.iceConnectionState = 'new';
      this.localDescription = null;
      this.remoteDescription = null;
      this.tracks = [];
      this.dataChannels = [];
      this.receivedCandidates = [];
      this.closed = false;
      this.onicecandidate = null;
      this.ontrack = null;
      this.ondatachannel = null;
      this.onconnectionstatechange = null;
      this.oniceconnectionstatechange = null;
      instances.push(this);
    }

    addTrack(track, stream) {
      this.tracks.push({ track, stream });
    }

    createDataChannel(label, opts) {
      const dc = {
        label,
        opts,
        readyState: 'open',
        sentMessages: [],
        onmessage: null,
        onclose: null,
        send(payload) { this.sentMessages.push(payload); },
        close() {
          this.readyState = 'closed';
          if (typeof this.onclose === 'function') this.onclose();
        }
      };
      this.dataChannels.push(dc);
      return dc;
    }

    async createOffer() {
      return {
        type: 'offer',
        sdp: 'v=0\\r\\no=- 1001 2 IN IP4 127.0.0.1\\r\\ns=-\\r\\nt=0 0\\r\\nm=audio 9 UDP/TLS/RTP/SAVPF 111\\r\\n'
      };
    }

    async createAnswer() {
      return {
        type: 'answer',
        sdp: 'v=0\\r\\no=- 1002 2 IN IP4 127.0.0.1\\r\\ns=-\\r\\nt=0 0\\r\\nm=audio 9 UDP/TLS/RTP/SAVPF 111\\r\\n'
      };
    }

    async setLocalDescription(desc) {
      this.localDescription = desc;
      this.signalingState = desc && desc.type === 'offer' ? 'have-local-offer' : 'stable';
      setTimeout(() => {
        if (!this.closed && typeof this.onicecandidate === 'function') {
          this.onicecandidate({
            candidate: {
              candidate: 'candidate:1 1 udp 2130706431 127.0.0.1 54321 typ host',
              sdpMid: '0',
              sdpMLineIndex: 0,
              type: 'host'
            }
          });
        }
      }, 15);
    }

    async setRemoteDescription(desc) {
      this.remoteDescription = desc;
      this.signalingState = desc && desc.type === 'offer' ? 'have-remote-offer' : 'stable';
      this.connectionState = 'connected';
      this.iceConnectionState = 'connected';
      if (typeof this.ontrack === 'function') {
        const remoteTrack = createMockTrack('audio', 'mock-remote-audio');
        const remoteStream = typeof MediaStream === 'function' ? new MediaStream() : createMockStream([remoteTrack]);
        this.ontrack({ track: remoteTrack, streams: [remoteStream] });
      }
    }

    async addIceCandidate(cand) {
      this.receivedCandidates.push(cand);
    }

    close() {
      this.closed = true;
      this.connectionState = 'closed';
      this.iceConnectionState = 'closed';
      this.signalingState = 'closed';
    }
  }

  window.RTCPeerConnection = MockRTCPeerConnection;
  window.RTCSessionDescription = function(init) { return Object.assign({}, init); };
  window.RTCIceCandidate = function(init) { return Object.assign({}, init); };

  const mockMediaDevices = {
    async getUserMedia() {
      return createMockStream([createMockTrack('audio', 'mock-local-audio')]);
    },
    async getDisplayMedia() {
      return createMockStream([createMockTrack('video', 'mock-local-screen')]);
    }
  };
  try {
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      get() { return mockMediaDevices; }
    });
  } catch (_) {
    navigator.mediaDevices = mockMediaDevices;
  }
})();`;

/**
 * 1. Core Public Shell, Menu, PBFDialog, Error Diagnostic Copy, Dark/RTL/Mobile, and Clubhouse Theme Modal
 */
async function runPublicShellAndDiagnosticsSmoke(browser, session, server, tracker, record) {
  await session.navigateAndCheck(`${server.baseUrl}/index.html`, 'index.html', tracker);
  await session.waitFor('document.querySelectorAll(".event-card, .calendar-sunday-card").length > 0');
  await session.waitFor('document.getElementById("footer-app-version") && document.getElementById("footer-app-version").textContent.trim().length > 0', 5000);

  const overflowDesktop = await session.evaluate('document.documentElement.scrollWidth <= window.innerWidth + 2');
  assert(overflowDesktop, 'desktop index has no horizontal overflow');
  record('index.html renders seeded games, footer version, and zero horizontal overflow (1280x900)');

  await session.waitFor('document.querySelectorAll(".nav-inline-links a").length >= 4');
  // Switch to mobile viewport to verify ☰ Menu dropdown open + Escape close
  await session.setViewport(390, 844);
  await session.waitFor('document.getElementById("nav-menu-toggle")');
  await clickEl(session, '#nav-menu-toggle');
  try {
    await session.waitFor('document.getElementById("nav-menu-toggle") && document.getElementById("nav-menu-toggle").getAttribute("aria-expanded") === "true"', 1500);
  } catch (_) {
    // API.renderNav(user) can re-render the nav bar after /api/auth/me resolves, resetting aria-expanded
    await clickEl(session, '#nav-menu-toggle');
    await session.waitFor('document.getElementById("nav-menu-toggle") && document.getElementById("nav-menu-toggle").getAttribute("aria-expanded") === "true"', 3000);
  }
  await session.evaluate('document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))');
  await session.waitFor('document.getElementById("nav-menu-toggle") && document.getElementById("nav-menu-toggle").getAttribute("aria-expanded") === "false"', 3000);
  await session.setViewport(1280, 900);
  record('Desktop inline nav + mobile ☰ Menu dropdown open on click and close on Escape');

  await session.evaluate(`
    window.__confirmPromise = window.PBFDialog.confirm("Confirm test action?");
    window.PBFDialog.toast("Test toast message", { type: "success" });
  `);
  await session.waitFor('document.querySelector(".pbf-dialog-backdrop .pbf-dialog-btn-primary") && document.querySelector(".pbf-toast")');
  await clickEl(session, '.pbf-dialog-btn-primary');
  const confirmResult = await session.evaluate('window.__confirmPromise');
  assert(confirmResult === true, 'PBFDialog.confirm resolves true on confirm click');
  record('PBFDialog.confirm + toast render cleanly with Escape/click focus handling');

  // Grant clipboard permission so "Copy Diagnostic Details" can be verified end-to-end
  await session.send('Page.bringToFront');
  await browser.send('Browser.grantPermissions', {
    origin: server.baseUrl,
    permissions: ['clipboardReadWrite', 'clipboardSanitizedWrite']
  });

  session.allowConsoleErrors = true;
  const diagSmoke = await session.evaluate(`(async () => {
    let caught = null;
    try {
      await window.API.request('GET', '/api/nonexistent-browser-probe?token=secret_query', null, { throwOnError: true });
    } catch (err) {
      caught = { status: err.status, code: err.code, requestId: err.requestId };
    }
    const rawLog = sessionStorage.getItem('pbf_diagnostic_log') || '';
    const entries = window.API.getDiagnostics();
    const latest = entries[entries.length - 1] || null;

    const toastEl = window.PBFDialog.toast('Browser smoke error toast', { type: 'error', durationMs: 0 });
    const toastBtn = toastEl ? toastEl.querySelector('.pbf-toast-diag-btn') : null;
    const toastBtnInitial = toastBtn ? toastBtn.textContent.trim() : '';
    const toastOverflowOk = document.documentElement.scrollWidth <= window.innerWidth + 2;

    if (toastBtn) toastBtn.click();
    await new Promise((r) => setTimeout(r, 120));
    const toastBtnAfterCopy = toastBtn ? toastBtn.textContent.trim() : '';
    let copiedClipboard = '';
    try {
      copiedClipboard = await navigator.clipboard.readText();
    } catch (_) {}

    window.__errDialogPromise = window.PBFDialog.error('Browser smoke error dialog');
    const dialogBtn = document.querySelector('.pbf-dialog-diag-btn');
    const dialogBtnInitial = dialogBtn ? dialogBtn.textContent.trim() : '';
    const dialogOverflowOk = document.documentElement.scrollWidth <= window.innerWidth + 2;

    if (dialogBtn) dialogBtn.click();
    await new Promise((r) => setTimeout(r, 120));
    const dialogBtnAfterCopy = dialogBtn ? dialogBtn.textContent.trim() : '';
    const okBtn = document.querySelector('.pbf-dialog-backdrop .pbf-dialog-btn-primary');
    if (okBtn) okBtn.click();
    await window.__errDialogPromise;
    if (toastEl && toastEl.parentNode) toastEl.parentNode.removeChild(toastEl);

    window.API.clearDiagnostics();
    const clearedAfter = window.API.getDiagnostics().length;
    const sessionCleared = sessionStorage.getItem('pbf_diagnostic_log');

    return {
      status: caught && caught.status,
      hasRequestId: Boolean(caught && caught.requestId),
      requestId: caught && caught.requestId,
      code: caught && caught.code,
      latest,
      rawHasSecretQuery: rawLog.includes('secret_query'),
      toastBtnInitial,
      toastBtnAfterCopy,
      dialogBtnInitial,
      dialogBtnAfterCopy,
      copiedClipboard,
      toastOverflowOk,
      dialogOverflowOk,
      clearedAfter,
      sessionCleared
    };
  })()`);
  session.allowConsoleErrors = false;

  assert(diagSmoke && diagSmoke.status === 404, '404 API error probe returns status 404');
  assert(diagSmoke.hasRequestId, '404 API error response carries requestId');
  assert(diagSmoke.code === 'NOT_FOUND', `404 API error code expected NOT_FOUND, got ${diagSmoke.code}`);
  assert(diagSmoke.latest && diagSmoke.latest.route === '/api/nonexistent-browser-probe', 'diagnostic ring buffer strips query string from route');
  assert(!diagSmoke.rawHasSecretQuery, 'sessionStorage diagnostic log strips query PII/tokens');
  assert(diagSmoke.toastBtnInitial.includes('Copy Diagnostic Details'), 'error toast renders Copy Diagnostic Details button');
  assert(diagSmoke.dialogBtnInitial.includes('Copy Diagnostic Details'), 'error dialog renders Copy Diagnostic Details button');
  assert(diagSmoke.toastBtnAfterCopy.includes('Copied'), `toast copy button transitions to copied feedback (got "${diagSmoke.toastBtnAfterCopy}")`);
  assert(diagSmoke.dialogBtnAfterCopy.includes('Copied'), `dialog copy button transitions to copied feedback (got "${diagSmoke.dialogBtnAfterCopy}")`);
  assert(
    diagSmoke.copiedClipboard.includes('NOT_FOUND') && diagSmoke.copiedClipboard.includes(diagSmoke.requestId) && !diagSmoke.copiedClipboard.includes('secret_query'),
    'clipboard receives sanitized diagnostic details with code and requestId'
  );
  assert(diagSmoke.toastOverflowOk && diagSmoke.dialogOverflowOk, 'error toast and dialog render without horizontal overflow');
  assert(diagSmoke.clearedAfter === 0 && diagSmoke.sessionCleared === null, 'clearDiagnostics empties memory and sessionStorage');
  record('Error diagnostics ring buffer + "Copy Diagnostic Details" clipboard copy verified in browser');

  // Dark mode + RTL (Arabic 'ar' & Persian 'fa') desktop, mobile, and mobile drawer checks
  for (const rtlLang of ['ar', 'fa']) {
    // 1. Desktop RTL check (1280x900)
    await session.evaluate(`localStorage.setItem("pickup_theme", "dark"); localStorage.setItem("pickup_lang", "${rtlLang}");`);
    await session.setViewport(1280, 900);
    await session.navigateAndCheck(`${server.baseUrl}/index.html`, `index.html (${rtlLang}/dark/desktop)`, tracker);
    await session.waitFor(`document.documentElement.getAttribute("data-theme") === "dark" && document.documentElement.getAttribute("dir") === "rtl"`);
    const overflowDesktop = await session.evaluate('document.documentElement.scrollWidth <= window.innerWidth');
    assert(overflowDesktop, `desktop index (${rtlLang}/RTL) has zero horizontal overflow`);

    // 2. Mobile RTL check (390x844)
    await session.setViewport(390, 844);
    await session.waitFor('document.documentElement.scrollWidth <= window.innerWidth + 2');
    const overflowMobile = await session.evaluate('document.documentElement.scrollWidth <= window.innerWidth + 2');
    assert(overflowMobile, `mobile index (${rtlLang}/RTL) has zero horizontal overflow`);

    // 3. Mobile menu dropdown RTL check
    const menuToggle = await session.evaluate('Boolean(document.getElementById("nav-menu-toggle"))');
    if (menuToggle) {
      await clickEl(session, '#nav-menu-toggle');
      await session.waitFor('document.getElementById("nav-menu-toggle").getAttribute("aria-expanded") === "true"');
      const overflowDrawer = await session.evaluate('document.documentElement.scrollWidth <= window.innerWidth + 2');
      assert(overflowDrawer, `mobile index (${rtlLang}/RTL) with menu open has zero horizontal overflow`);
      await clickEl(session, '#nav-menu-toggle');
    }
  }
  record('Dark mode + RTL (ar/fa) layout desktop + mobile + mobile-drawer render without horizontal overflow');

  await session.evaluate('localStorage.setItem("pickup_theme", "light"); localStorage.setItem("pickup_lang", "en");');
  await session.setViewport(1280, 900);

  // Render checks for static pages
  await session.navigateAndCheck(`${server.baseUrl}/event.html?id=${server.testEventId}`, 'event.html', tracker);
  await session.waitFor('document.getElementById("event-title") && document.getElementById("event-title").textContent.includes("Baseball")');
  await session.navigateAndCheck(`${server.baseUrl}/gallery.html`, 'gallery.html', tracker);
  await session.waitFor('document.getElementById("photos-albums-container")');
  await session.navigateAndCheck(`${server.baseUrl}/waiver.html`, 'waiver.html', tracker);
  await session.navigateAndCheck(`${server.baseUrl}/about.html`, 'about.html', tracker);
  await session.navigateAndCheck(`${server.baseUrl}/login.html`, 'login.html', tracker);
  record('event.html, gallery.html, waiver.html, about.html, login.html render cleanly');

  // Clubhouse quick-nav + theme modal
  await session.navigateAndCheck(`${server.baseUrl}/clubhouse.html`, 'clubhouse.html', tracker);
  await session.waitFor('document.getElementById("btn-ch-quick-nav")');
  await clickEl(session, '#btn-ch-quick-nav');
  const chMenuLinks = await session.evaluate('Array.from(document.querySelectorAll("#ch-quick-nav-menu a")).map(a => a.getAttribute("href"))');
  assert(Array.isArray(chMenuLinks) && chMenuLinks.includes('/index.html') && chMenuLinks.includes('/gallery.html'), 'Clubhouse dynamic quick-nav exposes /index.html and /gallery.html');
  record('clubhouse.html renders dynamic quick-nav menu linking to Game Calendar & Gallery');

  await session.waitFor('document.getElementById("btn-user-settings") && document.getElementById("btn-user-theme")');
  const headerThemeBtn = await session.evaluate('document.getElementById("btn-header-theme")');
  assert(headerThemeBtn === null, 'Clubhouse stage top bar does not include btn-header-theme');
  await clickEl(session, '#btn-user-settings');
  await session.waitFor('!document.getElementById("ch-user-settings-card").classList.contains("hidden")');
  await clickEl(session, '#btn-user-theme');
  await session.waitFor('!document.getElementById("ch-theme-modal").classList.contains("hidden") && document.querySelector("#ch-theme-picker-body .theme-palette-card[data-color-theme=\\"fenway-red\\"]")');
  await clickEl(session, '#ch-theme-picker-body .theme-mode-tab[data-mode="dark"]');
  await clickEl(session, '#ch-theme-picker-body .theme-palette-card[data-color-theme="fenway-red"]');
  const darkPaletteState = await session.evaluate(`({
    theme: document.documentElement.getAttribute("data-theme"),
    colorTheme: document.documentElement.getAttribute("data-color-theme"),
    storedMode: localStorage.getItem("pickup_theme_mode"),
    storedColor: localStorage.getItem("pickup_color_theme"),
    summaryText: document.getElementById("ch-theme-summary").textContent,
    cardSelected: document.querySelector("#ch-theme-picker-body .theme-palette-card[data-color-theme=\\"fenway-red\\"]").classList.contains("selected"),
    accentVar: getComputedStyle(document.documentElement).getPropertyValue("--ch-accent").trim()
  })`);
  assert(darkPaletteState.theme === 'dark', 'Clubhouse switches to dark mode');
  assert(darkPaletteState.colorTheme === 'fenway-red', 'Clubhouse switches to fenway-red palette');
  assert(darkPaletteState.storedMode === 'dark' && darkPaletteState.storedColor === 'fenway-red', 'Clubhouse persists theme choices to shared localStorage keys');
  assert(darkPaletteState.summaryText.includes('Fenway'), 'Clubhouse theme summary updates with active palette');
  assert(darkPaletteState.cardSelected === true, 'Selected palette card highlights cleanly');
  assert(Boolean(darkPaletteState.accentVar), 'Clubhouse CSS accent variable resolves under fenway-red dark mode');

  await clickEl(session, '#ch-theme-picker-body .theme-mode-tab[data-mode="light"]');
  const lightCheck = await session.evaluate('({ attr: document.documentElement.getAttribute("data-theme"), storedMode: localStorage.getItem("pickup_theme_mode"), storedLegacy: localStorage.getItem("pickup_theme") })');
  assert(lightCheck.attr === null && lightCheck.storedMode === 'light' && lightCheck.storedLegacy === 'light', 'Clubhouse switches cleanly back to light mode');

  await session.evaluate('document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))');
  const themeModalClosed = await session.evaluate('document.getElementById("ch-theme-modal").classList.contains("hidden")');
  assert(themeModalClosed, 'Clubhouse theme modal closes on Escape');

  await clickEl(session, '#btn-user-theme');
  await session.waitFor('!document.getElementById("ch-theme-modal").classList.contains("hidden") && document.querySelector("#ch-theme-picker-body .theme-palette-card[data-color-theme=\\"aurora-cycle\\"]")');
  await clickEl(session, '#ch-theme-picker-body .theme-palette-card[data-color-theme="aurora-cycle"]');
  const auroraLightState = await session.evaluate('({ colorTheme: document.documentElement.getAttribute("data-color-theme"), stageAnim: getComputedStyle(document.querySelector(".ch-stage")).animationName })');
  assert(auroraLightState.colorTheme === 'aurora-cycle', 'Clubhouse switches to aurora-cycle palette');
  assert(auroraLightState.stageAnim === 'pbf-hue-cycle-light', `Aurora Drift applies light hue-cycle animation (got ${auroraLightState.stageAnim})`);
  await clickEl(session, '#ch-theme-picker-body .theme-mode-tab[data-mode="dark"]');
  const auroraDarkAnim = await session.evaluate('getComputedStyle(document.querySelector(".ch-stage")).animationName');
  assert(auroraDarkAnim === 'pbf-hue-cycle-dark', `Aurora Drift applies dark hue-cycle animation in Dark Mode (got ${auroraDarkAnim})`);
  await clickEl(session, '#btn-done-theme-modal');
  await session.evaluate('localStorage.removeItem("pickup_theme_mode"); localStorage.removeItem("pickup_theme"); localStorage.removeItem("pickup_color_theme");');
  record('clubhouse.html theme modal switches Light/Dark mode & MLB market + Aurora Drift palettes cleanly');

  // Verify unified overlay focus controller on clubhouse modals (inert siblings, focus trap, Escape)
  await clickEl(session, '#btn-user-vault');
  await session.waitFor('!document.getElementById("ch-vault-modal").classList.contains("hidden")');
  const vaultInertState = await session.evaluate(`({
    appInert: document.getElementById("clubhouse-app").inert === true,
    activeRole: document.activeElement ? document.activeElement.tagName : ''
  })`);
  assert(vaultInertState.appInert, 'Opening ch-vault-modal sets sibling #clubhouse-app to inert');
  await session.evaluate('document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))');
  await session.waitFor('document.getElementById("ch-vault-modal").classList.contains("hidden")');
  const vaultRestoredState = await session.evaluate(`({
    appInert: document.getElementById("clubhouse-app").inert === true,
    focusRestored: document.activeElement === document.getElementById("btn-user-vault")
  })`);
  assert(!vaultRestoredState.appInert, 'Closing ch-vault-modal clears inert from #clubhouse-app');
  assert(vaultRestoredState.focusRestored, 'Closing ch-vault-modal restores focus to trigger button');
  record('clubhouse.html vault modal verifies unified focus trap, sibling inert, and trigger focus restoration');

  // Clubhouse Mobile Drawers RTL check (sidebar & context drawers in RTL)
  for (const rtlLang of ['ar', 'fa']) {
    await session.evaluate(`localStorage.setItem("pickup_lang", "${rtlLang}");`);
    await session.setViewport(390, 844);
    await session.navigateAndCheck(`${server.baseUrl}/clubhouse.html`, `clubhouse.html (${rtlLang}/mobile)`, tracker);
    await session.waitFor(`document.documentElement.getAttribute("dir") === "rtl"`);

    const chOverflowMobile = await session.evaluate('document.documentElement.scrollWidth <= window.innerWidth + 2');
    assert(chOverflowMobile, `clubhouse mobile (${rtlLang}/RTL) has zero horizontal overflow`);

    // Open sidebar mobile drawer
    const hasSidebarBtn = await session.evaluate('Boolean(document.getElementById("btn-mobile-sidebar"))');
    if (hasSidebarBtn) {
      await clickEl(session, '#btn-mobile-sidebar');
      await session.waitFor('document.querySelector(".ch-sidebar.mobile-open")');
      const overflowSidebar = await session.evaluate('document.documentElement.scrollWidth <= window.innerWidth + 2');
      assert(overflowSidebar, `clubhouse mobile (${rtlLang}/RTL) with sidebar open has zero horizontal overflow`);
      await clickEl(session, '#btn-mobile-sidebar');
    }

    // Open context panel drawer if available
    const hasContextBtn = await session.evaluate('Boolean(document.getElementById("btn-mobile-context"))');
    if (hasContextBtn) {
      await clickEl(session, '#btn-mobile-context');
      await session.waitFor('document.querySelector(".ch-context-panel.mobile-open")');
      const overflowContext = await session.evaluate('document.documentElement.scrollWidth <= window.innerWidth + 2');
      assert(overflowContext, `clubhouse mobile (${rtlLang}/RTL) with context panel open has zero horizontal overflow`);
      await clickEl(session, '#btn-mobile-context');
    }
  }
  await session.evaluate('localStorage.setItem("pickup_lang", "en");');
  await session.setViewport(1280, 900);
  record('clubhouse.html mobile sidebar & context drawers render in RTL (ar/fa) without horizontal overflow');

  // Mobile (390x844) Clubhouse stacked sidebar drawer + theme modal + backdrop real-pointer regression check
  await session.evaluate('localStorage.setItem("pickup_theme", "light");');
  await session.setViewport(390, 844);
  await session.navigateAndCheck(`${server.baseUrl}/clubhouse.html`, 'clubhouse.html (mobile/theme-modal)', tracker);
  await session.waitFor('document.getElementById("btn-mobile-sidebar") && document.getElementById("btn-user-settings")');
  await clickPointer(session, '#btn-mobile-sidebar');
  await session.waitFor('document.getElementById("ch-sidebar").classList.contains("mobile-open")');
  const mobileBackdropInert = await session.evaluate('document.getElementById("ch-mobile-backdrop").inert === true');
  assert(!mobileBackdropInert, 'Mobile drawer keeps #ch-mobile-backdrop non-inert so tap-outside dismisses drawer');

  await clickPointer(session, '#btn-user-settings');
  await session.waitFor('!document.getElementById("ch-user-settings-card").classList.contains("hidden")');
  await clickPointer(session, '#btn-user-theme');
  await session.waitFor('!document.getElementById("ch-theme-modal").classList.contains("hidden") && document.querySelector("#ch-theme-picker-body .theme-palette-card[data-color-theme=\\"aurora-cycle\\"]")');
  const stackedModalInert = await session.evaluate('({ modalInert: document.getElementById("ch-theme-modal").inert === true, appInert: document.getElementById("clubhouse-app").inert === true })');
  assert(!stackedModalInert.modalInert && stackedModalInert.appInert, 'Mobile stacked theme modal is non-inert while #clubhouse-app is inert');

  await clickPointer(session, '#ch-theme-picker-body .theme-palette-card[data-color-theme="aurora-cycle"]');
  await clickPointer(session, '#btn-done-theme-modal');
  await session.waitFor('document.getElementById("ch-theme-modal").classList.contains("hidden")');
  const afterMobileTheme = await session.evaluate('({ colorTheme: document.documentElement.getAttribute("data-color-theme"), appInert: document.getElementById("clubhouse-app").inert === true, sidebarOpen: document.getElementById("ch-sidebar").classList.contains("mobile-open") })');
  assert(afterMobileTheme.colorTheme === 'aurora-cycle', 'Real pointer click inside mobile theme modal selects aurora-cycle');
  assert(!afterMobileTheme.appInert && afterMobileTheme.sidebarOpen, 'Closing mobile theme modal restores app interactivity while sidebar drawer remains open');

  await clickCoords(session, 375, 420);
  await session.waitFor('!document.getElementById("ch-sidebar").classList.contains("mobile-open")');
  const afterBackdropTap = await session.evaluate('document.getElementById("main-content").inert === true');
  assert(!afterBackdropTap, 'Real pointer click on mobile backdrop dismisses drawer and clears inert on stage');
  await session.evaluate('localStorage.removeItem("pickup_theme_mode"); localStorage.removeItem("pickup_theme"); localStorage.removeItem("pickup_color_theme");');
  await session.setViewport(1280, 900);
  record('clubhouse.html mobile stacked sidebar drawer + theme modal remain responsive to real pointer events');
}

/**
 * 2. Visitor Event RSVP Submission, Edit & Cancellation via Real UI Controls
 */
async function runVisitorRsvpJourney(browser, server, tracker, record) {
  const session = await browser.createIsolatedContext();
  try {
    await session.navigateAndCheck(`${server.baseUrl}/event.html?id=${server.testEventId}`, 'event.html (visitor RSVP)', tracker);
    await session.waitFor('document.getElementById("rsvp-form") && document.getElementById("rsvp-name") && document.querySelector("#rsvp-duties-list input[name=\\"duty_id\\"]")');

    // Create Visitor RSVP (2 players, 1 duty, shared gear)
    await fillInput(session, '#rsvp-name', 'Alex Visitor');
    await fillInput(session, '#rsvp-email', 'visitor@example.com');
    await clickEl(session, '#players-inc-btn');
    const playersAfterInc = await session.evaluate('document.getElementById("rsvp-players-count").value');
    assert(playersAfterInc === '2', `Expected players stepper to reach 2, got ${playersAfterInc}`);

    await session.evaluate(`(() => {
      const cb = document.querySelector('#rsvp-duties-list input[name="duty_id"]:not(:disabled)');
      if (!cb) throw new Error('No enabled duty checkbox found');
      cb.click();
      const details = document.getElementById('rsvp-optional-details');
      if (details) details.open = true;
    })()`);
    await fillInput(session, '#rsvp-gear', '2 wood bats');
    await clickEl(session, '#rsvp-submit-btn');

    await session.waitFor('document.querySelector("#rsvp-alert .alert-success") && document.getElementById("rsvp-cancel-btn").style.display !== "none" && !document.getElementById("rsvp-submit-btn").disabled');
    const createdUiState = await session.evaluate(`({
      playersCount: document.getElementById("rsvp-players-count").value,
      gear: document.getElementById("rsvp-gear").value,
      submitText: document.getElementById("rsvp-submit-btn").textContent.trim(),
      badgeText: document.getElementById("rsvp-badge-container").textContent.trim(),
      alertText: document.querySelector("#rsvp-alert .alert-success").textContent.trim()
    })`);
    assert(createdUiState.playersCount === '2' && createdUiState.gear === '2 wood bats', 'Visitor RSVP confirmation form retains submitted headcount and gear');
    assert(createdUiState.submitText.includes('Update') && createdUiState.badgeText.length > 0 && createdUiState.alertText.length > 0, 'Visitor RSVP confirmation UI switches to Update mode with attending badge and success alert');

    const dbRowCreated = server.baseballDb.prepare(
      'SELECT status, players_count, gear_bringing FROM attendees WHERE event_id = ? AND email = ?'
    ).get(server.testEventId, 'visitor@example.com');
    assert(dbRowCreated && dbRowCreated.status === 'attending' && dbRowCreated.players_count === 2 && dbRowCreated.gear_bringing === '2 wood bats', 'DB persisted Visitor RSVP creation');
    record('event.html Visitor RSVP submission with stepper, task checkbox, and gear succeeds');

    // Edit Visitor RSVP (decrement players to 1, update gear)
    await clickEl(session, '#players-dec-btn');
    await fillInput(session, '#rsvp-gear', '3 baseballs');
    const submitLabelEdit = await session.evaluate('document.getElementById("rsvp-submit-btn").textContent.trim()');
    assert(submitLabelEdit.includes('Update'), `Expected Update RSVP button label, got "${submitLabelEdit}"`);
    await session.evaluate('document.getElementById("rsvp-alert").innerHTML = ""');
    await clickEl(session, '#rsvp-submit-btn');

    await session.waitFor('document.querySelector("#rsvp-alert .alert-success") && !document.getElementById("rsvp-submit-btn").disabled && document.getElementById("rsvp-players-count").value === "1" && document.getElementById("rsvp-gear").value === "3 baseballs"');
    const dbRowEdited = server.baseballDb.prepare(
      'SELECT status, players_count, gear_bringing FROM attendees WHERE event_id = ? AND email = ?'
    ).get(server.testEventId, 'visitor@example.com');
    assert(dbRowEdited && dbRowEdited.players_count === 1 && dbRowEdited.gear_bringing === '3 baseballs', 'DB persisted Visitor RSVP edit');
    record('event.html Visitor RSVP edit updates headcount and shared gear via UI');

    // Cancel Visitor RSVP ("Can't Make It")
    await clickEl(session, '#rsvp-cancel-btn');
    await session.waitFor('document.querySelector("#rsvp-alert .alert-info") && document.getElementById("rsvp-cancel-btn").style.display === "none"');
    const dbRowCancelled = server.baseballDb.prepare(
      'SELECT status, players_count FROM attendees WHERE event_id = ? AND email = ?'
    ).get(server.testEventId, 'visitor@example.com');
    assert(dbRowCancelled && dbRowCancelled.status === 'declined' && dbRowCancelled.players_count === 0, 'DB persisted Visitor RSVP cancellation');
    record('event.html Visitor RSVP cancellation updates status to declined');
  } finally {
    await browser.disposeSessionContext(session, 'Visitor RSVP Journey', tracker);
  }
}

/**
 * 3. Member Email/Code Authentication (login.html) + Liability Waiver Signing (waiver.html)
 */
async function runMemberLoginAndWaiverJourney(browser, server, tracker, record) {
  const session = await browser.createIsolatedContext();
  try {
    // Login Flow
    await session.navigateAndCheck(`${server.baseUrl}/login.html`, 'login.html (member sign-in)', tracker);
    await session.waitFor('document.getElementById("step-request-form") && document.getElementById("step-request-form").dataset.loginReady === "1" && document.getElementById("player-email")');

    await fillInput(session, '#player-email', 'player@pickupbaseball.org');
    await clickEl(session, '#send-code-btn');
    await session.waitFor('document.getElementById("step-verify-form").style.display !== "none"');

    const authRow = server.baseballDb.prepare(
      'SELECT code FROM auth_codes WHERE email = ? AND used_at IS NULL ORDER BY id DESC LIMIT 1'
    ).get('player@pickupbaseball.org');
    assert(authRow && /^\d{6}$/.test(String(authRow.code)), 'Test harness issued 6-digit auth code in auth_codes');

    await fillInput(session, '#auth-code', String(authRow.code));
    await clickEl(session, '#verify-code-btn');
    await session.waitFor('window.location.pathname.endsWith("/index.html")', 10000);
    await session.waitFor('document.readyState === "complete" && window.API && window.API.currentUser && window.API.currentUser.email === "player@pickupbaseball.org"');
    record('login.html 6-digit email code sign-in flow authenticates Member and redirects cleanly');

    // Waiver Signing Flow (reusing the authenticated Member session)
    await session.navigateAndCheck(`${server.baseUrl}/waiver.html`, 'waiver.html (member signing)', tracker);
    await session.waitFor('document.getElementById("waiver-sign-form") && document.getElementById("waiver-sign-form").style.display !== "none"');

    // Switch language to Spanish (es) to verify localized waiver rendering & collapsible English original
    await session.evaluate(`(async () => {
      await window.API.setLang('es');
    })()`);
    await session.waitFor('document.getElementById("waiver-english-original-details") && document.getElementById("waiver-english-original-details").style.display !== "none"');
    const noticeVisible = await session.evaluate('document.getElementById("waiver-controlling-notice-banner").style.display !== "none"');
    assert(noticeVisible, 'Non-English locale displays controlling-English notice banner');

    await fillInput(session, '#waiver-printed-name', 'Charlie Player');
    const canvasBox = await session.evaluate(`(() => {
      const c = document.getElementById('waiver-sig-canvas');
      if (!c) return null;
      c.scrollIntoView({ block: 'center' });
      const r = c.getBoundingClientRect();
      return { x: r.left, y: r.top, w: r.width, h: r.height };
    })()`);
    assert(canvasBox && canvasBox.w > 0 && canvasBox.h > 0, 'Waiver signature canvas has non-zero layout box');

    const startX = Math.round(canvasBox.x + canvasBox.w * 0.2);
    const startY = Math.round(canvasBox.y + canvasBox.h * 0.55);
    const midX = Math.round(canvasBox.x + canvasBox.w * 0.45);
    const midY = Math.round(canvasBox.y + canvasBox.h * 0.35);
    const endX = Math.round(canvasBox.x + canvasBox.w * 0.7);
    const endY = Math.round(canvasBox.y + canvasBox.h * 0.55);

    await session.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: startX, y: startY, button: 'left', clickCount: 1 });
    await session.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: midX, y: midY, button: 'left' });
    await session.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: endX, y: endY, button: 'left' });
    await session.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: endX, y: endY, button: 'left', clickCount: 1 });

    await session.evaluate(`(() => {
      const ageCb = document.getElementById('waiver-age-attestation');
      if (!ageCb) throw new Error('Missing 18+ age attestation checkbox');
      ageCb.checked = true;
      ageCb.dispatchEvent(new Event('change', { bubbles: true }));
      const cb = document.getElementById('waiver-consent-checkbox');
      if (!cb) throw new Error('Missing consent checkbox');
      cb.checked = true;
      cb.dispatchEvent(new Event('change', { bubbles: true }));
    })()`);

    await clickEl(session, '#btn-submit-waiver');
    await session.waitFor('document.querySelector("#waiver-alert .alert-success") && document.getElementById("waiver-status-banner").textContent.includes("Exención digital firmada")', 10000);

    const waiverRow = server.baseballDb.prepare(
      'SELECT printed_name, signature_type, document_sha256, certificate_id, waiver_locale FROM waivers WHERE user_id = ? ORDER BY id DESC LIMIT 1'
    ).get(server.playerUser.id);
    assert(
      waiverRow && waiverRow.printed_name === 'Charlie Player' && waiverRow.signature_type === 'drawn' && Boolean(waiverRow.document_sha256) && Boolean(waiverRow.certificate_id),
      'Signed digital waiver with SHA-256 provenance persisted to database'
    );
    assert(waiverRow.waiver_locale === 'es', 'Signed waiver seals waiver_locale onto waivers table');

    // Restore language to English
    await session.evaluate(`(async () => {
      await window.API.setLang('en');
    })()`);

    record('waiver.html localized rendering + canvas signature drawing + ESIGN consent + SHA-256 sealing succeeds');

    await session.navigateAndCheck(`${server.baseUrl}/profile.html`, 'profile.html (history panel)', tracker);
    await session.waitFor('document.getElementById("profile-history-panel")', 10000);
    await session.evaluate('document.getElementById("profile-history-panel").open = true');
    await session.waitFor('document.getElementById("history-counts") && document.getElementById("history-counts").textContent.includes("Events attended")', 10000);
    record('profile.html lazy-loads private My Attendance & Milestones panel');
  } finally {
    await browser.disposeSessionContext(session, 'Member Login & Waiver Journey', tracker);
  }
}

/**
 * 4. Admin Event + Volunteer Task Creation via UI (admin.html)
 */
async function runAdminEventAndTaskJourney(browser, server, tracker, record) {
  const session = await browser.createIsolatedContext();
  try {
    await session.setCookie(server.adminCookie, server.baseUrl);
    await session.navigateAndCheck(`${server.baseUrl}/admin.html`, 'admin.html', tracker);
    await session.waitFor('(document.getElementById("main-content") || document.getElementById("admin-main-container")).style.display === "block" && Boolean(document.getElementById("btn-add-task-row"))');

    // 4.0 Admin Setup Health checklist card rendering & dismissal persistence (#63)
    await session.waitFor('document.getElementById("admin-setup-health-card") && document.getElementById("admin-setup-health-card").style.display === "block" && document.querySelectorAll("#admin-setup-health-list .setup-health-item").length >= 4', 10000);
    await session.waitFor('document.getElementById("btn-dismiss-setup-health") && document.getElementById("btn-dismiss-setup-health").dataset.boundSetupHealthDismiss === "1"', 5000);
    await clickEl(session, '#btn-dismiss-setup-health');
    await session.waitFor(
      'document.getElementById("admin-setup-health-card").style.display === "none" && localStorage.getItem("pbf_setup_health_dismissed") === "1"',
      5000
    );
    await session.navigateAndCheck(`${server.baseUrl}/admin.html`, 'admin.html (after setup-health dismiss)', tracker);
    await session.waitFor('(document.getElementById("main-content") || document.getElementById("admin-main-container")).style.display === "block" && Boolean(document.getElementById("btn-add-task-row"))');
    const setupHealthStillHidden = await session.evaluate('document.getElementById("admin-setup-health-card").style.display === "none"');
    assert(setupHealthStillHidden, 'Admin Setup Health card stays hidden across page reload after dismissal');
    record('admin.html Setup Health checklist card renders and persists dismissal');

    await fillInput(session, '#event-title-input', 'Browser Smoke Sandlot Event');
    await fillInput(session, '#event-location-input', 'Bushrod Park Field 2');
    await fillInput(session, '#event-desc-input', 'Automated CDP browser smoke verification event');

    const initialRowCount = await session.evaluate('document.querySelectorAll("#task-builder-list .editable-task-row").length');
    await clickEl(session, '#btn-add-task-row');
    await session.waitFor(`document.querySelectorAll("#task-builder-list .editable-task-row").length === ${initialRowCount + 1}`);

    await session.evaluate(`(() => {
      const rows = document.querySelectorAll('#task-builder-list .editable-task-row');
      const last = rows[rows.length - 1];
      const titleInput = last.querySelector('.editable-task-title');
      const descInput = last.querySelector('.editable-task-desc');
      const slotsInput = last.querySelector('.editable-task-slots');
      titleInput.value = 'Scorekeeper';
      titleInput.dispatchEvent(new Event('input', { bubbles: true }));
      descInput.value = 'Track innings and lineup runs';
      descInput.dispatchEvent(new Event('input', { bubbles: true }));
      slotsInput.value = '1';
      slotsInput.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);

    await clickEl(session, '#create-event-btn');
    await session.waitFor('window.location.pathname.endsWith("/event.html") && window.location.search.includes("id=")', 10000);
    await session.waitFor('document.getElementById("event-title") && document.getElementById("event-title").textContent.includes("Browser Smoke Sandlot Event")');

    const dutiesText = await session.evaluate('document.getElementById("rsvp-duties-list").textContent');
    assert(dutiesText.includes('Scorekeeper'), 'Custom Volunteer Task "Scorekeeper" rendered on newly created Event page');
    record('admin.html Event + custom Volunteer Task creation redirects and renders on event.html');

    // 4.1 Native Share Event and Organizer Invite Link controls smoke check (#59)
    const shareBtnFound = await session.evaluate('Boolean(document.getElementById("event-share-btn"))');
    assert(shareBtnFound, 'event.html renders native Share Event button in header');

    await session.evaluate('try { Object.defineProperty(navigator, "share", { value: undefined, configurable: true, writable: true }); } catch (_) {}');
    await clickEl(session, '#event-share-btn');
    await session.waitFor('Boolean(document.querySelector(".pbf-toast"))', 5000);
    const toastShown = await session.evaluate('Boolean(document.querySelector(".pbf-toast"))');
    assert(toastShown, 'Clicking Share Event button triggers toast confirmation or clipboard copy');
    record('event.html native Share Event button interacts cleanly');
  } finally {
    await browser.disposeSessionContext(session, 'Admin Event & Task Journey', tracker);
  }
}

/**
 * 5. Two-Context Clubhouse E2EE Passphrase Unlock/Restore, Encrypted DM & Mocked WebRTC Voice UI
 */
async function runTwoContextClubhouseE2eeAndWebRtcSmoke(browser, server, tracker, record) {
  const ctxA = await browser.createIsolatedContext(WEBRTC_MOCK_PRELOAD_SCRIPT);
  const ctxB = await browser.createIsolatedContext(WEBRTC_MOCK_PRELOAD_SCRIPT);

  try {
    await ctxA.setCookie(server.adminCookie, server.baseUrl);
    await ctxB.setCookie(server.orgCookie, server.baseUrl);

    await ctxA.navigateAndCheck(`${server.baseUrl}/clubhouse.html`, 'clubhouse.html (Context A)', tracker);
    await ctxB.navigateAndCheck(`${server.baseUrl}/clubhouse.html`, 'clubhouse.html (Context B)', tracker);

    await ctxA.waitFor('window.ClubhouseStore && window.ClubhouseStore.state.user && document.getElementById("ch-current-user-name").textContent.includes("Alice")');
    await ctxB.waitFor('window.ClubhouseStore && window.ClubhouseStore.state.user && document.getElementById("ch-current-user-name").textContent.includes("Bob")');

    // Step 5a: Enroll E2EE Identity Keys in Context A and Context B
    await clickEl(ctxA, '#btn-user-vault');
    await fillInput(ctxA, '#ch-vault-passphrase', 'alice-vault-pass-2026');
    await clickEl(ctxA, '#btn-enroll-keys');
    await ctxA.waitFor('document.getElementById("ch-vault-status-msg").textContent.includes("enrolled") && !document.getElementById("ch-vault-own-fp").classList.contains("hidden")', 12000);
    await clickEl(ctxA, '#btn-close-vault-modal');

    await clickEl(ctxB, '#btn-user-vault');
    await fillInput(ctxB, '#ch-vault-passphrase', 'bob-vault-pass-2026');
    await clickEl(ctxB, '#btn-enroll-keys');
    await ctxB.waitFor('document.getElementById("ch-vault-status-msg").textContent.includes("enrolled") && !document.getElementById("ch-vault-own-fp").classList.contains("hidden")', 12000);
    await clickEl(ctxB, '#btn-close-vault-modal');

    // Step 5b: Clear local IndexedDB in Context B, reload, and unlock via passphrase Restore Vault
    await ctxB.evaluate(`(async () => {
      await new Promise((resolve) => {
        const req = indexedDB.deleteDatabase('pickup_clubhouse_crypto');
        req.onsuccess = resolve;
        req.onerror = resolve;
        req.onblocked = resolve;
      });
    })()`);
    await ctxB.navigateAndCheck(`${server.baseUrl}/clubhouse.html`, 'clubhouse.html (Context B vault unlock)', tracker);
    await ctxB.waitFor('window.ClubhouseStore && window.ClubhouseStore.state.user && document.getElementById("ch-current-user-name").textContent.includes("Bob")');
    await clickEl(ctxB, '#btn-user-vault');
    await fillInput(ctxB, '#ch-vault-passphrase', 'bob-vault-pass-2026');
    await clickEl(ctxB, '#btn-restore-keys');
    await ctxB.waitFor('document.getElementById("ch-vault-status-msg").textContent.includes("restored") && !document.getElementById("ch-vault-own-fp").classList.contains("hidden")', 12000);
    await clickEl(ctxB, '#btn-close-vault-modal');
    record('Two isolated Clubhouse contexts enroll E2EE keys and unlock/restore from passphrase vault');

    // Step 5c: Alice opens DM with Bob, verifies safety number modal, and sends E2EE DM
    await clickEl(ctxA, '#tab-btn-members');
    await ctxA.waitFor(`document.querySelector('#ch-members-directory button[data-dm-uid="${server.orgUser.id}"]')`);
    await clickEl(ctxA, `#ch-members-directory button[data-dm-uid="${server.orgUser.id}"]`);
    await ctxA.waitFor('document.getElementById("ch-active-e2ee-badge").textContent.includes("End-to-End Encrypted") && document.getElementById("ch-dm-e2ee-banner").classList.contains("hidden")', 10000);

    await clickEl(ctxA, '#btn-dm-verify-key');
    await ctxA.waitFor('!document.getElementById("ch-verify-modal").classList.contains("hidden") && document.getElementById("ch-verify-safety-number").textContent.trim().length > 20');
    await clickEl(ctxA, '#btn-done-verify-modal');

    const alicePlaintext = 'Meet at Bushrod Field 1 at 11:30 for BP!';
    await fillInput(ctxA, '#ch-composer-input', alicePlaintext);
    await ctxA.evaluate('document.getElementById("ch-composer-form").dispatchEvent(new Event("submit", { cancelable: true }))');
    await ctxA.waitFor(`document.getElementById("ch-message-stream").textContent.includes(${JSON.stringify(alicePlaintext)})`, 10000);

    // Confirm server DB only stores ciphertext, not plaintext
    const dmChId = await ctxA.evaluate('window.ClubhouseStore.state.channels.find(c => c.channel_type === "dm").id');
    const dbMsg = server.chatDb.prepare(
      'SELECT content, iv, key_epoch FROM messages WHERE channel_id = ? ORDER BY id DESC LIMIT 1'
    ).get(dmChId);
    assert(dbMsg && Boolean(dbMsg.iv) && dbMsg.key_epoch >= 1, 'Server CHAT_DB stores DM message as encrypted with IV and key_epoch');
    assert(!String(dbMsg.content).includes('Bushrod Field 1'), 'Server CHAT_DB never stores plaintext DM content');

    // Bob refreshes channel bootstrap (discovers new DM), opens the DM channel, decrypts Alice's message, and sends encrypted reply
    await ctxB.evaluate('window.ClubhouseStore.bootstrap()');
    await ctxB.waitFor('document.querySelector("#ch-channel-list .ch-channel-item[data-channel-type=\\"dm\\"]")', 10000);
    await clickEl(ctxB, '#ch-channel-list .ch-channel-item[data-channel-type="dm"]');
    await ctxB.waitFor(`document.getElementById("ch-message-stream").textContent.includes(${JSON.stringify(alicePlaintext)})`, 10000);

    const bobReply = 'Copy that Alice — bringing the wood bats!';
    await fillInput(ctxB, '#ch-composer-input', bobReply);
    await ctxB.evaluate('document.getElementById("ch-composer-form").dispatchEvent(new Event("submit", { cancelable: true }))');
    await ctxB.waitFor(`document.getElementById("ch-message-stream").textContent.includes(${JSON.stringify(bobReply)})`, 10000);

    await ctxA.evaluate('window.ClubhouseStore.pollDeltaSync()');
    await ctxA.waitFor(`document.getElementById("ch-message-stream").textContent.includes(${JSON.stringify(bobReply)})`, 10000);
    record('Two-context E2EE DM send, ciphertext-at-rest verification, and bidirectional decrypt pass');

    // Step 5c-rx: Hover floating message actions + scalable emoji drawer + count >= 2 display
    const aliceMsgId = await ctxA.evaluate(`(() => {
      const cards = Array.from(document.querySelectorAll('#ch-message-stream article.ch-msg-card[data-msg-id]'));
      const card = cards.find((c) => c.textContent && c.textContent.includes(${JSON.stringify(alicePlaintext)}));
      return card ? card.getAttribute('data-msg-id') : null;
    })()`);
    assert(Boolean(aliceMsgId), 'Found Alice DM message card for emoji reaction checks');

    const msgCardSel = `article[data-msg-id="${aliceMsgId}"]`;
    const preReactionState = await ctxA.evaluate(`(() => {
      const card = document.querySelector(${JSON.stringify(msgCardSel)});
      if (!card) return null;
      const row = card.querySelector('.ch-msg-Reactions-row');
      const actions = card.querySelector('.ch-msg-actions');
      return {
        hasReactionsRow: Boolean(row),
        hasActionsBar: Boolean(actions),
        hasToggle: Boolean(actions && actions.querySelector('.ch-rx-toggle')),
        hasThreadAction: Boolean(actions && actions.querySelector('[data-thread-msg]')),
        actionsOpacity: actions ? getComputedStyle(actions).opacity : null
      };
    })()`);
    assert(preReactionState && !preReactionState.hasReactionsRow, 'Message with zero reactions/replies omits bottom reactions row');
    assert(preReactionState.hasActionsBar && preReactionState.hasToggle && preReactionState.hasThreadAction, 'Hover action toolbar contains emoji drawer toggle and thread reply button');
    assert(preReactionState.actionsOpacity === '0', `Floating action toolbar is hidden until hover/focus/open (got opacity ${preReactionState.actionsOpacity})`);

    await ctxA.evaluate(`document.querySelector(${JSON.stringify(msgCardSel + ' .ch-rx-toggle')}).click()`);
    await ctxA.waitFor(`document.getElementById("ch-rx-popover") && document.getElementById("ch-rx-popover").classList.contains("open") && getComputedStyle(document.querySelector(${JSON.stringify(msgCardSel + ' .ch-msg-actions')})).opacity === "1"`);
    const drawerInitialStats = await ctxA.evaluate(`({
      cardRxOpen: document.querySelector(${JSON.stringify(msgCardSel)}).classList.contains('rx-open'),
      tabs: document.querySelectorAll('#ch-rx-popover .ch-rx-tab').length,
      choices: document.querySelectorAll('#ch-rx-popover .ch-rx-choice').length
    })`);
    assert(drawerInitialStats.cardRxOpen, 'Message card keeps floating actions visible with .rx-open while emoji drawer is open');
    assert(drawerInitialStats.tabs >= 5, `Scalable emoji drawer renders category tabs (got ${drawerInitialStats.tabs})`);
    assert(drawerInitialStats.choices >= 40, `Scalable emoji drawer renders >= 40 emoji choices (got ${drawerInitialStats.choices})`);

    await fillInput(ctxA, '#ch-rx-search', 'baseball');
    const filteredDrawerStats = await ctxA.evaluate(`({
      choices: document.querySelectorAll('#ch-rx-popover .ch-rx-choice').length,
      hasBaseball: Boolean(document.querySelector('#ch-rx-popover [data-rx-pick="⚾"]'))
    })`);
    assert(filteredDrawerStats.choices >= 1 && filteredDrawerStats.choices <= 5 && filteredDrawerStats.hasBaseball, 'Emoji drawer live search filters cleanly to matching subset including ⚾');

    await clickEl(ctxA, '#ch-rx-popover [data-rx-pick="⚾"]');
    await ctxA.waitFor(`document.getElementById("ch-rx-popover").classList.contains("hidden") && Boolean(document.querySelector(${JSON.stringify(msgCardSel + ' .ch-reaction-pill[data-rx-emoji="⚾"]')}))`);
    const singleRxRowState = await ctxA.evaluate(`(() => {
      const card = document.querySelector(${JSON.stringify(msgCardSel)});
      const row = card ? card.querySelector('.ch-msg-Reactions-row') : null;
      const pill = row ? row.querySelector('.ch-reaction-pill[data-rx-emoji="⚾"]') : null;
      const actions = card ? card.querySelector('.ch-msg-actions') : null;
      return {
        hasReactionsRow: Boolean(row),
        hasCountBadge: Boolean(pill && pill.querySelector('.ch-rx-count')),
        cardRxOpen: Boolean(card && card.classList.contains('rx-open')),
        actionsOpacity: actions ? getComputedStyle(actions).opacity : null
      };
    })()`);
    assert(singleRxRowState.hasReactionsRow && !singleRxRowState.hasCountBadge, 'Single reaction (count === 1) renders bottom pill without count label');
    assert(!singleRxRowState.cardRxOpen && singleRxRowState.actionsOpacity === '0', 'Floating action toolbar returns to hidden after reaction selection');

    await ctxB.evaluate('window.ClubhouseStore.pollDeltaSync()');
    await ctxB.waitFor(`Boolean(document.querySelector(${JSON.stringify(msgCardSel + ' .ch-reaction-pill[data-rx-emoji="⚾"]')}))`, 10000);
    const ctxBPreCountBadge = await ctxB.evaluate(`Boolean(document.querySelector(${JSON.stringify(msgCardSel + ' .ch-reaction-pill[data-rx-emoji="⚾"] .ch-rx-count')}))`);
    assert(!ctxBPreCountBadge, 'Peer context also hides count label when reaction count is 1');

    await clickEl(ctxB, `${msgCardSel} .ch-reaction-pill[data-rx-emoji="⚾"]`);
    await ctxB.waitFor(`Boolean(document.querySelector(${JSON.stringify(msgCardSel + ' .ch-reaction-pill[data-rx-emoji="⚾"] .ch-rx-count')}))`, 10000);
    const duplicateRxCountText = await ctxB.evaluate(`document.querySelector(${JSON.stringify(msgCardSel + ' .ch-reaction-pill[data-rx-emoji="⚾"] .ch-rx-count')}).textContent.trim()`);
    assert(duplicateRxCountText === '2', `Duplicate reaction shows counter "2" (got "${duplicateRxCountText}")`);
    record('Clubhouse hover action toolbar + scalable emoji drawer hide clutter until hover and hide count until >= 2');

    // Step 5c-mention: @ trigger button, scoped DM autocomplete, Enter insertion, pill highlight, mention_user_ids & thread input
    await clickEl(ctxA, '#btn-mention-member');
    await ctxA.waitFor('document.getElementById("ch-mention-menu") && !document.getElementById("ch-mention-menu").classList.contains("hidden") && document.querySelectorAll("#ch-mention-menu .ch-mention-item").length >= 1');
    const dmMentionNames = await ctxA.evaluate('Array.from(document.querySelectorAll("#ch-mention-menu .ch-mention-name")).map(el => el.textContent.trim())');
    assert(dmMentionNames.length === 1 && dmMentionNames[0].includes('Bob'), `DM mention menu scopes cleanly to DM peer Bob (got ${JSON.stringify(dmMentionNames)})`);
    await ctxA.evaluate(`(() => {
      const inp = document.getElementById('ch-composer-input');
      inp.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    })()`);
    await ctxA.waitFor('document.getElementById("ch-mention-menu").classList.contains("hidden")');
    const mentionResolution = await ctxA.evaluate(`(() => {
      const val = document.getElementById('ch-composer-input').value;
      const extracted = window.ClubhouseStore.extractMentions(val);
      return { val, ids: extracted.ids };
    })()`);
    assert(mentionResolution.val.includes('@') && mentionResolution.val.endsWith(' '), `Enter inserts @mention into composer without premature submit (got "${mentionResolution.val}")`);
    assert(mentionResolution.ids.includes(server.orgUser.id) && !mentionResolution.ids.includes(server.adminUser.id), 'extractMentions resolves peer user id and excludes self');

    await ctxA.evaluate('document.getElementById("ch-composer-form").dispatchEvent(new Event("submit", { cancelable: true }))');
    await ctxA.waitFor('Boolean(document.querySelector("#ch-message-stream .ch-mention-pill"))', 10000);

    await clickEl(ctxA, `${msgCardSel} [data-thread-msg]`);
    await ctxA.waitFor('document.getElementById("ch-thread-input") && document.getElementById("tab-panel-thread").style.display !== "none"');
    await fillInput(ctxA, '#ch-thread-input', 'Ping @');
    await ctxA.waitFor('document.getElementById("ch-mention-menu") && !document.getElementById("ch-mention-menu").classList.contains("hidden") && document.querySelectorAll("#ch-mention-menu .ch-mention-item").length >= 1');
    await ctxA.evaluate(`(() => {
      const tinp = document.getElementById('ch-thread-input');
      tinp.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    })()`);
    await ctxA.waitFor('document.getElementById("ch-mention-menu").classList.contains("hidden")');
    const threadMentionVal = await ctxA.evaluate('document.getElementById("ch-thread-input").value');
    assert(threadMentionVal.startsWith('Ping @') && threadMentionVal.endsWith(' '), `Thread composer @ autocomplete inserts mention cleanly (got "${threadMentionVal}")`);
    await clickEl(ctxA, '#btn-close-thread');
    record('Clubhouse @ mention autocomplete works across composer & thread inputs, @ button, scopes DM peers, and resolves push ids');

    // Step 5d: Mocked WebRTC Voice Lounge & Signaling UI Transitions
    await clickEl(ctxA, '#ch-channel-list .ch-channel-item[data-channel-type="voice"]');
    await ctxA.waitFor(`!document.getElementById("ch-media-stage").classList.contains("hidden") && document.getElementById("rtc-tile-${server.adminUser.id}")`);

    await clickEl(ctxB, '#ch-channel-list .ch-channel-item[data-channel-type="voice"]');
    await ctxB.waitFor(`!document.getElementById("ch-media-stage").classList.contains("hidden") && document.getElementById("rtc-tile-${server.adminUser.id}") && document.getElementById("rtc-tile-${server.orgUser.id}")`);
    await ctxB.waitFor('window.__rtcMockInstances.length >= 1 && window.__rtcMockInstances[0].localDescription && window.__rtcMockInstances[0].localDescription.type === "offer"');

    // Alice polls delta sync -> processes Bob's offer -> sends answer -> receives remote track
    await ctxA.evaluate('window.ClubhouseStore.pollDeltaSync()');
    await ctxA.waitFor('window.__rtcMockInstances.length >= 1 && window.__rtcMockInstances[0].remoteDescription && window.__rtcMockInstances[0].remoteDescription.type === "offer" && window.__rtcMockInstances[0].localDescription && window.__rtcMockInstances[0].localDescription.type === "answer"');
    await ctxA.waitFor(`document.getElementById("rtc-video-${server.orgUser.id}") && document.getElementById("rtc-video-${server.orgUser.id}").style.display === "block"`);

    // Bob polls delta sync -> receives Alice's answer -> signalingState returns to stable
    await ctxB.evaluate('window.ClubhouseStore.pollDeltaSync()');
    await ctxB.waitFor('window.__rtcMockInstances[0].remoteDescription && window.__rtcMockInstances[0].remoteDescription.type === "answer" && window.__rtcMockInstances[0].signalingState === "stable"');

    // Verify mute, deafen, screen-share, and leave UI state transitions on Context A
    await clickEl(ctxA, '#btn-voice-mute');
    const muteOk = await ctxA.evaluate(`(() => {
      const btn = document.getElementById('btn-voice-mute');
      const tracks = window.ClubhouseRTC.state.localAudioStream.getAudioTracks();
      return btn.classList.contains('active-danger') && window.ClubhouseRTC.state.muted === true && tracks[0].enabled === false;
    })()`);
    assert(muteOk, 'Voice mute button toggles active-danger class, state.muted, and disables audio track');

    await clickEl(ctxA, '#btn-voice-deafen');
    const deafenOk = await ctxA.evaluate('document.getElementById("btn-voice-deafen").classList.contains("active-danger") && window.ClubhouseRTC.state.deafened === true');
    assert(deafenOk, 'Voice deafen button toggles active-danger class and state.deafened');

    await clickEl(ctxA, '#btn-voice-screen');
    await ctxA.waitFor('window.ClubhouseRTC.state.screenSharing === true');

    await clickEl(ctxA, '#btn-voice-leave');
    await ctxA.waitFor('window.ClubhouseRTC.state.activeChannelId === null && document.getElementById("ch-media-stage").classList.contains("hidden") && window.__rtcMockInstances[0].closed === true');

    await clickEl(ctxB, '#btn-voice-leave');
    await ctxB.waitFor('window.ClubhouseRTC.state.activeChannelId === null && document.getElementById("ch-media-stage").classList.contains("hidden")');
    record('Two-context mocked WebRTC offer/answer/ICE signaling & voice control UI transitions pass');
  } finally {
    await browser.disposeSessionContext(ctxA, 'Clubhouse E2EE/RTC Context A', tracker);
    await browser.disposeSessionContext(ctxB, 'Clubhouse E2EE/RTC Context B', tracker);
  }
}

/**
 * 6. Service Worker Registration, Precache Verification, and CDP Offline Emulation
 */
async function runServiceWorkerAndOfflineSmoke(browser, defaultSession, server, tracker, record) {
  await defaultSession.navigateAndCheck(`${server.baseUrl}/index.html`, 'index.html (SW registration)', tracker);

  // Wait for /sw.js registration, activation, and active controller claim
  await defaultSession.waitFor('navigator.serviceWorker && navigator.serviceWorker.controller !== null', 12000);
  const swCheck = await defaultSession.evaluate(`(async () => {
    const reg = await navigator.serviceWorker.ready;
    const keys = await caches.keys();
    const pbfCacheName = keys.find((k) => k.startsWith('pbf-cache-'));
    let cachedPaths = [];
    if (pbfCacheName) {
      const cache = await caches.open(pbfCacheName);
      const reqs = await cache.keys();
      cachedPaths = reqs.map((r) => new URL(r.url).pathname);
    }
    return {
      activeState: reg && reg.active ? reg.active.state : '',
      scriptUrl: reg && reg.active ? reg.active.scriptURL : '',
      pbfCacheName: pbfCacheName || '',
      hasIndex: cachedPaths.includes('/index.html'),
      hasAbout: cachedPaths.includes('/about.html'),
      hasStyle: cachedPaths.includes('/css/style.css'),
      hasApiJs: cachedPaths.includes('/js/api.js')
    };
  })()`);

  assert(swCheck.activeState === 'activated', `Expected SW state activated, got "${swCheck.activeState}"`);
  assert(swCheck.scriptUrl.endsWith('/sw.js'), `Expected SW scriptURL /sw.js, got "${swCheck.scriptUrl}"`);
  assert(swCheck.hasIndex && swCheck.hasAbout && swCheck.hasStyle && swCheck.hasApiJs, 'Service Worker precached core shell HTML/CSS/JS assets');
  record('Service Worker (/sw.js) registers, activates, and precaches core static shell');

  // Enable CDP offline network emulation and verify cached public shell reads work cleanly
  defaultSession.allowConsoleErrors = true;
  try {
    await defaultSession.send('Network.emulateNetworkConditions', {
      offline: true,
      latency: 0,
      downloadThroughput: 0,
      uploadThroughput: 0
    });

    await defaultSession.navigateAndCheck(`${server.baseUrl}/about.html`, 'about.html (offline SW cache)', tracker);
    await defaultSession.waitFor('document.body && document.body.textContent.includes("Pickup Baseball Foundation")');
    const offlineAboutOk = await defaultSession.evaluate('document.querySelector("header.site-header") !== null && document.body.textContent.includes("About Us")');
    assert(offlineAboutOk, 'Cached about.html shell renders cleanly while offline');

    await defaultSession.navigateAndCheck(`${server.baseUrl}/index.html`, 'index.html (offline SW cache)', tracker);
    await defaultSession.waitFor('document.querySelector("header.site-header") !== null && document.getElementById("footer-app-version") !== null');
    record('CDP offline emulation serves cached public shell pages cleanly via Service Worker');

    // Issue #58: Verify offline banner, disabled submit buttons with offline label, and Retry recovery
    await defaultSession.navigateAndCheck(`${server.baseUrl}/event.html?id=${server.testEventId}`, 'event.html (offline banner & disabled submit)', tracker);
    await defaultSession.waitFor('document.getElementById("global-offline-banner") && document.getElementById("global-offline-banner").getAttribute("role") === "status" && document.getElementById("global-offline-banner").style.display !== "none"');
    const offlineState = await defaultSession.evaluate(`(() => {
      const banner = document.getElementById('global-offline-banner');
      const submitBtn = document.getElementById('rsvp-submit-btn');
      return {
        bannerVisible: banner && banner.style.display !== 'none' && banner.getAttribute('role') === 'status',
        bannerText: banner ? banner.textContent : '',
        submitDisabled: submitBtn ? submitBtn.disabled : false,
        submitText: submitBtn ? submitBtn.textContent.trim() : ''
      };
    })()`);
    assert(offlineState.bannerVisible, 'Global offline banner with role="status" is displayed while offline');
    assert(offlineState.submitDisabled, 'Online-only submit button is disabled while offline');
    assert(offlineState.submitText === 'Unavailable Offline', `Expected submit text "Unavailable Offline", got "${offlineState.submitText}"`);
    record('Global role="status" offline banner displays and disables/labels online-only submit controls');

    // Verify localStorage zero-PII cache contents: attendees, waitlist, comments, bp_signups are empty, no my_rsvp PII
    const cachePiiCheck = await defaultSession.evaluate(`(() => {
      const eventKey = 'pickup_cached_event_${server.testEventId}';
      const raw = localStorage.getItem(eventKey);
      if (!raw) return { found: false, zeroPii: false };
      const parsed = JSON.parse(raw);
      const hasAttendeePii = Array.isArray(parsed.attendees) && parsed.attendees.length > 0;
      const hasWaitlistPii = Array.isArray(parsed.waitlist) && parsed.waitlist.length > 0;
      const hasCommentsPii = Array.isArray(parsed.comments) && parsed.comments.length > 0;
      const hasBpPii = Array.isArray(parsed.bp_signups) && parsed.bp_signups.length > 0;
      const hasMyRsvp = Boolean(parsed.myRsvp || parsed.my_rsvp);
      return {
        found: true,
        zeroPii: !hasAttendeePii && !hasWaitlistPii && !hasCommentsPii && !hasBpPii && !hasMyRsvp
      };
    })()`);
    if (cachePiiCheck.found) {
      assert(cachePiiCheck.zeroPii, 'Cached pickup_cached_event_* contains zero attendee names, comments, BP signups, or my_rsvp PII');
    }

    // Restore network conditions and test Retry UX recovery
    await defaultSession.send('Network.emulateNetworkConditions', {
      offline: false,
      latency: 0,
      downloadThroughput: -1,
      uploadThroughput: -1
    });

    await clickEl(defaultSession, '#global-offline-retry-btn');
    await defaultSession.waitFor('!document.getElementById("global-offline-banner") || document.getElementById("global-offline-banner").style.display === "none"', 10000);
    const restoredSubmitState = await defaultSession.evaluate(`(() => {
      const submitBtn = document.getElementById('rsvp-submit-btn');
      return {
        disabled: submitBtn ? submitBtn.disabled : false,
        text: submitBtn ? submitBtn.textContent.trim() : ''
      };
    })()`);
    assert(!restoredSubmitState.disabled, 'Submit button is re-enabled after successful network Retry');
    record('Offline banner recovers cleanly and re-enables submit controls on network Retry');

    // Verify logout wipes all cached event and user entries
    await defaultSession.evaluate(`(() => {
      localStorage.setItem('pickup_cached_event_test_mock', JSON.stringify({ event: { id: 999 } }));
      localStorage.setItem('pickup_cached_user', JSON.stringify({ id: 999, email: 'test@example.com' }));
    })()`);
    await defaultSession.evaluate('window.API.clearDataCaches()');
    const storageKeysAfterClear = await defaultSession.evaluate(`(() => {
      const remaining = [];
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k && (k.startsWith('pickup_cached_event') || k === 'pickup_cached_user')) {
          remaining.push(k);
        }
      }
      return remaining;
    })()`);
    assert(storageKeysAfterClear.length === 0, `Logout/clearDataCaches must wipe all cached Event/user entries, remaining: ${storageKeysAfterClear.join(', ')}`);
    record('Logout wipes all cached Event and user entries from localStorage');
  } finally {
    await defaultSession.send('Network.emulateNetworkConditions', {
      offline: false,
      latency: 0,
      downloadThroughput: -1,
      uploadThroughput: -1
    });
    defaultSession.allowConsoleErrors = false;
  }
}

async function main() {
  const quiet = process.argv.includes('--quiet');
  const exe = findBrowserExecutable();
  if (!exe) {
    console.log('ℹ️  No Chrome/Edge binary found; skipping browser smoke test.');
    process.exit(0);
  }
  if (typeof WebSocket === 'undefined') {
    console.log('ℹ️  Global WebSocket requires Node 22+; skipping browser smoke test.');
    process.exit(0);
  }

  if (!quiet) {
    console.log(`🌐 Browser Smoke Suite using ${path.basename(exe)}`);
  }
  if (!process.env.COMMUNITY_PRESET) {
    process.env.COMMUNITY_PRESET = 'pickup-baseball';
  }
  const server = await createClubhouseTestContext();
  const cdpPort = await getFreePort();
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pbf-cdp-'));
  let browserProc = null;
  let browser = null;

  const procState = { exited: false, code: null, signal: null, stderr: '' };

  try {
    const chromeEnv = { ...process.env };
    delete chromeEnv.DBUS_SESSION_BUS_ADDRESS;
    browserProc = spawn(exe, [
      '--headless=new',
      `--remote-debugging-port=${cdpPort}`,
      '--remote-debugging-address=127.0.0.1',
      '--remote-allow-origins=*',
      `--user-data-dir=${userDataDir}`,
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-gpu',
      '--disable-software-rasterizer',
      '--disable-dev-shm-usage',
      '--disable-setuid-sandbox',
      '--no-sandbox',
      '--disable-extensions',
      '--disable-background-networking',
      '--mute-audio',
      'about:blank'
    ], { stdio: ['ignore', 'ignore', 'pipe'], env: chromeEnv });

    if (browserProc.stderr) {
      browserProc.stderr.on('data', (chunk) => {
        if (procState.stderr.length < 4096) {
          procState.stderr += String(chunk);
        }
      });
    }
    browserProc.on('exit', (code, signal) => {
      procState.exited = true;
      procState.code = code;
      procState.signal = signal;
    });

    const browserWsUrl = await waitForBrowserWsUrl(cdpPort, procState, 45000);
    browser = new CdpBrowser(browserWsUrl);
    await browser.connect();

    const defaultSession = await browser.attachDefaultSession();
    const tracker = { exceptions: [], consoleErrors: [] };
    const results = [];
    const record = (name) => {
      results.push(name);
      if (!quiet) {
        console.log(`  ✓ ${name}`);
      }
    };

    await runPublicShellAndDiagnosticsSmoke(browser, defaultSession, server, tracker, record);
    await runVisitorRsvpJourney(browser, server, tracker, record);
    await runMemberLoginAndWaiverJourney(browser, server, tracker, record);
    await runAdminEventAndTaskJourney(browser, server, tracker, record);
    await runTwoContextClubhouseE2eeAndWebRtcSmoke(browser, server, tracker, record);
    await runServiceWorkerAndOfflineSmoke(browser, defaultSession, server, tracker, record);

    defaultSession.collectErrorsSince(0, 'Default Session', tracker);

    assert(tracker.exceptions.length === 0, `Uncaught page exceptions detected:\n${tracker.exceptions.join('\n')}`);
    assert(tracker.consoleErrors.length === 0, `Unexpected console.error messages detected:\n${tracker.consoleErrors.join('\n')}`);
    console.log(`${quiet ? '' : '\n'}✅ Browser Smoke Suite Passed: ${results.length}/${results.length} checks, 0 uncaught JS errors`);
  } finally {
    if (browser) browser.close();
    if (browserProc && !browserProc.killed) {
      try { browserProc.kill('SIGKILL'); } catch (_) { /* best-effort browser process kill */ }
    }
    try { fs.rmSync(userDataDir, { recursive: true, force: true }); } catch (_) { /* best-effort profile dir cleanup */ }
    await server.cleanup();
  }
}

main().catch((err) => {
  console.error('❌ Browser Smoke Suite Failed:', err);
  process.exit(1);
});
