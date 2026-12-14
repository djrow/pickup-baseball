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
 * Admin New User Creation (including Offline Members without Email),
 * Walk-Up Song + Start Time (`clipStart`) Management, and Moderator Walk-Up Playback Roster Tests.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT_DIR = path.join(__dirname, '../..');
const PUBLIC_DIR = path.join(ROOT_DIR, 'public');

function loadAdminWalkupHelpers() {
  const windowObj = {
    location: { origin: 'http://localhost:3000', hash: '' },
    API: {
      isFeatureEnabled: () => true,
      escapeHtml: (s) => String(s || ''),
      getYouTubeId(url) {
        const m = String(url || '').match(/(?:youtube\.com\/watch\?v=|youtu\.be\/)([A-Za-z0-9_-]{11})/);
        return m ? m[1] : null;
      },
      getYouTubeStartSeconds(url) {
        const m = String(url || '').match(/[?&](?:t|start)=(\d+)/);
        return m ? Number(m[1]) : 0;
      }
    }
  };
  const sandbox = {
    window: windowObj,
    globalThis: windowObj,
    document: { getElementById: () => null, querySelectorAll: () => [] },
    console,
    setTimeout,
    clearTimeout,
    URL,
    URLSearchParams
  };
  vm.createContext(sandbox);
  const src = fs.readFileSync(path.join(PUBLIC_DIR, 'js/admin/users-moderation.js'), 'utf8');
  vm.runInContext(src, sandbox, { filename: 'public/js/admin/users-moderation.js' });
  return windowObj.API._adminUi;
}

module.exports = function registerAdminUserCreationWalkupTests(ctx) {
  const { apiReq, db, createSession } = ctx;

  test('Admin New User Creation, Walk-Up Start Time & Mod Walk-Up Playback', async (t) => {
    const adminEmail = `admin-walkup-suite-${Date.now()}@sundaypickup.org`;
    const memberEmail = `member-walkup-suite-${Date.now()}@sundaypickup.org`;
    const modEmail = `mod-walkup-suite-${Date.now()}@sundaypickup.org`;

    const adminRes = db.prepare(
      "INSERT INTO users (name, email, role, is_admin, clubhouse_opted_in) VALUES ('Suite Admin', ?, 'admin', 1, 1)"
    ).run(adminEmail);
    const adminCookie = `baseball_session=${createSession(adminRes.lastInsertRowid).sessionId}`;

    const memberRes = db.prepare(
      "INSERT INTO users (name, email, role, is_admin, clubhouse_opted_in) VALUES ('Suite Member', ?, 'member', 0, 1)"
    ).run(memberEmail);
    const memberCookie = `baseball_session=${createSession(memberRes.lastInsertRowid).sessionId}`;

    const modRes = db.prepare(
      "INSERT INTO users (name, email, role, is_admin, is_moderator, clubhouse_opted_in) VALUES ('Suite Mod', ?, 'member', 0, 1, 1)"
    ).run(modEmail);
    const modCookie = `baseball_session=${createSession(modRes.lastInsertRowid).sessionId}`;

    let createdOfflineUserId = 0;
    let createdOfflineEmail = '';
    let createdEmailUserId = 0;

    await t.test('1. Non-admin cannot create users or update another user walk-up song', async () => {
      const createRes = await apiReq('POST', '/api/auth/users', memberCookie, {
        name: 'Unauthorized Add',
        email: 'unauth-add@example.org'
      });
      assert.equal(createRes.status, 403, 'Member must receive 403 on POST /api/auth/users');

      const modCreateRes = await apiReq('POST', '/api/auth/users', modCookie, {
        name: 'Mod Unauthorized Add'
      });
      assert.equal(modCreateRes.status, 403, 'Non-admin mod must receive 403 on POST /api/auth/users');

      const putRes = await apiReq('PUT', `/api/auth/users/${memberRes.lastInsertRowid}/walkup-song`, memberCookie, {
        walkup_song: 'Enter Sandman'
      });
      assert.equal(putRes.status, 403, 'Member must receive 403 on PUT /api/auth/users/:id/walkup-song');
    });

    await t.test('2. Admin can create an offline member (blank email) with walk-up song & start time', async () => {
      const walkupPayload = JSON.stringify({
        label: 'Enter Sandman — Metallica',
        trackName: 'Enter Sandman',
        artistName: 'Metallica',
        durationSec: 331,
        clipStart: 75,
        youtubeId: 'CD-E-LDc384',
        youtubeTitle: 'Metallica: Enter Sandman'
      });

      const res = await apiReq('POST', '/api/auth/users', adminCookie, {
        name: 'Offline Slugger',
        email: '',
        role: 'member',
        waiver_status: 'paper',
        walkup_song: walkupPayload
      });

      assert.equal(res.status, 201, 'Admin POST /api/auth/users must return 201');
      assert.equal(res.data.success, true);
      assert.ok(res.data.user && res.data.user.id > 0);
      assert.equal(res.data.user.name, 'Offline Slugger');
      assert.equal(res.data.user.isOffline, true);
      assert.ok(res.data.user.email.endsWith('@noemail.invalid'), 'Offline account must receive @noemail.invalid placeholder email');
      assert.equal(res.data.user.role, 'member');
      assert.equal(res.data.user.waiver_status, 'paper');
      assert.ok(res.data.user.waiver_signed_at, 'Paper waiver must stamp waiver_signed_at');

      const parsedSong = JSON.parse(res.data.user.walkup_song);
      assert.equal(parsedSong.trackName, 'Enter Sandman');
      assert.equal(parsedSong.clipStart, 75, 'Walk-up song start time (75s / 1:15) must be preserved');
      assert.equal(parsedSong.youtubeId, 'CD-E-LDc384');

      createdOfflineUserId = res.data.user.id;
      createdOfflineEmail = res.data.user.email;

      // Offline placeholder email must never be accepted for login codes
      const sendCodeRes = await apiReq('POST', '/api/auth/send-code', null, {
        email: createdOfflineEmail
      });
      assert.equal(sendCodeRes.status, 400, 'POST /api/auth/send-code must reject .invalid offline emails');

      // Offline account must never be promoted to admin or organizer via PUT /api/auth/users/:id/role
      const promoteOfflineRes = await apiReq('PUT', `/api/auth/users/${createdOfflineUserId}/role`, adminCookie, {
        role: 'admin'
      });
      assert.equal(promoteOfflineRes.status, 400, 'Offline account cannot be promoted to admin');
    });

    await t.test('3. Admin can create a regular member with email and walk-up song; validation rejects bad payloads', async () => {
      const newEmail = `created-regular-${Date.now()}@sundaypickup.org`;
      const res = await apiReq('POST', '/api/auth/users', adminCookie, {
        name: 'Regular Batter',
        email: newEmail,
        role: 'organizer',
        waiver_status: 'none',
        walkup_song: JSON.stringify({
          label: 'Centerfield — John Fogerty',
          trackName: 'Centerfield',
          artistName: 'John Fogerty',
          deezerId: '3135556',
          clipStart: 12
        })
      });
      assert.equal(res.status, 201);
      assert.equal(res.data.user.email, newEmail);
      assert.equal(res.data.user.role, 'organizer');
      assert.equal(res.data.user.isOffline, false);
      createdEmailUserId = res.data.user.id;

      // Duplicate email -> 409
      const dupRes = await apiReq('POST', '/api/auth/users', adminCookie, {
        name: 'Duplicate Batter',
        email: newEmail
      });
      assert.equal(dupRes.status, 409, 'Duplicate email must return 409');

      // Missing name -> 400
      const noNameRes = await apiReq('POST', '/api/auth/users', adminCookie, { name: '   ' });
      assert.equal(noNameRes.status, 400, 'Blank name must return 400');

      // Offline account with admin/organizer role -> 400
      const offlineAdminRes = await apiReq('POST', '/api/auth/users', adminCookie, {
        name: 'Offline Admin Attempt',
        email: '',
        role: 'admin'
      });
      assert.equal(offlineAdminRes.status, 400, 'Offline account cannot be granted admin role');

      // Digital waiver rejected on manual create -> 400
      const digitalWaiverRes = await apiReq('POST', '/api/auth/users', adminCookie, {
        name: 'Digital Waiver Attempt',
        waiver_status: 'digital'
      });
      assert.equal(digitalWaiverRes.status, 400, 'Manual create cannot forge digital ESIGN waiver');

      // Manually supplied .invalid email -> 400
      const manualInvalidRes = await apiReq('POST', '/api/auth/users', adminCookie, {
        name: 'Fake Invalid Email',
        email: 'spoof@noemail.invalid'
      });
      assert.equal(manualInvalidRes.status, 400, 'Manual .invalid email must be rejected');

      // GET /api/auth/users includes walkup_song
      const listRes = await apiReq('GET', '/api/auth/users', adminCookie);
      assert.equal(listRes.status, 200);
      const foundOffline = (listRes.data.users || []).find((u) => Number(u.id) === Number(createdOfflineUserId));
      assert.ok(foundOffline, 'Offline created user must appear in GET /api/auth/users');
      assert.equal(JSON.parse(foundOffline.walkup_song).clipStart, 75);
    });

    await t.test('4. Admin can update and clear an existing user walk-up song + start time', async () => {
      const updateRes = await apiReq('PUT', `/api/auth/users/${createdEmailUserId}/walkup-song`, adminCookie, {
        walkup_song: JSON.stringify({
          label: 'Take Me Out to the Ball Game — Organ',
          trackName: 'Take Me Out to the Ball Game',
          artistName: 'Organ',
          clipStart: 48,
          youtubeId: 'dQw4w9WgXcQ'
        })
      });
      assert.equal(updateRes.status, 200);
      assert.equal(updateRes.data.success, true);
      const updatedSong = JSON.parse(updateRes.data.user.walkup_song);
      assert.equal(updatedSong.clipStart, 48, 'Updated clipStart must be saved');
      assert.equal(updatedSong.youtubeId, 'dQw4w9WgXcQ');

      // Clear song
      const clearRes = await apiReq('PUT', `/api/auth/users/${createdEmailUserId}/walkup-song`, adminCookie, {
        walkup_song: ''
      });
      assert.equal(clearRes.status, 200);
      assert.equal(clearRes.data.user.walkup_song, null);

      // Restore song for roster test
      await apiReq('PUT', `/api/auth/users/${createdEmailUserId}/walkup-song`, adminCookie, {
        walkup_song: JSON.stringify({
          label: 'Centerfield — John Fogerty',
          trackName: 'Centerfield',
          artistName: 'John Fogerty',
          clipStart: 30
        })
      });

      const missingRes = await apiReq('PUT', '/api/auth/users/9999999/walkup-song', adminCookie, {
        walkup_song: 'Test'
      });
      assert.equal(missingRes.status, 404);
    });

    await t.test('5. Moderators can fetch walk-up roster (including offline members) without email leaks', async () => {
      // Plain member rejected
      const memberRosterRes = await apiReq('GET', '/api/moderation/walkup-roster', memberCookie);
      assert.equal(memberRosterRes.status, 403, 'Plain member must receive 403 on /api/moderation/walkup-roster');

      // Delegated moderator succeeds and sees offline user + regular user without email addresses
      const modRosterRes = await apiReq('GET', '/api/moderation/walkup-roster', modCookie);
      assert.equal(modRosterRes.status, 200);
      assert.ok(Array.isArray(modRosterRes.data.roster));

      const offlineEntry = modRosterRes.data.roster.find((r) => Number(r.id) === Number(createdOfflineUserId));
      assert.ok(offlineEntry, 'Offline member with walk-up song must appear in moderator walk-up roster');
      assert.equal(offlineEntry.is_offline, true);
      assert.equal(offlineEntry.email, undefined, 'Moderator walk-up roster must not expose member email addresses');
      assert.equal(JSON.parse(offlineEntry.walkup_song).clipStart, 75);

      const regularEntry = modRosterRes.data.roster.find((r) => Number(r.id) === Number(createdEmailUserId));
      assert.ok(regularEntry, 'Regular member with walk-up song must appear in moderator walk-up roster');
      assert.equal(regularEntry.is_offline, false);

      // Chat bootstrap exposes walkup_song to moderator, hides other members' walkup_song from plain member
      db.prepare('UPDATE users SET walkup_song = ? WHERE id = ?').run(
        JSON.stringify({ label: 'Walkup Mod Test', trackName: 'Walkup Mod Test', clipStart: 22 }),
        adminRes.lastInsertRowid
      );

      const modBootRes = await apiReq('GET', '/api/bootstrap', modCookie);
      assert.equal(modBootRes.status, 200);
      const adminInModBoot = (modBootRes.data.members || []).find((m) => Number(m.id) === Number(adminRes.lastInsertRowid));
      assert.ok(adminInModBoot && adminInModBoot.walkup_song, 'Moderator bootstrap must include member walkup_song');

      const memberBootRes = await apiReq('GET', '/api/bootstrap', memberCookie);
      assert.equal(memberBootRes.status, 200);
      const adminInMemberBoot = (memberBootRes.data.members || []).find((m) => Number(m.id) === Number(adminRes.lastInsertRowid));
      assert.ok(adminInMemberBoot);
      assert.equal(adminInMemberBoot.walkup_song, null, 'Plain member bootstrap must not expose other members walkup_song');
    });

    await t.test('6. Client helpers parse/format/serialize walk-up start time and HTML controls exist', () => {
      const ui = loadAdminWalkupHelpers();
      assert.equal(ui.parseWalkupClipStart('1:15'), 75);
      assert.equal(ui.parseWalkupClipStart('0:00'), 0);
      assert.equal(ui.parseWalkupClipStart('95'), 95);
      assert.equal(ui.parseWalkupClipStart('-10'), 0);
      assert.equal(ui.parseWalkupClipStart('99999'), 3600);
      assert.equal(ui.formatWalkupSeconds(75), '1:15');
      assert.equal(ui.formatWalkupSeconds(5), '0:05');

      const ytSerialized = ui.serializeAdminWalkupSong(
        null,
        'https://www.youtube.com/watch?v=CD-E-LDc384&t=65',
        '1:25',
        'CD-E-LDc384',
        'Enter Sandman'
      );
      const ytParsed = JSON.parse(ytSerialized);
      assert.equal(ytParsed.youtubeId, 'CD-E-LDc384');
      assert.equal(ytParsed.clipStart, 85, 'Explicit start time input must override/set clipStart');

      const plainWithStart = ui.serializeAdminWalkupSong(null, 'Enter Sandman', '0:45', '', '');
      const plainParsed = JSON.parse(plainWithStart);
      assert.equal(plainParsed.label, 'Enter Sandman');
      assert.equal(plainParsed.clipStart, 45);

      const adminHtml = fs.readFileSync(path.join(PUBLIC_DIR, 'admin.html'), 'utf8');
      assert.ok(adminHtml.includes('id="admin-create-user-form"'), 'admin.html must contain create user form');
      assert.ok(adminHtml.includes('id="admin-new-user-walkup-start"'), 'admin.html must contain walk-up start time input');
      assert.ok(adminHtml.includes('id="admin-edit-walkup-panel"'), 'admin.html must contain edit walk-up panel');
      assert.ok(adminHtml.includes('id="admin-walkup-player-bar"'), 'admin.html must contain admin walk-up player bar');

      const clubhouseHtml = fs.readFileSync(path.join(PUBLIC_DIR, 'clubhouse.html'), 'utf8');
      assert.ok(clubhouseHtml.includes('id="ch-mod-walkup-card"'), 'clubhouse.html must contain mod walk-up songs card');
      assert.ok(clubhouseHtml.includes('id="ch-mod-walkup-player-bar"'), 'clubhouse.html must contain mod walk-up player bar');

      const headersText = fs.readFileSync(path.join(PUBLIC_DIR, '_headers'), 'utf8');
      assert.ok(
        /\/admin\s+!\s*Cross-Origin-Embedder-Policy\s+Cross-Origin-Embedder-Policy:\s*unsafe-none/.test(headersText) &&
        /\/admin\.html\s+!\s*Cross-Origin-Embedder-Policy\s+Cross-Origin-Embedder-Policy:\s*unsafe-none/.test(headersText),
        '_headers must detach Cross-Origin-Embedder-Policy before setting unsafe-none for /admin and /admin.html'
      );

      // Regression checks: sticky admin player bar, profile autocomplete wrapper, and YouTube iframe cleanup
      assert.ok(
        /id="admin-walkup-player-bar"[^>]*position:\s*sticky/.test(adminHtml),
        'admin.html #admin-walkup-player-bar must use position: sticky so it stays in-viewport'
      );

      const profileHtml = fs.readFileSync(path.join(PUBLIC_DIR, 'profile.html'), 'utf8');
      assert.ok(
        profileHtml.includes('id="btn-save-walkup-song"'),
        'profile.html must include a direct Save Walk-Up Song submit button'
      );
      assert.ok(
        profileHtml.includes('id="profile-walkup-song" maxlength="200"'),
        'profile.html #profile-walkup-song must allow maxlength="200"'
      );
      assert.ok(
        /<div style="position:\s*relative;">[\s\S]*id="profile-walkup-song"[\s\S]*id="walkup-song-results"[\s\S]*<\/div>\s*<div id="walkup-song-card"/.test(profileHtml),
        'profile.html must anchor #walkup-song-results inside a relative wrapper separate from #walkup-song-card'
      );

      const adminModJs = fs.readFileSync(path.join(PUBLIC_DIR, 'js/admin/users-moderation.js'), 'utf8');
      assert.ok(
        /function stopAdminWalkupPlayer[\s\S]*walkupPlayer\.ytCtrl\.destroy\(\);\s*\}[\s\S]*walkupPlayer\.ytCtrl = null;/.test(adminModJs),
        'stopAdminWalkupPlayer must destroy ytCtrl instead of leaving a hidden YouTube iframe alive'
      );

      const bpDjJs = fs.readFileSync(path.join(PUBLIC_DIR, 'js/clubhouse/bp-dj.js'), 'utf8');
      assert.ok(
        /function stopMemberWalkup[\s\S]*memberWalkupState\.ytCtrl\.destroy\(\);\s*\}[\s\S]*memberWalkupState\.ytCtrl = null;/.test(bpDjJs),
        'stopMemberWalkup must destroy ytCtrl instead of leaving a hidden YouTube iframe alive'
      );

      const mediaCalJs = fs.readFileSync(path.join(PUBLIC_DIR, 'js/api/media-calendar.js'), 'utf8');
      assert.ok(
        mediaCalJs.includes('controls=1'),
        'media-calendar.js mountYouTubeClipPlayer must include controls=1 for visible native YouTube playback'
      );
      assert.ok(
        mediaCalJs.includes("embedHost = 'https://www.youtube.com'"),
        'media-calendar.js mountYouTubeClipPlayer must fall back to www.youtube.com on Error 5/152/153'
      );
      assert.ok(
        adminModJs.includes('bar.scrollIntoView'),
        'users-moderation.js must scroll #admin-walkup-player-bar into view when mounting YouTube player'
      );
    });
  });
};
