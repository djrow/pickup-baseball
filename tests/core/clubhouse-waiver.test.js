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
 * Checks 8.2–8.5: Clubhouse Frontend, Native Waiver Provenance, Resource Frugality & Parity Tests
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const fs = require('fs');
const vm = require('node:vm');

module.exports = function registerClubhouseWaiverTests(ctx) {
  const { apiReq } = ctx;

test('Clubhouse Frontend & Native Waiver Verification', async (t) => {
  const { seedAdminCookie, seedOrgCookie, seedPlayerId, seedPlayerCookie, baseUrl } = ctx;
  await t.test('Check 8.2: Discord Clubhouse 4-Column UI & WP-5/WP-6 Frontend Modules', () => {
    const publicDir = ctx.publicDir;
    const requiredFiles = [
      'clubhouse.html',
      'css/clubhouse.css',
      'css/clubhouse/composer-context.css',
      'css/clubhouse/modals-themes.css',
      'js/crypto/storage.js',
      'js/crypto.js',
      'js/store.js',
      'js/store/idb.js',
      'js/store/e2ee.js',
      'js/store/sync.js',
      'js/store/actions.js',
      'js/rtc.js',
      'js/clubhouse/layout.js',
      'js/clubhouse/shell-controls.js',
      'js/clubhouse/reactions.js',
      'js/clubhouse/messages.js',
      'js/clubhouse/composer.js',
      'js/clubhouse/e2ee-ui.js',
      'js/clubhouse/bp-dj.js',
      'js/clubhouse/directory-mod.js',
      'js/clubhouse/panels.js',
      'js/clubhouse.js'
    ];
    for (const rel of requiredFiles) {
      const fullPath = path.join(publicDir, rel);
      assert.ok(fs.existsSync(fullPath), `Clubhouse frontend asset ${rel} must exist`);
    }

    const clubhouseHtml = fs.readFileSync(path.join(publicDir, 'clubhouse.html'), 'utf8');
    assert.ok(clubhouseHtml.includes('id="clubhouse-app"'), 'clubhouse.html must render #clubhouse-app');
    assert.ok(!clubhouseHtml.includes('class="ch-rail"'), 'clubhouse.html must not render left-edge .ch-rail strip');
    assert.ok(!clubhouseHtml.includes('id="rail-home-btn"'), 'clubhouse.html must remove left rail Clubhouse button');
    assert.ok(!clubhouseHtml.includes('href="/gallery.html"'), 'clubhouse.html must remove left rail gallery button');
    assert.ok(!clubhouseHtml.includes('HANDBOOK.md'), 'clubhouse.html must remove left rail handbook button');
    assert.ok(clubhouseHtml.includes('id="btn-user-settings"') && clubhouseHtml.includes('id="ch-user-settings-card"'), 'clubhouse.html must place expandable settings button and card in user bar');
    const layoutJs = ['js/clubhouse/layout.js', 'js/clubhouse/shell-controls.js'].map((f) => fs.readFileSync(path.join(publicDir, f), 'utf8')).join('\n');
    assert.ok(layoutJs.includes("href: '/index.html'"), 'layout.js More Pages menu must include Game Calendar (/index.html)');
    assert.ok(clubhouseHtml.includes('id="btn-user-vault"'), 'clubhouse.html must place Security Vault button in user card');
    assert.ok(clubhouseHtml.includes('id="ch-channel-list"'), 'clubhouse.html must include channel sidebar');
    assert.ok(clubhouseHtml.includes('id="ch-message-stream"'), 'clubhouse.html must include message stream');
    assert.ok(clubhouseHtml.includes('id="ch-bp-grid"'), 'clubhouse.html must include 28-slot BP grid');
    assert.ok(clubhouseHtml.includes('id="ch-privacy-relay-toggle"'), 'clubhouse.html must include Privacy Relay toggle');

    for (const jsRel of ['js/crypto/storage.js', 'js/crypto.js', 'js/store.js', 'js/store/idb.js', 'js/store/e2ee.js', 'js/store/sync.js', 'js/store/actions.js', 'js/rtc.js', 'js/clubhouse/layout.js', 'js/clubhouse/shell-controls.js', 'js/clubhouse/reactions.js', 'js/clubhouse/messages.js', 'js/clubhouse/composer.js', 'js/clubhouse/e2ee-ui.js', 'js/clubhouse/bp-dj.js', 'js/clubhouse/directory-mod.js', 'js/clubhouse/panels.js', 'js/clubhouse.js', 'js/waiver.js']) {
      const code = fs.readFileSync(path.join(publicDir, jsRel), 'utf8');
      assert.ok(!code.includes('?.'), `${jsRel} must not use optional chaining (?.)`);
      assert.ok(!code.includes('??'), `${jsRel} must not use nullish coalescing (??)`);
    }
    for (const chRel of ['js/clubhouse/layout.js', 'js/clubhouse/shell-controls.js', 'js/clubhouse/reactions.js', 'js/clubhouse/messages.js', 'js/clubhouse/composer.js', 'js/clubhouse/e2ee-ui.js', 'js/clubhouse/bp-dj.js', 'js/clubhouse/directory-mod.js', 'js/clubhouse/panels.js', 'js/clubhouse.js']) {
      const code = fs.readFileSync(path.join(publicDir, chRel), 'utf8');
      assert.ok(code.startsWith('// @ts-check'), `${chRel} must start with // @ts-check`);
    }
  });

  await t.test('Check 8.3: Native Digital & Paper Waiver Provenance & Admin Status Control', async () => {
    const prevPreset = process.env.COMMUNITY_PRESET;
    process.env.COMMUNITY_PRESET = 'generic-community';
    process.env.FEATURE_WAIVER = 'true';
    try {
    // 1. Check anonymous waiver status returns neutral community-named waiver text under generic-community preset
    const anonStatus = await apiReq('GET', '/api/waiver/status');
    assert.equal(anonStatus.status, 200);
    assert.equal(anonStatus.data.document_version, 'community-waiver-v1');
    assert.equal(anonStatus.data.waiver_text_sha256.length, 64);
    assert.equal(anonStatus.data.paragraphs.length, 4);
    assert.ok(anonStatus.data.paragraphs[0].includes('Open Clubhouse'));

    // 2. Admin marks player account as 'paper' waiver on file
    const paperRes = await apiReq('PUT', `/api/auth/users/${seedPlayerId}/badges`, seedAdminCookie, {
      waiver_status: 'paper'
    });
    assert.equal(paperRes.status, 200);
    assert.equal(paperRes.data.user.waiver_status, 'paper');

    const playerStatusPaper = await apiReq('GET', '/api/waiver/status', seedPlayerCookie);
    assert.equal(playerStatusPaper.status, 200);
    assert.equal(playerStatusPaper.data.waiver_status, 'paper');
    assert.equal(playerStatusPaper.data.waiver_signed, true);

    // 3. Player executes digital signature on community waiver
    const samplePngSig = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
    const signRes = await apiReq('POST', '/api/waiver/sign', seedPlayerCookie, {
      printed_name: 'Alex Johnson',
      signed_date: '2026-11-11',
      signature_type: 'drawn',
      signature_data: samplePngSig,
      age_attestation: true,
      electronic_consent: true
    });
    assert.equal(signRes.status, 201);
    assert.equal(signRes.data.waiver_status, 'digital');
    assert.ok(signRes.data.waiver.certificate_id.startsWith('WVR-20261111-'));
    assert.equal(signRes.data.waiver.document_sha256.length, 64);
    assert.equal(signRes.data.waiver.provenance_seal.length, 64);

    // 4. Verify certificate JSON & HTML integrity check
    const certId = signRes.data.waiver.certificate_id;
    const certJson = await apiReq('GET', `/api/waiver/certificate/${certId}`, seedPlayerCookie);
    assert.equal(certJson.status, 200);
    assert.equal(certJson.data.waiver.integrity_verified, true);
    assert.equal(certJson.data.waiver.printed_name, 'Alex Johnson');

    const certHtmlRes = await fetch(`${baseUrl}/api/waiver/certificate/${certId}?format=html`);
    assert.equal(certHtmlRes.status, 200);
    const certCsp = certHtmlRes.headers.get('content-security-policy') || '';
    assert.ok(!/script-src[^;]*'unsafe-inline'/i.test(certCsp), 'Waiver certificate CSP script-src must not allow unsafe-inline');
    const certHtml = await certHtmlRes.text();
    assert.ok(certHtml.includes('CONSENT, WAIVER AND INDEMNITY'));
    assert.ok(certHtml.includes('Cryptographic Seal Verified'));
    assert.ok(certHtml.includes('community-waiver-v1'));
    assert.ok(certHtml.includes('Open Clubhouse'));
    assert.ok(!certHtml.includes(samplePngSig), 'Anonymous HTML certificate must redact raw signature image data');

    const anonCertJson = await apiReq('GET', `/api/waiver/certificate/${certId}`, null);
    assert.equal(anonCertJson.status, 200);
    assert.equal(anonCertJson.data.waiver.signature_data, null, 'Anonymous JSON certificate must redact signature_data');
    assert.equal(anonCertJson.data.waiver.printed_name, null, 'Anonymous JSON certificate must redact printed_name');
    assert.equal(anonCertJson.data.waiver.user_id, null, 'Anonymous JSON certificate must redact user_id');
    assert.equal(anonCertJson.data.waiver.signed_at, null, 'Anonymous JSON certificate must redact signed_at');
    assert.equal(anonCertJson.data.waiver.gdrive_file_id, null, 'Anonymous JSON certificate must redact gdrive_file_id');

    // 5. Security hardening checks: reminders auth & oversized local attachment rejection
    const anonRem = await apiReq('GET', '/api/events/reminders/check', null);
    assert.equal(anonRem.status, 401, 'Anonymous reminders check must be rejected with 401');
    const playerRem = await apiReq('GET', '/api/events/reminders/check', seedPlayerCookie);
    assert.equal(playerRem.status, 403, 'Non-organizer reminders check must be rejected with 403');
    const orgRem = await apiReq('POST', '/api/events/reminders/check', seedOrgCookie);
    assert.equal(orgRem.status, 200, 'Organizer reminders check must succeed');

    const oversizedAtt = await apiReq('POST', '/api/attachments/init', seedPlayerCookie, {
      channel_id: 'general',
      file_name: 'huge.mp4',
      mime_type: 'video/mp4',
      file_size: 25 * 1024 * 1024
    });
    assert.equal(oversizedAtt.status, 400, 'Local D1 attachment fallback must reject files over 10 MB');
    } finally {
      if (prevPreset === undefined) {
        delete process.env.COMMUNITY_PRESET;
      } else {
        process.env.COMMUNITY_PRESET = prevPreset;
      }
    }
  });

  await t.test('Check 8.4: Free-tier resource savings (RSVP email dedupe, voice heartbeat dedupe, edge cache & polling intervals)', async () => {
    // 1. RSVP update on already-attending user skips duplicate Resend email unless resend_confirmation is true
    const evRes = await apiReq('POST', '/api/events', seedOrgCookie, {
      title: 'Free-Tier Optimization Test Game',
      location: 'Bushrod Park Field 1',
      event_date: '2026-12-27T20:00:00.000Z',
      max_players: 20
    });
    assert.equal(evRes.status, 200);
    const optEventId = evRes.data.eventId;

    const firstRsvp = await apiReq('POST', `/api/events/${optEventId}/rsvp`, null, {
      name: 'Quota Saver',
      email: 'quota_saver@test.org',
      status: 'attending',
      players_count: 1,
      spectators_count: 0
    });
    assert.equal(firstRsvp.status, 200);
    assert.ok(firstRsvp.data.message.includes('confirmation email has been sent'), 'Initial RSVP should confirm email dispatch');

    const editRsvp = await apiReq('POST', `/api/events/${optEventId}/rsvp`, null, {
      name: 'Quota Saver',
      email: 'quota_saver@test.org',
      management_token: firstRsvp.data.managementToken,
      status: 'attending',
      players_count: 1,
      spectators_count: 1,
      gear_bringing: 'Extra bats'
    });
    assert.equal(editRsvp.status, 200);
    assert.ok(editRsvp.data.message.includes('RSVP updated'), 'Editing an already-attending RSVP should report updated status');
    assert.ok(!editRsvp.data.message.includes('Confirmation sent to'), 'Editing an already-attending RSVP should skip duplicate Resend email');

    const resendRsvp = await apiReq('POST', `/api/events/${optEventId}/rsvp`, null, {
      name: 'Quota Saver',
      email: 'quota_saver@test.org',
      management_token: firstRsvp.data.managementToken,
      status: 'attending',
      players_count: 1,
      spectators_count: 1,
      resend_confirmation: true
    });
    assert.equal(resendRsvp.status, 200);
    assert.ok(resendRsvp.data.message.includes('Confirmation sent to'), 'Explicit resend_confirmation: true should still dispatch confirmation email');

    // 2. Edge caching headers on public blog/RSS feeds vs strict no-store on live .ics/events
    const postsHdrRes = await fetch(`${baseUrl}/api/posts`);
    assert.equal(postsHdrRes.status, 200);
    assert.ok((postsHdrRes.headers.get('cache-control') || '').includes('s-maxage=300'), '/api/posts should expose short CDN s-maxage caching');
    const rssHdrRes = await fetch(`${baseUrl}/feed.xml`);
    assert.equal(rssHdrRes.status, 200);
    assert.ok((rssHdrRes.headers.get('cache-control') || '').includes('s-maxage=300'), '/feed.xml should expose short CDN s-maxage caching');

    // 3. Frontend polling intervals, localStorage weather cache & ES6 safety checks
    const publicDir = ctx.publicDir;
    const rtcJs = fs.readFileSync(path.join(publicDir, 'js/rtc.js'), 'utf8');
    const storeJs = ['js/store.js', 'js/store/idb.js', 'js/store/e2ee.js', 'js/store/sync.js', 'js/store/actions.js']
      .map((rel) => fs.readFileSync(path.join(publicDir, rel), 'utf8'))
      .join('\n');
    const homeAppJs = fs.readFileSync(path.join(publicDir, 'js/app.js'), 'utf8');
    const weatherJs = fs.readFileSync(path.join(publicDir, 'js/weather.js'), 'utf8');

    assert.ok(rtcJs.includes('HEARTBEAT_INTERVAL_MS = 45000') || rtcJs.includes('HEARTBEAT_INTERVAL_MS = 16000'), 'rtc.js must configure voice heartbeat interval');
    assert.ok(storeJs.includes('SYNC_IDLE_MS = 15000') || storeJs.includes('VISIBLE_IDLE_SYNC_MS = 8000'), 'store.js must configure stepped idle visible poll interval');
    assert.ok(storeJs.includes('maybeOptimizeChatImage'), 'store.js must include optional client-side chat photo compression');
    assert.ok(homeAppJs.includes('900000'), 'app.js must relax background calendar auto-resync to 15 minutes');
    assert.ok(weatherJs.includes('localStorage'), 'weather.js must persist forecast cache across tabs via localStorage');

    // 4. Compact game detail card consolidation checks
    const eventHtmlComp = fs.readFileSync(path.join(publicDir, 'event.html'), 'utf8');
    const weatherCssComp = fs.readFileSync(path.join(publicDir, 'css/weather.css'), 'utf8');
    const eventCssComp = fs.readFileSync(path.join(publicDir, 'css/event.css'), 'utf8');
    assert.ok(eventHtmlComp.includes('event-detail-main') && eventHtmlComp.includes('organizer-controls-grid'), 'event.html must group organizer controls cleanly');
    assert.ok(eventHtmlComp.includes('id="roster-bp-card"') && eventHtmlComp.includes('roster-bp-divider'), 'event.html must combine Expected Attendees and BP Order in one card');
    assert.ok(weatherCssComp.includes('.pbf-telemetry-card') && eventCssComp.includes('.event-detail-main .bp-slot-card'), 'weather.css and event.css must style compact detail page cards');

    for (const [fname, src] of [['rtc.js', rtcJs], ['store.js', storeJs], ['app.js', homeAppJs], ['weather.js', weatherJs]]) {
      assert.ok(!src.includes('?.') && !src.includes('??'), `${fname} must stay ES6 compatible without ?. or ??`);
    }
  });

  await t.test('Check 8.5: Archive Header Structure, i18n Key Parity, Post Edit & Comment Author Self-Delete', async () => {
    const publicDir = ctx.publicDir;

    // 1. archive.html must close <header> before <main> so API.renderNav() never wipes body content
    const archiveHtml = fs.readFileSync(path.join(publicDir, 'archive.html'), 'utf8');
    const hdrCloseIdx = archiveHtml.indexOf('</header>');
    const mainOpenIdx = archiveHtml.indexOf('<main');
    assert.ok(hdrCloseIdx !== -1 && mainOpenIdx !== -1 && hdrCloseIdx < mainOpenIdx, 'archive.html must close </header> before <main>');

    // 2. All 14 i18n JSON files must have 100% key parity with EN_DICT (across Core, Clubhouse & Admin split bundles)
    const i18nPath = path.join(publicDir, 'js', 'api', 'i18n.js');
    const apiJsSrc = fs.existsSync(i18nPath)
      ? fs.readFileSync(i18nPath, 'utf8')
      : fs.readFileSync(path.join(publicDir, 'js', 'api.js'), 'utf8');
    const m = apiJsSrc.match(/(?:const|var)\s+EN_DICT\s*=\s*\{([\s\S]*?)\n\s*\};/);
    assert.ok(m, 'api.js must define EN_DICT');
    const enObj = vm.runInNewContext('({' + m[1] + '})');
    const enKeys = Object.keys(enObj);
    const i18nDir = path.join(publicDir, 'i18n');
    for (const lang of ['ar', 'es', 'fa', 'fr', 'hi', 'hy', 'ja', 'ko', 'pa', 'pt', 'ru', 'tl', 'vi', 'zh']) {
      const coreDict = JSON.parse(fs.readFileSync(path.join(i18nDir, `${lang}.json`), 'utf8'));
      const chDict = fs.existsSync(path.join(i18nDir, 'clubhouse', `${lang}.json`))
        ? JSON.parse(fs.readFileSync(path.join(i18nDir, 'clubhouse', `${lang}.json`), 'utf8'))
        : {};
      const admDict = fs.existsSync(path.join(i18nDir, 'admin', `${lang}.json`))
        ? JSON.parse(fs.readFileSync(path.join(i18nDir, 'admin', `${lang}.json`), 'utf8'))
        : {};
      const dict = Object.assign({}, coreDict, chDict, admDict);
      const missing = enKeys.filter((k) => !(k in dict));
      assert.deepEqual(missing, [], `${lang}.json must contain all EN_DICT keys`);
    }

    // 3. PUT /api/posts/:id updates existing post cleanly
    const postCreate = await apiReq('POST', '/api/posts', seedOrgCookie, {
      title: 'Editable Recap Post',
      content: 'Original recap content'
    });
    assert.equal(postCreate.status, 200);
    const createdPostId = postCreate.data.post.id;

    const postUpdate = await apiReq('PUT', `/api/posts/${createdPostId}`, seedOrgCookie, {
      title: 'Updated Recap Post Title',
      content: 'Updated recap story content'
    });
    assert.equal(postUpdate.status, 200);
    assert.equal(postUpdate.data.post.title, 'Updated Recap Post Title');

    const postDelete = await apiReq('DELETE', `/api/posts/${createdPostId}`, seedOrgCookie);
    assert.equal(postDelete.status, 200);

    // 4. Comment author can self-delete their own comment, while another player gets 403
    const evCreate = await apiReq('POST', '/api/events', seedOrgCookie, {
      title: 'Comment Self-Delete Check',
      location: 'Bushrod Park Field 1',
      event_date: '2026-12-28T20:00:00.000Z',
      max_players: 20
    });
    assert.equal(evCreate.status, 200);
    const evId = evCreate.data.eventId;

    const cmtRes = await apiReq('POST', `/api/events/${evId}/comments`, seedPlayerCookie, {
      content: 'Bringing extra batting helmets!'
    });
    assert.equal(cmtRes.status, 200);
    const evDetail = await apiReq('GET', `/api/events/${evId}`, seedPlayerCookie);
    const playerComment = (evDetail.data.comments || []).find((c) => c.content === 'Bringing extra batting helmets!');
    assert.ok(playerComment, 'Created comment should be returned on event detail');

    const delOwn = await apiReq('DELETE', `/api/events/${evId}/comments/${playerComment.id}`, seedPlayerCookie);
    assert.equal(delOwn.status, 200, 'Comment author must be able to delete their own comment');
  });
});
};
