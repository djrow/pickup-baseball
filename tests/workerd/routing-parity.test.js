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

const test = require('node:test');
const assert = require('node:assert/strict');
const { createWorkerdHarness } = require('./helpers');

test('Workerd Pages Functions Routing & WAF Parity', async (t) => {
  const harness = await createWorkerdHarness();
  t.after(async () => {
    await harness.dispose();
  });

  await t.test('GET /health routes to functions/health.js with security headers', async () => {
    const res = await harness.apiFetch('/health');
    assert.equal(res.status, 200);
    assert.equal(res.json.status, 'ok');
    assert.equal(res.json.service, 'cloudflare-pages');
    assert.ok(res.json.timestamp, 'health response must include timestamp');
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(res.headers.get('x-frame-options'), 'DENY');
    assert.ok((res.headers.get('content-security-policy') || '').includes("frame-ancestors 'none'"));
    assert.ok((res.headers.get('strict-transport-security') || '').includes('max-age='));
  });

  await t.test('GET /api/health routes through functions/api/[[route]].js to Hono', async () => {
    const res = await harness.apiFetch('/api/health');
    assert.equal(res.status, 200);
    assert.equal(res.json.status, 'ok');
    assert.ok(res.json.version, 'API health must return CURRENT_APP_VERSION');
    assert.equal(res.headers.get('x-app-version'), String(res.json.version));
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(res.headers.get('x-frame-options'), 'DENY');
  });

  await t.test('GET /api/events initializes D1 and lists created events', async () => {
    await harness.ensureInitialized();
    const { cookie } = await harness.seedUserSession({
      name: 'Workerd Organizer',
      email: 'workerd-org@example.org',
      role: 'organizer'
    });

    const createRes = await harness.apiFetch('/api/events', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: {
        title: 'Workerd Routing Parity Event',
        location: 'Bushrod Park Field 1',
        event_date: new Date(Date.now() + 7 * 86400 * 1000).toISOString(),
        use_default_duties: true
      }
    });
    assert.equal(createRes.status, 200);
    assert.equal(createRes.json.success, true);

    const listRes = await harness.apiFetch('/api/events');
    assert.equal(listRes.status, 200);
    assert.ok(Array.isArray(listRes.json.events), '/api/events must return events array');
    assert.ok(
      listRes.json.events.some((ev) => ev.id === createRes.json.eventId),
      'Created event must appear in GET /api/events'
    );
  });

  await t.test('GET /feed.xml routes to functions/feed.xml.js and returns RSS XML', async () => {
    const { cookie } = await harness.seedUserSession({
      name: 'Workerd Feed Org',
      email: 'workerd-feed@example.org',
      role: 'organizer'
    });

    const postRes = await harness.apiFetch('/api/posts', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: {
        title: 'Workerd Feed Highlight',
        content: 'Walk-off double in the 9th!'
      }
    });
    assert.equal(postRes.status, 200);

    const feedRes = await harness.apiFetch('/feed.xml');
    assert.equal(feedRes.status, 200);
    assert.ok((feedRes.headers.get('content-type') || '').includes('xml'));
    assert.ok(feedRes.text.includes('<rss version="2.0"'));
    assert.ok(feedRes.text.includes('Workerd Feed Highlight'));
  });

  await t.test('_routes.json static exclusions bypass Worker and hit ASSETS', async () => {
    const htmlRes = await harness.apiFetch('/index.html');
    assert.equal(htmlRes.status, 200);
    assert.ok((htmlRes.headers.get('content-type') || '').includes('text/html'));
    assert.equal(htmlRes.headers.get('x-app-version'), null, 'Static asset must bypass Hono API middleware');

    const jsRes = await harness.apiFetch('/js/api.js');
    assert.equal(jsRes.status, 200);
    assert.ok((jsRes.headers.get('content-type') || '').includes('javascript'));

    const missingStatic = await harness.apiFetch('/nonexistent-static-file.txt');
    assert.equal(missingStatic.status, 404);
    assert.equal(missingStatic.json, null, 'Missing static path must not return Hono JSON 404');

    const missingApi = await harness.apiFetch('/api/nonexistent-endpoint-check');
    assert.equal(missingApi.status, 404);
    assert.equal(missingApi.json.error, 'Endpoint not found.');
  });

  await t.test('.pages.dev preview origin enforces 301 canonical redirect & 403 WAF block', async () => {
    const apiGet = await harness.apiFetch('https://preview.pickup-baseball.pages.dev/api/events?upcoming=1', {
      redirect: 'manual'
    });
    assert.equal(apiGet.status, 301);
    assert.equal(
      apiGet.headers.get('location'),
      'https://www.pickupbaseballfoundation.org/api/events?upcoming=1'
    );
    assert.equal(apiGet.headers.get('x-frame-options'), 'DENY');
    assert.equal(apiGet.headers.get('x-content-type-options'), 'nosniff');
    assert.ok((apiGet.headers.get('strict-transport-security') || '').includes('max-age='));

    const apiPost = await harness.apiFetch('https://preview.pickup-baseball.pages.dev/api/events', {
      method: 'POST',
      body: { title: 'Blocked' }
    });
    assert.equal(apiPost.status, 403);
    assert.ok(apiPost.json.error.includes('Direct origin/preview API access is disabled'));

    const feedGet = await harness.apiFetch('https://preview.pickup-baseball.pages.dev/feed.xml', {
      redirect: 'manual'
    });
    assert.equal(feedGet.status, 301);
    assert.equal(feedGet.headers.get('location'), 'https://www.pickupbaseballfoundation.org/feed.xml');

    const feedPost = await harness.apiFetch('https://preview.pickup-baseball.pages.dev/feed.xml', {
      method: 'POST'
    });
    assert.equal(feedPost.status, 403);
    assert.ok(feedPost.text.includes('Direct origin/preview feed access is disabled'));
  });
});

test('Workerd No-Lockout Fork Defaults Serve *.pages.dev Without Redirect', async (t) => {
  const harness = await createWorkerdHarness({
    instrumented: true,
    bindings: {
      COMMUNITY_PRESET: 'generic-community',
      COMMUNITY_NAME: 'Fork Community',
      APP_NAME: '',
      PUBLIC_ORIGIN: '',
      LOCK_PREVIEW_ORIGIN: '0',
      ADMIN_EMAIL: 'secret-admin@example.org',
      FROM_EMAIL: 'Fork <noreply@example.org>',
      REPLY_TO_EMAIL: 'secret-reply@example.org'
    }
  });
  t.after(async () => {
    await harness.dispose();
  });

  await t.test('GET /api/config/public on *.pages.dev returns 200 with zero D1 reads and no secrets', async () => {
    const res = await harness.apiFetch('https://fork-preview.pages.dev/api/config/public', {
      redirect: 'manual'
    });
    assert.equal(res.status, 200);
    assert.match(res.headers.get('cache-control') || '', /public/i);
    assert.match(res.headers.get('cache-control') || '', /max-age=300/i);
    assert.deepEqual(res.json, {
      preset: 'generic-community',
      communityName: 'Fork Community',
      publicOrigin: null,
      handbookUrl: null,
      contactEmail: null,
      defaultLocation: null,
      donateUrl: null,
      turnConfigured: false,
      features: {
        waiver: false,
        battingPractice: false,
        certifiedShifts: false,
        sundayPriority: false,
        walkupSongs: false,
        fieldDrainage: false,
        artStudio: false,
        donatePage: false
      }
    });
    assert.equal(res.text.includes('secret-admin@example.org'), false);
    assert.equal(res.text.includes('secret-reply@example.org'), false);

    const d1Counts = JSON.parse(res.headers.get('x-test-d1-counts') || '{}');
    assert.equal(d1Counts.queries, 0, 'GET /api/config/public must execute zero D1 queries in workerd');
  });

  await t.test('API and feed routes serve *.pages.dev normally when lockout is disabled', async () => {
    const eventsGet = await harness.apiFetch('https://fork-preview.pages.dev/api/events', {
      redirect: 'manual'
    });
    assert.equal(eventsGet.status, 200);
    assert.ok(Array.isArray(eventsGet.json.events));

    const logoutPost = await harness.apiFetch('https://fork-preview.pages.dev/api/auth/logout', {
      method: 'POST',
      redirect: 'manual'
    });
    assert.equal(logoutPost.status, 200);

    const feedGet = await harness.apiFetch('https://fork-preview.pages.dev/feed.xml', {
      redirect: 'manual'
    });
    assert.equal(feedGet.status, 200);
    assert.ok((feedGet.headers.get('content-type') || '').includes('xml'));
    assert.ok(feedGet.text.includes('<rss version="2.0"'));
    assert.ok(feedGet.text.includes('Fork Community'));
    assert.equal(feedGet.text.toLowerCase().includes('pickupbaseballfoundation'), false);
    assert.equal(feedGet.text.toLowerCase().includes('sunday pickup baseball'), false);

    const icsGet = await harness.apiFetch('https://fork-preview.pages.dev/api/events/calendar.ics', {
      redirect: 'manual'
    });
    assert.equal(icsGet.status, 200);
    assert.ok(icsGet.text.includes('X-WR-CALNAME:Fork Community'));
    assert.equal(icsGet.text.toLowerCase().includes('pickupbaseballfoundation'), false);
    assert.equal(icsGet.text.toLowerCase().includes('sunday pickup baseball'), false);

    const defaultDutiesGet = await harness.apiFetch('https://fork-preview.pages.dev/api/events/default-duties', {
      redirect: 'manual'
    });
    assert.equal(defaultDutiesGet.status, 200);
    assert.deepEqual(
      defaultDutiesGet.json.duties.map((d) => d.title),
      ['Event Coordinator', 'Setup / Check-In', 'Cleanup']
    );

    const bpBlocked = await harness.apiFetch('https://fork-preview.pages.dev/api/events/1/bp-order', {
      redirect: 'manual'
    });
    assert.equal(bpBlocked.status, 403);
  });
});

test('Workerd Lockout Stays Off When PUBLIC_ORIGIN Is Set But LOCK_PREVIEW_ORIGIN=0', async (t) => {
  const harness = await createWorkerdHarness({
    bindings: {
      COMMUNITY_PRESET: 'generic-community',
      PUBLIC_ORIGIN: 'https://custom.example.org',
      LOCK_PREVIEW_ORIGIN: '0'
    }
  });
  t.after(async () => {
    await harness.dispose();
  });

  const apiGet = await harness.apiFetch('https://fork-preview.pages.dev/api/config/public', {
    redirect: 'manual'
  });
  assert.equal(apiGet.status, 200);
  assert.equal(apiGet.json.publicOrigin, 'https://custom.example.org');

  const feedGet = await harness.apiFetch('https://fork-preview.pages.dev/feed.xml', {
    redirect: 'manual'
  });
  assert.equal(feedGet.status, 200);
});
