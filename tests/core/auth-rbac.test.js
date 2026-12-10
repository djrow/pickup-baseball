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
 * T1–T3: Authentication, RBAC Permission Guards & User Role Management Tests
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const path = require('path');
const fs = require('fs');

function expectedSessionHash(rawId) {
  return `sha256:${crypto.createHash('sha256').update(String(rawId)).digest('hex')}`;
}

module.exports = function registerAuthRbacTests(ctx) {
  const { apiReq, getCookie, db, initDatabase, createSession, getDefaultDuties } = ctx;

test('T1: Authentication & Session Cookies', async (t) => {
  let authCodeRecord;
  let t1SessionCookie;

  await t.test('T1.1: Request 6-digit login code via POST /api/auth/send-code', async () => {
    const res = await apiReq('POST', '/api/auth/send-code', null, {
      email: 't1_tester@sundaypickup.org',
      name: 'T1 Tester'
    });

    assert.equal(res.status, 200, 'POST /send-code must return HTTP 200');
    assert.equal(res.data.success, true, 'Response must indicate success');
    assert.ok(res.data.message.includes('t1_tester@sundaypickup.org'), 'Message must reference target email');

    // Inspect SQLite auth_codes table directly
    authCodeRecord = db.prepare(`
      SELECT * FROM auth_codes WHERE email = ? ORDER BY id DESC LIMIT 1
    `).get('t1_tester@sundaypickup.org');

    assert.ok(authCodeRecord, 'Auth code record must be inserted in SQLite database');
    assert.equal(typeof authCodeRecord.code, 'string', 'Code must be string');
    assert.equal(authCodeRecord.code.length, 6, 'Verification code must be exactly 6 digits');
    assert.ok(authCodeRecord.token.length >= 32, 'Magic link token must be cryptographically secure string');
    assert.equal(authCodeRecord.used_at, null, 'Code must not be marked used yet');
  });

  await t.test('T1.2: Verify code via POST /api/auth/verify-code, confirm baseball_session cookie is received', async () => {
    const res = await apiReq('POST', '/api/auth/verify-code', null, {
      email: 't1_tester@sundaypickup.org',
      code: authCodeRecord.code
    });

    assert.equal(res.status, 200, 'POST /verify-code must return HTTP 200');
    assert.equal(res.data.success, true, 'Verification must succeed');

    // Confirm session cookie received
    const sessionId = getCookie(res.headers, 'baseball_session');
    assert.ok(sessionId, 'baseball_session cookie must be present in Set-Cookie header');
    t1SessionCookie = `baseball_session=${sessionId}`;

    // Confirm auth_code marked used in SQLite
    const updatedRecord = db.prepare('SELECT used_at FROM auth_codes WHERE id = ?').get(authCodeRecord.id);
    assert.ok(updatedRecord.used_at !== null, 'auth_code must be stamped with used_at timestamp');

    // Confirm only hashed session row exists in SQLite sessions table (raw token must NOT be persisted)
    const rawDbSession = db.prepare('SELECT * FROM sessions WHERE id = ?').get(sessionId);
    assert.equal(rawDbSession, undefined, 'Raw session token must NOT be stored at rest in sessions.id');
    const hashedDbSession = db.prepare('SELECT * FROM sessions WHERE id = ?').get(expectedSessionHash(sessionId));
    assert.ok(hashedDbSession, 'Hashed session row (sha256:<hex>) must exist in SQLite sessions table');
  });

  await t.test('T1.3: Query GET /api/auth/me with session cookie, verify user identity and role', async () => {
    const res = await apiReq('GET', '/api/auth/me', t1SessionCookie);
    assert.equal(res.status, 200, 'GET /me must return HTTP 200');
    assert.ok(res.data.user, 'GET /me must return user object');
    assert.equal(res.data.user.email, 't1_tester@sundaypickup.org', 'User email must match');
    assert.equal(res.data.user.name, 'T1 Tester', 'User name must match');
    assert.equal(res.data.user.role, 'member', 'Standard registered user must have canonical role member');
    assert.equal(res.data.user.isAdmin, false, 'User must not be admin');
  });

  await t.test('T1.4: Verify magic link login via GET /api/auth/verify-magic?token=...', async () => {
    // Generate new code & magic link token for a separate player
    const sendRes = await apiReq('POST', '/api/auth/send-code', null, {
      email: 'magic_player@sundaypickup.org',
      name: 'Magic Link Player'
    });
    assert.equal(sendRes.status, 200);

    const magicRecord = db.prepare(`
      SELECT * FROM auth_codes WHERE email = ? ORDER BY id DESC LIMIT 1
    `).get('magic_player@sundaypickup.org');
    assert.ok(magicRecord && magicRecord.token, 'Magic token must exist');

    // Verify magic link
    const magicGetRes = await apiReq('GET', `/api/auth/verify-magic?token=${magicRecord.token}`);
    assert.equal(magicGetRes.status, 200);
    const magicRes = await apiReq('POST', `/api/auth/verify-magic?token=${magicRecord.token}`);
    assert.equal(magicRes.status, 302, 'Magic link endpoint must return HTTP 302 Redirect');
    const location = magicRes.headers.get('location') || '';
    assert.ok(location.includes('index.html'), 'Magic link must redirect to index.html');

    const magicSessionId = getCookie(magicRes.headers, 'baseball_session');
    assert.ok(magicSessionId, 'Magic link must set baseball_session cookie');

    // Query /me with magic link session
    const meRes = await apiReq('GET', '/api/auth/me', `baseball_session=${magicSessionId}`);
    assert.equal(meRes.status, 200);
    assert.equal(meRes.data.user.email, 'magic_player@sundaypickup.org');
    assert.equal(meRes.data.user.name, 'Magic Link Player');
  });

  await t.test('T1.5: Verify logout via POST /api/auth/logout, confirm session invalidation', async () => {
    const logoutRes = await apiReq('POST', '/api/auth/logout', t1SessionCookie);
    assert.equal(logoutRes.status, 200, 'POST /logout must return HTTP 200');
    assert.equal(logoutRes.data.success, true);

    // Verify session invalidation in SQLite database
    const rawSessionId = t1SessionCookie.split('=')[1];
    const sessionInDb = db.prepare('SELECT * FROM sessions WHERE id = ? OR id = ?').get(expectedSessionHash(rawSessionId), rawSessionId);
    assert.equal(sessionInDb, undefined, 'Session row must be removed from SQLite on logout');

    // Verify subsequent GET /me with old cookie returns user: null
    const meAfterLogout = await apiReq('GET', '/api/auth/me', t1SessionCookie);
    assert.equal(meAfterLogout.status, 200);
    assert.equal(meAfterLogout.data.user, null, 'GET /me must return null user after logout');
  });

  await t.test('T1.6: Per-user active session cap (max 5) evicts oldest sessions on new login', async () => {
    const email = 'cap_tester@sundaypickup.org';
    const sessionCookies = [];

    for (let i = 0; i < 6; i++) {
      const sendRes = await apiReq('POST', '/api/auth/send-code', null, { email, name: 'Cap Tester' });
      assert.equal(sendRes.status, 200);
      const codeRow = db.prepare('SELECT code FROM auth_codes WHERE email = ? ORDER BY id DESC LIMIT 1').get(email);
      assert.ok(codeRow && codeRow.code);
      const verifyRes = await apiReq('POST', '/api/auth/verify-code', null, { email, code: codeRow.code });
      assert.equal(verifyRes.status, 200);
      const sid = getCookie(verifyRes.headers, 'baseball_session');
      assert.ok(sid);
      sessionCookies.push(`baseball_session=${sid}`);
    }

    const userRow = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
    const activeRows = db.prepare("SELECT id FROM sessions WHERE user_id = ? AND datetime(expires_at) > datetime('now')").all(userRow.id);
    assert.equal(activeRows.length, 5, 'User must have at most 5 active sessions after 6 logins');

    // Oldest session (#0) must be evicted; newest session (#5) must still work
    const oldestMe = await apiReq('GET', '/api/auth/me', sessionCookies[0]);
    assert.equal(oldestMe.data.user, null, 'Oldest session beyond cap must be invalidated');

    const secondMe = await apiReq('GET', '/api/auth/me', sessionCookies[1]);
    assert.equal(secondMe.data.user.email, email, 'Second session within cap must remain valid');

    const newestMe = await apiReq('GET', '/api/auth/me', sessionCookies[5]);
    assert.equal(newestMe.data.user.email, email, 'Newest session must remain valid');
  });

  await t.test('T1.7: Shared-device checkbox triggers temporary 4h session-only cookie across code & magic link', async () => {
    // 1. 6-digit code login with shared_device: true
    const email1 = 'shared_code@sundaypickup.org';
    const send1 = await apiReq('POST', '/api/auth/send-code', null, {
      email: email1,
      name: 'Shared Code Player',
      shared_device: true
    });
    assert.equal(send1.status, 200);

    const auth1 = db.prepare('SELECT * FROM auth_codes WHERE email = ? ORDER BY id DESC LIMIT 1').get(email1);
    assert.equal(auth1.shared_device, 1, 'auth_codes must persist shared_device = 1');

    const verify1 = await apiReq('POST', '/api/auth/verify-code', null, {
      email: email1,
      code: auth1.code,
      shared_device: true
    });
    assert.equal(verify1.status, 200);
    assert.equal(verify1.data.temporarySession, true, 'verify-code response must indicate temporarySession');

    const setCookie1 = typeof verify1.headers.getSetCookie === 'function'
      ? (verify1.headers.getSetCookie().join('; '))
      : (verify1.headers.get('set-cookie') || '');
    assert.ok(!/max-age=/i.test(setCookie1), 'Shared-device cookie must omit Max-Age so it expires on browser close');

    const sid1 = getCookie(verify1.headers, 'baseball_session');
    assert.equal(db.prepare('SELECT * FROM sessions WHERE id = ?').get(sid1), undefined, 'Shared-device raw session ID must not be stored');
    const dbSess1 = db.prepare('SELECT * FROM sessions WHERE id = ?').get(expectedSessionHash(sid1));
    assert.ok(dbSess1, 'Shared-device hashed session row must exist');
    assert.equal(dbSess1.is_temporary, 1, 'Session row must be flagged is_temporary = 1');
    const ttlHours1 = (new Date(dbSess1.expires_at).getTime() - Date.now()) / (1000 * 60 * 60);
    assert.ok(ttlHours1 > 3.5 && ttlHours1 <= 4.1, `Temporary session TTL should be ~4 hours (got ${ttlHours1.toFixed(2)}h)`);

    const me1 = await apiReq('GET', '/api/auth/me', `baseball_session=${sid1}`);
    assert.equal(me1.data.user.sessionIsTemporary, true, '/api/auth/me must report sessionIsTemporary: true');

    // 2. Magic link login inheriting shared_device = 1 from auth_codes
    const email2 = 'shared_magic@sundaypickup.org';
    const send2 = await apiReq('POST', '/api/auth/send-code', null, {
      email: email2,
      name: 'Shared Magic Player',
      shared_device: true
    });
    assert.equal(send2.status, 200);
    const auth2 = db.prepare('SELECT * FROM auth_codes WHERE email = ? ORDER BY id DESC LIMIT 1').get(email2);
    const magic2 = await apiReq('POST', `/api/auth/verify-magic?token=${auth2.token}`);
    assert.equal(magic2.status, 302);
    const setCookie2 = typeof magic2.headers.getSetCookie === 'function'
      ? (magic2.headers.getSetCookie().join('; '))
      : (magic2.headers.get('set-cookie') || '');
    assert.ok(!/max-age=/i.test(setCookie2), 'Shared-device magic-link cookie must omit Max-Age');
    const sid2 = getCookie(magic2.headers, 'baseball_session');
    assert.equal(db.prepare('SELECT * FROM sessions WHERE id = ?').get(sid2), undefined, 'Magic-link raw session ID must not be stored');
    const dbSess2 = db.prepare('SELECT * FROM sessions WHERE id = ?').get(expectedSessionHash(sid2));
    assert.ok(dbSess2, 'Magic-link hashed session row must exist');
    assert.equal(dbSess2.is_temporary, 1, 'Magic-link shared-device session must be marked is_temporary = 1');
  });

  await t.test('T1.8: Sign out of all other devices API + Login/Profile UI controls', async () => {
    // 1. Unauthenticated access to session endpoints must fail closed (401)
    const unauthList = await apiReq('GET', '/api/auth/sessions', null);
    assert.equal(unauthList.status, 401);
    const unauthRevoke = await apiReq('POST', '/api/auth/logout-other-devices', null, {});
    assert.equal(unauthRevoke.status, 401);

    // 2. Create 3 sessions for the same user
    const email = 'multi_device@sundaypickup.org';
    const cookies = [];
    for (let i = 0; i < 3; i++) {
      await apiReq('POST', '/api/auth/send-code', null, { email, name: 'Multi Device' });
      const row = db.prepare('SELECT code FROM auth_codes WHERE email = ? ORDER BY id DESC LIMIT 1').get(email);
      const res = await apiReq('POST', '/api/auth/verify-code', null, { email, code: row.code });
      cookies.push(`baseball_session=${getCookie(res.headers, 'baseball_session')}`);
    }

    const listRes = await apiReq('GET', '/api/auth/sessions', cookies[2]);
    assert.equal(listRes.status, 200);
    assert.equal(listRes.data.activeCount, 3, 'Must report 3 active sessions');
    assert.equal(listRes.data.maxSessions, 5, 'Must report maxSessions cap of 5');
    assert.equal(listRes.data.sessions.filter(s => s.isCurrent).length, 1, 'Exactly one session must be marked isCurrent');

    // 3. Sign out of all other devices from cookies[2]
    const revokeRes = await apiReq('POST', '/api/auth/logout-other-devices', cookies[2], {});
    assert.equal(revokeRes.status, 200);
    assert.equal(revokeRes.data.success, true);
    assert.equal(revokeRes.data.revokedCount, 2, 'Must revoke the 2 other sessions');
    assert.equal(revokeRes.data.activeCount, 1, 'Only 1 active session must remain');

    const meOther0 = await apiReq('GET', '/api/auth/me', cookies[0]);
    const meOther1 = await apiReq('GET', '/api/auth/me', cookies[1]);
    const meCurrent = await apiReq('GET', '/api/auth/me', cookies[2]);
    assert.equal(meOther0.data.user, null, 'Other device #0 must be signed out');
    assert.equal(meOther1.data.user, null, 'Other device #1 must be signed out');
    assert.equal(meCurrent.data.user.email, email, 'Current device must remain signed in');

    // 4. Verify UI controls exist cleanly in login.html/login.js and profile.html/profile.js
    const loginHtml = fs.readFileSync(path.join(ctx.rootDir, 'public', 'login.html'), 'utf8');
    const loginJs = fs.readFileSync(path.join(ctx.rootDir, 'public', 'js', 'login.js'), 'utf8');
    const profileHtml = fs.readFileSync(path.join(ctx.rootDir, 'public', 'profile.html'), 'utf8');
    const profileJs = fs.readFileSync(path.join(ctx.rootDir, 'public', 'js', 'profile.js'), 'utf8');
    assert.ok(loginHtml.includes('id="shared-device"'), 'login.html must include shared-device checkbox');
    assert.ok(loginJs.includes("getElementById('shared-device')"), 'login.js must bind shared-device checkbox');
    assert.ok(profileHtml.includes('id="btn-logout-other-devices"'), 'profile.html must include sign out of all other devices button');
    assert.ok(profileJs.includes("getElementById('btn-logout-other-devices')"), 'profile.js must bind logout-other-devices button');
  });

  await t.test('T1.9: Session ID hashing at rest, raw-row rejection, hash-replay rejection, and hashed cap/logout', async () => {
    const email = `hash_only_${Date.now()}@sundaypickup.org`;
    const uRes = db.prepare("INSERT INTO users (name, email, role, is_admin) VALUES ('Hash Only Tester', ?, 'member', 0)").run(email);
    const userId = Number(uRes.lastInsertRowid);
    const futureExpiry = new Date(Date.now() + 7 * 24 * 3600 * 1000).toISOString();

    // 1. Seed a raw unhashed session directly into SQLite -> must be rejected after cutover (#35)
    const rawStoredId = `raw_unhashed_${crypto.randomBytes(16).toString('hex')}`;
    db.prepare(
      "INSERT INTO sessions (id, user_id, expires_at, created_at) VALUES (?, ?, ?, datetime('now', '-2 minutes'))"
    ).run(rawStoredId, userId, futureExpiry);
    const rawCookie = `baseball_session=${rawStoredId}`;

    const rawMe = await apiReq('GET', '/api/auth/me', rawCookie);
    assert.equal(rawMe.status, 200);
    assert.equal(rawMe.data.user, null, 'Raw unhashed session row in DB must be rejected after #35 cutover');

    const rawSessionsRes = await apiReq('GET', '/api/auth/sessions', rawCookie);
    assert.equal(rawSessionsRes.status, 401, 'Raw unhashed session must be rejected with 401 on protected routes');

    // Clean up synthetic unhashed row before testing session cap
    db.prepare('DELETE FROM sessions WHERE id = ?').run(rawStoredId);

    // 2. Create two hashed sessions via POST /api/auth/verify-code -> stored as sha256:<hex>
    await apiReq('POST', '/api/auth/send-code', null, { email, name: 'Hash Only Tester' });
    const codeRow1 = db.prepare('SELECT code FROM auth_codes WHERE email = ? ORDER BY id DESC LIMIT 1').get(email);
    const verifyRes1 = await apiReq('POST', '/api/auth/verify-code', null, { email, code: codeRow1.code });
    assert.equal(verifyRes1.status, 200);
    const firstRawId = getCookie(verifyRes1.headers, 'baseball_session');
    const firstHashedId = expectedSessionHash(firstRawId);
    const firstCookie = `baseball_session=${firstRawId}`;

    assert.equal(db.prepare('SELECT * FROM sessions WHERE id = ?').get(firstRawId), undefined, 'Raw session token must not be stored in DB');
    assert.ok(db.prepare('SELECT * FROM sessions WHERE id = ?').get(firstHashedId), 'Hashed session token must be stored in DB');

    await apiReq('POST', '/api/auth/send-code', null, { email, name: 'Hash Only Tester' });
    const codeRow2 = db.prepare('SELECT code FROM auth_codes WHERE email = ? ORDER BY id DESC LIMIT 1').get(email);
    const verifyRes2 = await apiReq('POST', '/api/auth/verify-code', null, { email, code: codeRow2.code });
    assert.equal(verifyRes2.status, 200);
    const secondRawId = getCookie(verifyRes2.headers, 'baseball_session');
    const secondHashedId = expectedSessionHash(secondRawId);
    const secondCookie = `baseball_session=${secondRawId}`;

    const activeSessions = await apiReq('GET', '/api/auth/sessions', firstCookie);
    assert.equal(activeSessions.status, 200);
    assert.equal(activeSessions.data.sessions.filter(s => s.isCurrent).length, 1, 'Current hashed session must be marked isCurrent');

    // 3. Hash-replay protection: presenting the DB's sha256:<hex> value directly as cookie must NOT authenticate
    const replayMe = await apiReq('GET', '/api/auth/me', `baseball_session=${secondHashedId}`);
    assert.equal(replayMe.status, 200);
    assert.equal(replayMe.data.user, null, 'Presenting stored sha256: hash as cookie must be rejected');

    // 4. Logout-other-devices from first hashed session preserves it and revokes second hashed session
    const logoutOthers = await apiReq('POST', '/api/auth/logout-other-devices', firstCookie, {});
    assert.equal(logoutOthers.status, 200);
    assert.equal(logoutOthers.data.revokedCount, 1);
    assert.equal((await apiReq('GET', '/api/auth/me', secondCookie)).data.user, null, 'Other hashed session must be revoked');
    assert.equal((await apiReq('GET', '/api/auth/me', firstCookie)).data.user.email, email, 'Current hashed session must stay active');

    // 5. Logout revokes current hashed session cleanly
    const logoutFirst = await apiReq('POST', '/api/auth/logout', firstCookie);
    assert.equal(logoutFirst.status, 200);
    assert.equal(db.prepare('SELECT * FROM sessions WHERE id = ?').get(firstHashedId), undefined, 'Hashed session must be deleted on logout');
    assert.equal((await apiReq('GET', '/api/auth/me', firstCookie)).data.user, null);

    // 6. Cap enforcement: 6 sequential hashed logins -> oldest hashed session evicted, max 5 remain
    const capCookies = [];
    for (let i = 0; i < 6; i++) {
      const rid = `hashed_cap_tok_${i}_${crypto.randomBytes(12).toString('hex')}`;
      db.prepare(
        `INSERT INTO sessions (id, user_id, expires_at, created_at) VALUES (?, ?, ?, datetime('now', '-${10 - i} minutes'))`
      ).run(expectedSessionHash(rid), userId, futureExpiry);
      capCookies.push(`baseball_session=${rid}`);
    }
    // Enforce cap via one more real login
    await apiReq('POST', '/api/auth/send-code', null, { email, name: 'Hash Only Tester' });
    const cRow = db.prepare('SELECT code FROM auth_codes WHERE email = ? ORDER BY id DESC LIMIT 1').get(email);
    const vRes = await apiReq('POST', '/api/auth/verify-code', null, { email, code: cRow.code });
    assert.equal(vRes.status, 200);
    const latestCookie = `baseball_session=${getCookie(vRes.headers, 'baseball_session')}`;

    const remainingCount = db.prepare("SELECT COUNT(*) as c FROM sessions WHERE user_id = ? AND datetime(expires_at) > datetime('now')").get(userId).c;
    assert.equal(remainingCount, 5, 'Hashed sessions must enforce cap of 5');
    assert.equal((await apiReq('GET', '/api/auth/me', capCookies[0])).data.user, null, 'Oldest hashed session must be evicted by cap');
    assert.equal((await apiReq('GET', '/api/auth/me', capCookies[1])).data.user, null, 'Second oldest hashed session must be evicted by cap');
    assert.equal((await apiReq('GET', '/api/auth/me', capCookies[2])).data.user.email, email, 'Newer hashed session within cap must remain valid');
    assert.equal((await apiReq('GET', '/api/auth/me', latestCookie)).data.user.email, email, 'Newest hashed session must remain valid');
  });
});

// ---------------------------------------------------------------------------
// T2: Three-Tier RBAC Permission Guards
// ---------------------------------------------------------------------------

test('T2: Three-Tier RBAC Permission Guards', async (t) => {
  const { seedAdminCookie, seedOrgCookie, seedPlayerCookie, sharedEventId } = ctx;
  await t.test('T2.1: Player attempt to access Organizer route POST /api/events -> 403', async () => {
    const res = await apiReq('POST', '/api/events', seedPlayerCookie, {
      title: 'Unauthorized Game',
      location: 'Central Field',
      event_date: '2026-11-15T12:00:00Z',
      use_default_duties: true
    });
    assert.equal(res.status, 403, 'Player creating event must receive HTTP 403 Forbidden');
    assert.ok(res.data.error.includes('Event Organizer or Administrator'), 'Error must note privilege requirements');
  });

  await t.test('T2.2: Player attempt to access Admin route GET /api/auth/users -> 403', async () => {
    const res = await apiReq('GET', '/api/auth/users', seedPlayerCookie);
    assert.equal(res.status, 403, 'Player accessing user management must receive HTTP 403 Forbidden');
    assert.ok(res.data.error.includes('Admin privileges required'), 'Error must note admin requirement');
  });

  await t.test('T2.3: Unauthenticated attempt to protected routes -> 401', async () => {
    const eventRes = await apiReq('POST', '/api/events', null, { title: 'Anon Game' });
    assert.equal(eventRes.status, 401, 'Anonymous POST /events must return HTTP 401 Unauthorized');

    const usersRes = await apiReq('GET', '/api/auth/users', null);
    assert.equal(usersRes.status, 401, 'Anonymous GET /users must return HTTP 401 Unauthorized');

    const backupRes = await apiReq('GET', '/api/events/admin/backup-db', null);
    assert.equal(backupRes.status, 401, 'Anonymous GET /admin/backup-db must return HTTP 401 Unauthorized');

    const delRes = await apiReq('DELETE', `/api/events/${sharedEventId}`, null);
    assert.equal(delRes.status, 401, 'Anonymous DELETE /events/:id must return HTTP 401 Unauthorized');
  });

  let orgCreatedEventId;
  await t.test('T2.4: Organizer attempt to create event -> 200', async () => {
    const res = await apiReq('POST', '/api/events', seedOrgCookie, {
      title: 'Organizer Sanctioned Game',
      location: 'Prospect Park Field #1',
      event_date: '2026-11-22T12:00:00Z',
      use_default_duties: true
    });
    assert.equal(res.status, 200, 'Organizer creating event must return HTTP 200 OK');
    assert.equal(res.data.success, true);
    assert.ok(res.data.eventId, 'Must return new eventId');
    orgCreatedEventId = res.data.eventId;
  });

  await t.test('T2.5: Organizer attempt to access Admin-only routes -> 403', async () => {
    // 1. GET /api/events/admin/backup-db
    const backupRes = await apiReq('GET', '/api/events/admin/backup-db', seedOrgCookie);
    assert.equal(backupRes.status, 403, 'Organizer downloading DB backup must receive HTTP 403 Forbidden');

    // 2. DELETE /api/events/:id
    const deleteRes = await apiReq('DELETE', `/api/events/${orgCreatedEventId}`, seedOrgCookie);
    assert.equal(deleteRes.status, 403, 'Organizer deleting event must receive HTTP 403 Forbidden');

    // 3. GET /api/auth/users
    const usersRes = await apiReq('GET', '/api/auth/users', seedOrgCookie);
    assert.equal(usersRes.status, 403, 'Organizer listing user directory must receive HTTP 403 Forbidden');

    // 4. PUT /api/events/default-duties
    const dutiesRes = await apiReq('PUT', '/api/events/default-duties', seedOrgCookie, {
      duties: [{ title: 'Unauthorized duty', slots_needed: 1 }]
    });
    assert.equal(dutiesRes.status, 403, 'Organizer modifying default template must receive HTTP 403 Forbidden');
  });

  await t.test('T2.6: Admin access to all endpoints -> 200', async () => {
    // 1. Admin creates event
    const createRes = await apiReq('POST', '/api/events', seedAdminCookie, {
      title: 'Admin Created Event',
      location: 'Yankee Field',
      event_date: '2026-11-29T12:00:00Z',
      use_default_duties: true
    });
    assert.equal(createRes.status, 200, 'Admin can create event');
    const adminEventId = createRes.data.eventId;

    // 2. Admin downloads DB backup
    const backupRes = await apiReq('GET', '/api/events/admin/backup-db', seedAdminCookie);
    assert.equal(backupRes.status, 200, 'Admin can download backup db');

    // 3. Admin lists users
    const usersRes = await apiReq('GET', '/api/auth/users', seedAdminCookie);
    assert.equal(usersRes.status, 200, 'Admin can list users');
    assert.ok(Array.isArray(usersRes.data.users), 'Admin receives users array');

    // 4. Admin updates default duty templates
    const dutiesRes = await apiReq('PUT', '/api/events/default-duties', seedAdminCookie, {
      duties: getDefaultDuties()
    });
    assert.equal(dutiesRes.status, 200, 'Admin can update default duties template');

    // 5. Admin deletes event
    const delRes = await apiReq('DELETE', `/api/events/${adminEventId}`, seedAdminCookie);
    assert.equal(delRes.status, 200, 'Admin can delete event');
  });
});

// ---------------------------------------------------------------------------
// T3: User Role Management & Session Persistence
// ---------------------------------------------------------------------------

test('T3: User Role Management & Session Persistence', async (t) => {
  const { seedAdminId, seedAdminCookie } = ctx;
  let targetPlayerId;
  let targetPlayerCookie;

  await t.test('T3.1: Admin listing accounts via GET /api/auth/users', async () => {
    // Create dedicated player for role changes
    const pRes = db.prepare(`
      INSERT INTO users (name, email, role, is_admin)
      VALUES ('Role Transition User', 'transition@charity.org', 'player', 0)
    `).run();
    targetPlayerId = pRes.lastInsertRowid;
    targetPlayerCookie = `baseball_session=${createSession(targetPlayerId).sessionId}`;

    const res = await apiReq('GET', '/api/auth/users', seedAdminCookie);
    assert.equal(res.status, 200);
    assert.ok(Array.isArray(res.data.users));

    const found = res.data.users.find(u => u.id === targetPlayerId);
    assert.ok(found, 'Target transition user must be listed in users directory');
    assert.equal(found.role, 'player');
  });

  await t.test('T3.2: Admin upgrading player to organizer via PUT /api/auth/users/:id/role', async () => {
    const res = await apiReq('PUT', `/api/auth/users/${targetPlayerId}/role`, seedAdminCookie, {
      role: 'organizer'
    });
    assert.equal(res.status, 200, 'Admin upgrading role must return HTTP 200');
    assert.equal(res.data.success, true);
    assert.equal(res.data.user.role, 'organizer', 'Updated user role must be organizer');

    // Verify in SQLite database
    const userInDb = db.prepare('SELECT role, is_admin FROM users WHERE id = ?').get(targetPlayerId);
    assert.equal(userInDb.role, 'organizer');
    assert.equal(userInDb.is_admin, 0);
  });

  await t.test('T3.3: Upgraded user existing session dynamically reflects role: organizer on GET /api/auth/me without re-login', async () => {
    // Check /me using original session cookie
    const meRes = await apiReq('GET', '/api/auth/me', targetPlayerCookie);
    assert.equal(meRes.status, 200);
    assert.equal(meRes.data.user.role, 'organizer', 'Session must immediately reflect organizer role');
    assert.equal(meRes.data.user.canManageEvents, true, 'User must have canManageEvents permission');
    assert.equal(meRes.data.user.isAdmin, false, 'User is not admin');

    // Confirm upgraded user can immediately post an event
    const postRes = await apiReq('POST', '/api/events', targetPlayerCookie, {
      title: 'Game by Promoted Organizer',
      location: 'Riverside Field #2',
      event_date: '2026-11-20T12:00:00Z',
      use_default_duties: true
    });
    assert.equal(postRes.status, 200, 'Upgraded user must now be allowed to create events');
    assert.ok(postRes.data.eventId);
  });

  await t.test('T3.4: Admin demoting organizer back to member (via legacy player alias)', async () => {
    const demoteRes = await apiReq('PUT', `/api/auth/users/${targetPlayerId}/role`, seedAdminCookie, {
      role: 'player'
    });
    assert.equal(demoteRes.status, 200);
    assert.equal(demoteRes.data.user.role, 'member');

    // Verify session immediately reflects canonical member role without re-login
    const meRes = await apiReq('GET', '/api/auth/me', targetPlayerCookie);
    assert.equal(meRes.status, 200);
    assert.equal(meRes.data.user.role, 'member');
    assert.equal(meRes.data.user.canManageEvents, false);

    // Verify demoted user is now rejected with 403 on event creation
    const postRes = await apiReq('POST', '/api/events', targetPlayerCookie, {
      title: 'Game by Demoted User',
      location: 'Riverside Field #2',
      event_date: '2026-11-20T12:00:00Z',
      use_default_duties: true
    });
    assert.equal(postRes.status, 403, 'Demoted user must be rejected from creating events with HTTP 403');
  });

  await t.test('T3.5: Last-admin demotion protection: verifying 400 when attempting to demote sole admin', async () => {
    // Ensure only 1 admin exists in the database
    const adminCountBefore = db.prepare("SELECT COUNT(*) as c FROM users WHERE role = 'admin' OR is_admin = 1").get().c;
    assert.equal(adminCountBefore, 1, 'Exactly one administrator must exist for last-admin test');

    // Attempt to demote the sole administrator to organizer
    const demoteToOrgRes = await apiReq('PUT', `/api/auth/users/${seedAdminId}/role`, seedAdminCookie, {
      role: 'organizer'
    });
    assert.equal(demoteToOrgRes.status, 400, 'Demoting sole admin to organizer must return HTTP 400');
    assert.ok(demoteToOrgRes.data.error.includes('last remaining administrator'), 'Error must specify last admin protection');

    // Attempt to demote the sole administrator to player
    const demoteToPlayerRes = await apiReq('PUT', `/api/auth/users/${seedAdminId}/role`, seedAdminCookie, {
      role: 'player'
    });
    assert.equal(demoteToPlayerRes.status, 400, 'Demoting sole admin to player must return HTTP 400');
    assert.ok(demoteToPlayerRes.data.error.includes('last remaining administrator'), 'Error must specify last admin protection');

    // Confirm in SQLite that administrator role was untouched
    const adminInDb = db.prepare('SELECT role, is_admin FROM users WHERE id = ?').get(seedAdminId);
    assert.equal(adminInDb.role, 'admin');
    assert.equal(adminInDb.is_admin, 1);
  });

  await t.test('T3.6: Admin User Accounts Table Compact View, Scroll Container & Live Substring Search Filter', async () => {
    const adminHtml = fs.readFileSync(path.join(ctx.rootDir, 'public', 'admin.html'), 'utf8');
    assert.ok(adminHtml.includes('id="admin-user-search-input"'), 'admin.html must contain search filter input');
    assert.ok(adminHtml.includes('id="admin-user-count-display"'), 'admin.html must contain accounts count display');
    assert.ok(adminHtml.includes('id="admin-users-scroll-container"'), 'admin.html must contain scrollable container id');
    assert.ok(adminHtml.includes('class="table-responsive admin-users-scroll-container"'), 'admin.html must have scrollable container class');
    assert.ok(adminHtml.includes('data-table-compact'), 'admin.html accounts table must use data-table-compact class');

    const styleCss = ['style.css', 'style/components.css', 'style/theme-calendar.css', 'style/rsvp-layout.css']
      .map((f) => fs.readFileSync(path.join(ctx.rootDir, 'public', 'css', f), 'utf8')).join('\n');
    assert.ok(styleCss.includes('.admin-users-scroll-container'), 'style.css must define .admin-users-scroll-container');
    assert.ok(styleCss.includes('max-height: 380px'), 'style.css must constrain max-height for user accounts container');
    assert.ok(styleCss.includes('overflow-y: auto'), 'style.css must enable vertical scroll on container');
    assert.ok(styleCss.includes('position: sticky'), 'style.css must anchor table headers with position: sticky');
    assert.ok(styleCss.includes('.data-table-compact'), 'style.css must define compact table styling');
    assert.ok(styleCss.includes('padding: 5px 10px'), 'style.css must compactify vertical padding on table cells');

    const adminJs = ['admin/backup.js', 'admin/events-create.js', 'admin/events-tasks.js', 'admin/users-moderation.js', 'admin/content-media.js', 'admin.js']
      .map((f) => fs.readFileSync(path.join(ctx.rootDir, 'public', 'js', f), 'utf8'))
      .join('\n');
    assert.ok(adminJs.includes('admin-user-search-input'), 'admin.js must query search input');
    assert.ok(adminJs.includes('renderUsersList'), 'admin.js must include renderUsersList function');
    assert.ok(adminJs.includes('indexOf(query)'), 'admin.js must perform case-insensitive substring search for name and email');
    assert.ok(adminJs.includes('Showing '), 'admin.js must display filtered accounts count');
    assert.ok(adminJs.includes('No accounts found matching'), 'admin.js must display clear feedback when 0 accounts match');
  });

  await t.test('T3.7: Access Control & Guest Policy on Admin Page', async () => {
    const adminHtml = fs.readFileSync(path.join(ctx.rootDir, 'public', 'admin.html'), 'utf8');
    assert.ok(adminHtml.includes('id="admin-security-section"'), 'admin.html must contain #admin-security-section');
    assert.ok(adminHtml.includes('Access Control &amp; Guest Policy'), 'admin.html must display Access Control & Guest Policy heading');
    assert.ok(adminHtml.includes('id="setting-require-login"'), 'admin.html must contain require login checkbox');
    assert.ok(adminHtml.includes('id="ban-email-form"'), 'admin.html must contain ban email form');
    assert.ok(adminHtml.includes('id="banned-emails-table-body"'), 'admin.html must contain banned emails table body');
    assert.ok(adminHtml.includes('href="#admin-security-section"'), 'admin.html top nav must link directly to #admin-security-section');
    assert.ok(!adminHtml.includes('href="/login.html#security-management-section"'), 'admin.html must not bounce to login.html for security settings');

    const adminJs = ['admin/backup.js', 'admin/events-create.js', 'admin/events-tasks.js', 'admin/users-moderation.js', 'admin/content-media.js', 'admin.js']
      .map((f) => fs.readFileSync(path.join(ctx.rootDir, 'public', 'js', f), 'utf8'))
      .join('\n');
    assert.ok(adminJs.includes('setupAdminSecurity'), 'admin.js must define setupAdminSecurity');
    assert.ok(adminJs.includes('admin-security-section'), 'admin.js must query #admin-security-section');
    assert.ok(adminJs.includes('API.updateSettings'), 'admin.js must update guest RSVP policy via API');
    assert.ok(adminJs.includes('API.banEmail'), 'admin.js must submit banned email via API');
    assert.ok(adminJs.includes('API.unbanEmail'), 'admin.js must unban email via API');

    assert.ok(!fs.existsSync(path.join(ctx.rootDir, 'public', 'js', 'account-dashboard.js')), 'Redundant account-dashboard.js must be retired');

    const loginHtml = fs.readFileSync(path.join(ctx.rootDir, 'public', 'login.html'), 'utf8');
    const loginJs = fs.readFileSync(path.join(ctx.rootDir, 'public', 'js', 'login.js'), 'utf8');
    assert.ok(loginHtml.includes('href="/admin.html#admin-security-section"'), 'login.html admin-security-link must route to admin page');
    assert.ok(!loginJs.includes('id="security-management-section"'), 'login.js must not host duplicate security management section');
  });

  await t.test('T3.8: Facilitator user role elimination & rejected assignment via PUT /api/auth/users/:id/role', async () => {
    // 1. Attempt to assign role 'facilitator' via API -> must return 400
    const res = await apiReq('PUT', `/api/auth/users/${targetPlayerId}/role`, seedAdminCookie, {
      role: 'facilitator'
    });
    assert.equal(res.status, 400, 'Assigning obsolete facilitator role must return HTTP 400');
    assert.ok(res.data.error.includes('Invalid role'), 'Error message must specify invalid role');

    // 2. Verify admin.js, login.js, and profile.js do not have facilitator role references
    const adminJs = ['admin/backup.js', 'admin/events-create.js', 'admin/events-tasks.js', 'admin/users-moderation.js', 'admin/content-media.js', 'admin.js']
      .map((f) => fs.readFileSync(path.join(ctx.rootDir, 'public', 'js', f), 'utf8'))
      .join('\n');
    assert.ok(!adminJs.includes('value="facilitator"'), 'admin.js must not contain facilitator role option');
    assert.ok(!adminJs.includes("role === 'facilitator'"), 'admin.js must not contain role === facilitator branch');

    const loginHtml = fs.readFileSync(path.join(ctx.rootDir, 'public', 'login.html'), 'utf8');
    const loginJs = fs.readFileSync(path.join(ctx.rootDir, 'public', 'js', 'login.js'), 'utf8');
    assert.ok(!(loginHtml + loginJs).includes("role === 'facilitator'"), 'login page must not contain role === facilitator check');

    const profileHtml = fs.readFileSync(path.join(ctx.rootDir, 'public', 'profile.html'), 'utf8');
    const profileJs = fs.readFileSync(path.join(ctx.rootDir, 'public', 'js', 'profile.js'), 'utf8');
    assert.ok(!(profileHtml + profileJs).includes("role === 'facilitator'"), 'profile page must not contain role === facilitator check');
  });

  await t.test('T3.9: Auto-migration of legacy facilitator role in SQLite to organizer', async () => {
    // Insert a test user with role = 'facilitator' directly
    const legacyEmail = `legacy_facilitator_${Date.now()}@sundaypickup.org`;
    db.prepare("INSERT INTO users (name, email, role, is_admin) VALUES ('Legacy Facilitator', ?, 'facilitator', 0)").run(legacyEmail);
    
    // Verify initial insertion had role 'facilitator'
    const legacyUserBefore = db.prepare("SELECT id, role FROM users WHERE email = ?").get(legacyEmail);
    assert.equal(legacyUserBefore.role, 'facilitator');

    // Run schema / migration logic
    await initDatabase(true);

    // Verify user was migrated to 'organizer'
    const legacyUserAfter = db.prepare("SELECT id, role FROM users WHERE email = ?").get(legacyEmail);
    assert.equal(legacyUserAfter.role, 'organizer', 'Legacy facilitator user must be migrated to organizer');
  });

  await t.test('T3.10: Organizer capability to record and update actual game turnout (actual_attendance)', async () => {
    // 1. Promote player to organizer
    const promoteRes = await apiReq('PUT', `/api/auth/users/${targetPlayerId}/role`, seedAdminCookie, {
      role: 'organizer'
    });
    assert.equal(promoteRes.status, 200);

    // 2. Create a game as organizer
    const createRes = await apiReq('POST', '/api/events', targetPlayerCookie, {
      title: 'Turnout Verification Game',
      location: 'Bushrod Park Field 1',
      event_date: '2026-11-29T20:00:00.000Z',
      use_default_duties: true
    });
    assert.equal(createRes.status, 200);
    const gameId = createRes.data.eventId;

    // 3. Organizer records actual turnout (headcount) via PUT /api/events/:id
    const turnoutRes = await apiReq('PUT', `/api/events/${gameId}`, targetPlayerCookie, {
      actual_attendance: 19
    });
    assert.equal(turnoutRes.status, 200, 'Organizer updating actual_attendance must return HTTP 200');

    // 4. Verify turnout is persisted in database and returned via GET /api/events/:id
    const getRes = await apiReq('GET', `/api/events/${gameId}`);
    assert.equal(getRes.status, 200);
    assert.equal(getRes.data.event.actual_attendance, 19, 'Event actual_attendance must be 19');

    // 5. Demote user to player and verify player CANNOT update turnout
    await apiReq('PUT', `/api/auth/users/${targetPlayerId}/role`, seedAdminCookie, {
      role: 'player'
    });
    const playerAttemptRes = await apiReq('PUT', `/api/events/${gameId}`, targetPlayerCookie, {
      actual_attendance: 22
    });
    assert.equal(playerAttemptRes.status, 403, 'Player attempting to update event actual_attendance must return HTTP 403');
  });

  await t.test('T3.11: Display name formatting renders First L. with collision disambiguation across community UI', async () => {
    const vm = require('node:vm');
    const apiCode = ['api/i18n.js', 'api/theme-banner.js', 'api/ui.js', 'api/endpoints.js', 'api/media-calendar.js', 'api.js']
      .map((rel) => path.join(ctx.rootDir, 'public', 'js', rel))
      .filter((p) => fs.existsSync(p))
      .map((p) => fs.readFileSync(p, 'utf8'))
      .join('\n');
    const navEl = { innerHTML: '' };
    const doc = {
      readyState: 'loading',
      head: { appendChild: () => {} },
      body: { appendChild: () => {} },
      documentElement: { setAttribute: () => {}, removeAttribute: () => {}, classList: { add: () => {}, remove: () => {} } },
      createElement: () => ({ style: {}, setAttribute: () => {}, addEventListener: () => {}, remove: () => {} }),
      getElementById: (id) => (id === 'main-nav' ? navEl : null),
      querySelector: () => null,
      querySelectorAll: () => [],
      addEventListener: () => {}
    };
    const sandbox = {
      window: {
        location: { protocol: 'http:', pathname: '/', search: '', hash: '' },
        localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
        matchMedia: () => ({ matches: false, addEventListener: () => {} }),
        addEventListener: () => {}
      },
      document: doc,
      navigator: { language: 'en-US' },
      localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
      fetch: async () => ({ ok: false, json: async () => ({}) }),
      Intl,
      URL,
      encodeURIComponent,
      decodeURIComponent
    };
    sandbox.window.window = sandbox.window;
    vm.runInNewContext(apiCode, sandbox);
    const API = sandbox.window.API;

    // 1. Single display name formatting & idempotency
    assert.equal(API.formatDisplayName('David Row'), 'David R.');
    assert.equal(API.formatDisplayName('David R.'), 'David R.');
    assert.equal(API.formatDisplayName('Mary Jo Smith'), 'Mary Jo S.');
    assert.equal(API.formatDisplayName('Solo'), 'Solo');
    assert.equal(API.formatDisplayName('', 'Guest'), 'Guest');

    // 2. Group guest list formatting
    assert.equal(API.formatDisplayNameList('Alex Johnson, Jordan Lee'), 'Alex J., Jordan L.');

    // 3. List disambiguation ("First La.") for collisions across distinct people, but not same user twice
    const rosterAbbr = API.abbreviateDisplayNames([
      { user_id: 1, name: 'David Alpha' },
      { user_id: 2, name: 'David Adams' },
      { user_id: 3, name: 'Maria Sanchez' },
      { user_id: 3, name: 'Maria Sanchez' }
    ]);
    assert.deepEqual(rosterAbbr, ['David Al.', 'David Ad.', 'Maria S.', 'Maria S.']);

    // 4. Navbar user badge must display abbreviated name, never full last name
    API.renderNav({ name: 'Morgan Freeman', avatarUrl: null, canManageEvents: false });
    assert.ok(navEl.innerHTML.includes('Morgan F.'), 'Nav badge must display First L.');
    assert.ok(!navEl.innerHTML.includes('Morgan Freeman'), 'Nav badge must not expose full last name');

    // 5. Verify public/community modules wire through display-name formatting
    const appJs = fs.readFileSync(path.join(ctx.rootDir, 'public', 'js', 'app.js'), 'utf8');
    const eventJs = ['event/roster.js', 'event/rsvp.js', 'event/organizer.js', 'event/bp.js', 'event.js']
      .map((f) => fs.readFileSync(path.join(ctx.rootDir, 'public', 'js', f), 'utf8'))
      .join('\n');
    const galleryJs = ['gallery/render.js', 'gallery/upload.js', 'gallery.js'].map((f) => fs.readFileSync(path.join(ctx.rootDir, 'public', 'js', f), 'utf8')).join('\n');
    const clubhouseJs = ['clubhouse/layout.js', 'clubhouse/shell-controls.js', 'clubhouse/reactions.js', 'clubhouse/messages.js', 'clubhouse/composer.js', 'clubhouse/e2ee-ui.js', 'clubhouse/bp-dj.js', 'clubhouse/directory-mod.js', 'clubhouse/panels.js', 'clubhouse.js']
      .map((f) => fs.readFileSync(path.join(ctx.rootDir, 'public', 'js', f), 'utf8'))
      .join('\n');
    assert.ok(appJs.includes('API.formatDisplayName(data.user.name') && appJs.includes('API.formatDisplayName(post.author_name'), 'app.js must abbreviate welcome & post author names');
    assert.ok(eventJs.includes("API.abbreviateDisplayNames(attendees, 'name'") && eventJs.includes("API.abbreviateDisplayNames(comments, 'author_name'") && eventJs.includes("API.abbreviateDisplayNames(signups, 'player_name'"), 'event.js must abbreviate roster, comments, and BP slots');
    assert.ok(eventJs.includes('API.formatDisplayNameList(a.guest_names)'), 'event.js must abbreviate group guest names');
    assert.ok(galleryJs.includes("API.abbreviateDisplayNames(photos, 'contributor_name'") && galleryJs.includes("API.abbreviateDisplayNames(videos, 'contributor_name'"), 'gallery.js must abbreviate contributor names');
    assert.ok(clubhouseJs.includes('abbreviateMemberNames([u].concat(selfMembersList))'), 'clubhouse.js must abbreviate self user card name');
  });

  await t.test('T3.12: Security Hardening Regressions (SQL backup secret filtering & email CRLF rejection)', async () => {
    // Seed sensitive app_settings temporarily to ensure backup-db excludes them
    db.prepare(
      "INSERT OR REPLACE INTO app_settings (key, value) VALUES ('waiver_provenance_secret', 'super-secret-hmac-material')"
    ).run();
    db.prepare(
      "INSERT OR REPLACE INTO app_settings (key, value) VALUES ('appscript_upload_url', 'https://script.google.com/macros/s/secret/exec')"
    ).run();

    const res = await fetch(`${ctx.baseUrl}/api/events/admin/backup-db`, {
      headers: { Cookie: seedAdminCookie }
    });
    assert.equal(res.status, 200, 'Admin SQL backup must return 200');
    const sqlDump = await res.text();
    assert.ok(!sqlDump.includes('super-secret-hmac-material'), 'backup-db must exclude waiver_provenance_secret');
    assert.ok(!sqlDump.includes('https://script.google.com/macros/s/secret/exec'), 'backup-db must exclude appscript_upload_url');

    // Email header / CRLF injection rejection on send-code & ban-email
    const badEmailRes = await apiReq('POST', '/api/auth/send-code', null, {
      email: 'attacker@example.com\r\nBcc:victim@example.com'
    });
    assert.equal(badEmailRes.status, 400, 'send-code must reject CRLF-injected email');

    const badBanRes = await apiReq('POST', '/api/auth/banned-emails', seedAdminCookie, {
      email: 'attacker@example.com\nX-Header:1'
    });
    assert.equal(badBanRes.status, 400, 'banned-emails must reject newline-injected email');
  });

  await t.test('T3.13: Canonical member role and legacy player alias parity at HTTP seam', async () => {
    // 1. Magic-link signup also creates canonical 'member' role
    const magicEmail = `member_magic_${Date.now()}@sundaypickup.org`;
    const sendMagic = await apiReq('POST', '/api/auth/send-code', null, {
      email: magicEmail,
      name: 'Magic Member'
    });
    assert.equal(sendMagic.status, 200);
    const magicCodeRow = db.prepare('SELECT token FROM auth_codes WHERE email = ? ORDER BY id DESC LIMIT 1').get(magicEmail);
    const magicRes = await apiReq('POST', `/api/auth/verify-magic?token=${magicCodeRow.token}`);
    assert.equal(magicRes.status, 302);
    const magicCookie = `baseball_session=${getCookie(magicRes.headers, 'baseball_session')}`;
    const magicMe = await apiReq('GET', '/api/auth/me', magicCookie);
    assert.equal(magicMe.status, 200);
    assert.equal(magicMe.data.user.role, 'member', 'Magic-link signup must create user with canonical role member');
    const magicDbUser = db.prepare('SELECT role FROM users WHERE email = ?').get(magicEmail);
    assert.equal(magicDbUser.role, 'member', 'DB role for new magic-link signup must be member');

    // 2. PUT /api/auth/users/:id/role accepts both 'member' and 'player', storing 'member'
    const promoteRes = await apiReq('PUT', `/api/auth/users/${magicMe.data.user.id}/role`, seedAdminCookie, {
      role: 'organizer'
    });
    assert.equal(promoteRes.status, 200);
    assert.equal(promoteRes.data.user.role, 'organizer');

    const setMemberRes = await apiReq('PUT', `/api/auth/users/${magicMe.data.user.id}/role`, seedAdminCookie, {
      role: 'member'
    });
    assert.equal(setMemberRes.status, 200);
    assert.equal(setMemberRes.data.user.role, 'member');
    assert.equal(db.prepare('SELECT role FROM users WHERE id = ?').get(magicMe.data.user.id).role, 'member');

    await apiReq('PUT', `/api/auth/users/${magicMe.data.user.id}/role`, seedAdminCookie, { role: 'organizer' });
    const setPlayerAliasRes = await apiReq('PUT', `/api/auth/users/${magicMe.data.user.id}/role`, seedAdminCookie, {
      role: 'player'
    });
    assert.equal(setPlayerAliasRes.status, 200);
    assert.equal(setPlayerAliasRes.data.user.role, 'member', 'Assigning player alias must store and return canonical member');
    assert.equal(db.prepare('SELECT role FROM users WHERE id = ?').get(magicMe.data.user.id).role, 'member');

    // 3. Seed one user stored as 'member', one stored as 'player', and one with NULL role
    const memberEmail = `seam_member_${Date.now()}@sundaypickup.org`;
    const legacyEmail = `seam_player_${Date.now()}@sundaypickup.org`;
    const nullRoleEmail = `seam_null_${Date.now()}@sundaypickup.org`;
    const memberIns = db.prepare(
      "INSERT INTO users (name, email, role, is_admin, clubhouse_opted_in) VALUES ('Seam Member', ?, 'member', 0, 1)"
    ).run(memberEmail);
    const legacyIns = db.prepare(
      "INSERT INTO users (name, email, role, is_admin, clubhouse_opted_in) VALUES ('Seam Player', ?, 'player', 0, 1)"
    ).run(legacyEmail);
    const nullIns = db.prepare(
      "INSERT INTO users (name, email, role, is_admin, clubhouse_opted_in) VALUES ('Seam Null', ?, NULL, 0, 1)"
    ).run(nullRoleEmail);

    const memberId = memberIns.lastInsertRowid;
    const legacyId = legacyIns.lastInsertRowid;
    const nullId = nullIns.lastInsertRowid;
    const memberCookie = `baseball_session=${createSession(memberId).sessionId}`;
    const legacyCookie = `baseball_session=${createSession(legacyId).sessionId}`;
    const nullCookie = `baseball_session=${createSession(nullId).sessionId}`;

    // Verify NULL role falls back to canonical 'member'
    const nullMe = await apiReq('GET', '/api/auth/me', nullCookie);
    assert.equal(nullMe.status, 200);
    assert.equal(nullMe.data.user.role, 'member', 'NULL DB role must default to canonical member');

    // Create a Clubhouse-opted-in admin for channel creation tests
    const chAdminIns = db.prepare(
      "INSERT INTO users (name, email, role, is_admin, clubhouse_opted_in) VALUES ('Channel Admin', ?, 'admin', 1, 1)"
    ).run(`ch_admin_${Date.now()}@sundaypickup.org`);
    const chAdminCookie = `baseball_session=${createSession(chAdminIns.lastInsertRowid).sessionId}`;

    // Create a channel with min_role_read='member', min_role_write='member' and one with legacy 'player'
    const chMemberRes = await apiReq('POST', '/api/channels', chAdminCookie, {
      name: `Member Board ${Date.now()}`,
      channel_type: 'text',
      min_role_read: 'member',
      min_role_write: 'member'
    });
    assert.equal(chMemberRes.status, 201, 'POST /api/channels must accept min_role_read/write = member');
    assert.equal(chMemberRes.data.channel.min_role_read, 'member');
    assert.equal(chMemberRes.data.channel.min_role_write, 'member');

    const chAliasRes = await apiReq('POST', '/api/channels', chAdminCookie, {
      name: `Alias Board ${Date.now()}`,
      channel_type: 'text',
      min_role_read: 'player',
      min_role_write: 'player'
    });
    assert.equal(chAliasRes.status, 201, 'POST /api/channels must accept min_role_read/write = player');
    assert.equal(chAliasRes.data.channel.min_role_read, 'member', 'Channel write must normalize player alias to member');
    assert.equal(chAliasRes.data.channel.min_role_write, 'member', 'Channel write must normalize player alias to member');

    // 4. Representative guarded routes: both 'member' and 'player' users get identical allow/deny behavior
    for (const [label, cookie] of [['member', memberCookie], ['player', legacyCookie]]) {
      const me = await apiReq('GET', '/api/auth/me', cookie);
      assert.equal(me.status, 200, `${label}: GET /api/auth/me allowed`);
      assert.equal(me.data.user.isAdmin, false, `${label}: isAdmin must be false`);
      assert.equal(me.data.user.canManageEvents, false, `${label}: canManageEvents must be false`);
      assert.equal(me.data.user.canModerateChat, false, `${label}: canModerateChat must be false`);

      const prof = await apiReq('PUT', '/api/auth/profile', cookie, { name: `Updated ${label}`, bio: 'Test bio' });
      assert.equal(prof.status, 200, `${label}: PUT /api/auth/profile allowed`);

      const sess = await apiReq('GET', '/api/auth/sessions', cookie);
      assert.equal(sess.status, 200, `${label}: GET /api/auth/sessions allowed`);

      const chans = await apiReq('GET', '/api/channels', cookie);
      assert.equal(chans.status, 200, `${label}: GET /api/channels allowed`);
      const slugs = (chans.data.channels || []).map((c) => c.slug);
      assert.ok(slugs.includes('general'), `${label}: sees #general`);
      assert.ok(slugs.includes(chMemberRes.data.channel.slug), `${label}: sees member-gated channel`);
      assert.ok(!slugs.includes('organizers-war-room'), `${label}: does not see #organizers-war-room`);
      assert.ok(!slugs.includes('facilitators-lounge'), `${label}: does not see #facilitators-lounge`);

      const postMsg = await apiReq('POST', `/api/channels/${chMemberRes.data.channel.id}/messages`, cookie, {
        content: `Hello from ${label}`
      });
      assert.equal(postMsg.status, 201, `${label}: POST /api/channels/:id/messages to member channel allowed`);

      const deniedOrgMsg = await apiReq('POST', '/api/channels/organizers-war-room/messages', cookie, {
        content: `Denied from ${label}`
      });
      assert.equal(deniedOrgMsg.status, 403, `${label}: POST /api/channels/organizers-war-room/messages denied`);

      const rsvpRes = await apiReq('POST', `/api/events/${ctx.sharedEventId}/rsvp`, cookie, {
        players_count: 1,
        spectators_count: 0
      });
      assert.equal(rsvpRes.status, 200, `${label}: POST /api/events/:id/rsvp allowed`);

      // Organizer routes denied
      const createEv = await apiReq('POST', '/api/events', cookie, {
        title: `Denied ${label}`,
        location: 'Field',
        event_date: '2026-12-06T20:00:00Z'
      });
      assert.equal(createEv.status, 403, `${label}: POST /api/events denied`);

      const editEv = await apiReq('PUT', `/api/events/${ctx.sharedEventId}`, cookie, { title: 'Denied' });
      assert.equal(editEv.status, 403, `${label}: PUT /api/events/:id denied`);

      // Admin routes denied
      const listUsers = await apiReq('GET', '/api/auth/users', cookie);
      assert.equal(listUsers.status, 403, `${label}: GET /api/auth/users denied`);

      const putRole = await apiReq('PUT', `/api/auth/users/${memberId}/role`, cookie, { role: 'admin' });
      assert.equal(putRole.status, 403, `${label}: PUT /api/auth/users/:id/role denied`);

      const backupDb = await apiReq('GET', '/api/events/admin/backup-db', cookie);
      assert.equal(backupDb.status, 403, `${label}: GET /api/events/admin/backup-db denied`);

      // Moderator routes denied
      const modReports = await apiReq('GET', '/api/moderation/reports', cookie);
      assert.equal(modReports.status, 403, `${label}: GET /api/moderation/reports denied`);

      const modUsers = await apiReq('GET', '/api/moderation/users', cookie);
      assert.equal(modUsers.status, 403, `${label}: GET /api/moderation/users denied`);

      const createBoard = await apiReq('POST', '/api/channels', cookie, {
        name: `Denied Board ${label}`,
        channel_type: 'text'
      });
      assert.equal(createBoard.status, 403, `${label}: POST /api/channels denied`);
    }

    // Verify existing 'player' DB row was NOT rewritten by any migration or read
    assert.equal(db.prepare('SELECT role FROM users WHERE id = ?').get(legacyId).role, 'player', 'Legacy player row must not be rewritten');

    // Verify admin listing includes both member and player accounts
    const adminUsers = await apiReq('GET', '/api/auth/users', seedAdminCookie);
    assert.equal(adminUsers.status, 200);
    assert.ok(adminUsers.data.users.some((u) => u.id === memberId));
    assert.ok(adminUsers.data.users.some((u) => u.id === legacyId));

    // Verify shared API.isMemberRole helper and admin UI dropdown compatibility
    const apiCode = ['api/i18n.js', 'api/theme-banner.js', 'api/ui.js', 'api/endpoints.js', 'api/media-calendar.js', 'api.js']
      .map((rel) => path.join(ctx.rootDir, 'public', 'js', rel))
      .filter((p) => fs.existsSync(p))
      .map((p) => fs.readFileSync(p, 'utf8'))
      .join('\n');
    const vm = require('node:vm');
    const sandbox = {
      window: {
        location: { protocol: 'http:', pathname: '/', search: '', hash: '' },
        localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
        matchMedia: () => ({ matches: false, addEventListener: () => {} }),
        addEventListener: () => {}
      },
      document: {
        readyState: 'loading',
        head: { appendChild: () => {} },
        body: { appendChild: () => {} },
        documentElement: { setAttribute: () => {}, removeAttribute: () => {}, classList: { add: () => {}, remove: () => {} } },
        createElement: () => ({ style: {}, setAttribute: () => {}, addEventListener: () => {}, remove: () => {} }),
        getElementById: () => null,
        querySelector: () => null,
        querySelectorAll: () => [],
        addEventListener: () => {}
      },
      navigator: { language: 'en-US' },
      localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
      fetch: async () => ({ ok: false, json: async () => ({}) }),
      Intl,
      URL,
      encodeURIComponent,
      decodeURIComponent
    };
    sandbox.window.window = sandbox.window;
    vm.runInNewContext(apiCode, sandbox);
    assert.equal(typeof sandbox.window.API.isMemberRole, 'function', 'API.isMemberRole must exist');
    assert.equal(sandbox.window.API.isMemberRole('member'), true);
    assert.equal(sandbox.window.API.isMemberRole('player'), true);
    assert.equal(sandbox.window.API.isMemberRole('organizer'), false);
    assert.equal(sandbox.window.API.isMemberRole('admin'), false);
  });

  await t.test('Wave1: Calling POST /api/auth/send-code twice does not bypass DELETE /api/auth/me re-auth', async () => {
    const meRes = await apiReq('GET', '/api/auth/me', ctx.seedPlayerCookie);
    assert.equal(meRes.status, 200);
    const email = meRes.data.user.email;
    const r1 = await apiReq('POST', '/api/auth/send-code', ctx.seedPlayerCookie, { email });
    assert.equal(r1.status, 200);
    const r2 = await apiReq('POST', '/api/auth/send-code', ctx.seedPlayerCookie, { email });
    assert.equal(r2.status, 200);

    const delRes = await apiReq('DELETE', '/api/auth/me', ctx.seedPlayerCookie, {});
    assert.equal(delRes.status, 403);
    assert.equal(delRes.data.requiresReauth, true);
  });
});

// ---------------------------------------------------------------------------
// T4: 1-Click Sunday Game Creation
// ---------------------------------------------------------------------------

};
