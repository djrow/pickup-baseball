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
 * Dedicated Verification Suite for Inbound Email -> Clubhouse `#announcements` (Resend Receiving):
 * - Pure parsing/cleaning helpers (addresses, BCC recipients, SPF/DKIM/DMARC, signatures, HTML fallback)
 * - Svix-verified POST /api/webhooks/resend `email.received` security gates (recipient, sender, DKIM/DMARC/SPF, auto-reply)
 * - Atomic deduplication via chat_meta
 * - Web Push notification delivery to `notify_announcements = 1` subscribers
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { app } = require('../../src/app/index.js');
const { createD1Adapter } = require('../../src/d1-sqlite.js');

const b64u = (u) => Buffer.from(u).toString('base64url');

function createSvixHeaders(secret, rawBody, timestampSec, msgId) {
  const ts = String(timestampSec);
  const toSign = `${msgId}.${ts}.${rawBody}`;
  const keyBytes = secret.startsWith('whsec_')
    ? Buffer.from(secret.slice(6), 'base64')
    : Buffer.from(secret, 'utf8');
  const sig = crypto.createHmac('sha256', keyBytes).update(toSign).digest('base64');
  return {
    'svix-id': msgId,
    'svix-timestamp': ts,
    'svix-signature': `v1,${sig}`
  };
}

module.exports = function registerInboundEmailAnnouncementTests(ctx) {
  const { db, chatDb } = ctx || {};

  test('Inbound Email -> Clubhouse #announcements (Resend Receiving)', async (t) => {
    const inboundMod = await import('../../src/app/inbound-email.js');
    const {
      extractEmailAddress,
      collectRecipientAddresses,
      verifyInboundEmailAuth,
      htmlToPlainText,
      cleanEmailBodyText,
      formatAnnouncementMessage
    } = inboundMod;

    await t.test('1. Pure helpers parse addresses, BCC recipients, auth results, and clean text', () => {
      assert.equal(extractEmailAddress('David Rowland <PickupBaseballFoundation@Gmail.com>'), 'pickupbaseballfoundation@gmail.com');
      assert.equal(extractEmailAddress('bare@example.org'), 'bare@example.org');
      assert.equal(extractEmailAddress(''), '');

      const recips = collectRecipientAddresses(
        { to: ['pickupbaseballfoundation@gmail.com'], bcc: ['announcements-secret@abc.resend.app'] },
        { received_for: ['Announcements-Secret@abc.resend.app'], headers: { 'Delivered-To': 'other@example.com' } }
      );
      assert.equal(recips.has('announcements-secret@abc.resend.app'), true);
      assert.equal(recips.has('other@example.com'), true);

      assert.equal(verifyInboundEmailAuth({ authentication: { spf: 'pass', dkim: 'pass', dmarc: 'pass' } }).ok, true);
      assert.equal(verifyInboundEmailAuth({ authentication: { spf: 'pass', dkim: 'fail', dmarc: 'pass' } }).ok, false);
      assert.equal(verifyInboundEmailAuth({ authentication: { spf: 'pass', dkim: 'pass', dmarc: 'none' } }).ok, false);
      assert.equal(verifyInboundEmailAuth({
        headers: { 'Authentication-Results': 'mx.resend.com; dkim=pass header.d=gmail.com; spf=pass; dmarc=pass' }
      }).ok, true);
      assert.equal(verifyInboundEmailAuth({
        headers: {
          'Authentication-Results': [
            'mx.resend.com; dkim=fail header.d=gmail.com; spf=fail; dmarc=fail',
            'forged.example.com; dkim=pass header.d=gmail.com; spf=pass; dmarc=pass'
          ]
        }
      }).ok, false, 'Topmost failed Authentication-Results must not be bypassed by a lower forged pass header');
      assert.equal(verifyInboundEmailAuth({
        headers: { 'Authentication-Results': 'mx.resend.com; dkim=pass; spf=pass; dmarc=pass; spf=softfail' }
      }).ok, false, 'Any failure token in Authentication-Results must reject auth');
      assert.equal(verifyInboundEmailAuth({}).ok, false);

      const cleaned = cleanEmailBodyText(
        'Sunday game is ON at 12pm!\r\nRSVP here: https://www.pickupbaseballfoundation.org\r\n\r\n\r\n\r\n-- \r\nDavid Rowland\r\nSent from Gmail'
      );
      assert.equal(cleaned, 'Sunday game is ON at 12pm!\nRSVP here: https://www.pickupbaseballfoundation.org');

      const strippedQuote = cleanEmailBodyText(
        'Quick update: field 2 is dry.\n\nOn Sat, Dec 5, 2026 at 8:00 AM David wrote:\n> Previous email'
      );
      assert.equal(strippedQuote, 'Quick update: field 2 is dry.');

      const fromHtml = htmlToPlainText(
        '<style>.x{color:red}</style><p>Game on! <a href="https://www.pickupbaseballfoundation.org/event.html">RSVP now</a></p><p>Bring water.</p>'
      );
      assert.equal(
        formatAnnouncementMessage('Sunday Game Update', '', fromHtml),
        '📣 Sunday Game Update\n\nGame on! RSVP now (https://www.pickupbaseballfoundation.org/event.html)\nBring water.'
      );

      // Regression checks for CodeQL #53/#54/#55: no double-unescaping, spaced </script >, nested tags
      assert.equal(htmlToPlainText('<p>&amp;lt;b&amp;gt;safe&amp;lt;/b&amp;gt;</p>').trim(), '&lt;b&gt;safe&lt;/b&gt;');
      assert.equal(htmlToPlainText('<script>alert(1)</script ><p>Play ball!</p>').trim(), 'Play ball!');
      const nestedOut = htmlToPlainText('<scr<script>ipt>alert(1)</script>Hello');
      assert.ok(!nestedOut.toLowerCase().includes('<script') && nestedOut.includes('Hello'));
    });

    if (!db || !chatDb) return;

    const baseballD1 = (ctx && (ctx.baseballD1 || ctx.d1)) || createD1Adapter(db);
    const chatD1 = (ctx && ctx.chatD1) || createD1Adapter(chatDb);
    const testSecret = ['whsec', Buffer.from('test-inbound-svix-secret-key').toString('base64')].join('_');
    const secretRecipient = 'announcements-9f8e7d6c@test123.resend.app';
    const allowedSender = 'pickupbaseballfoundation@gmail.com';

    // Ensure admin user matching allowedSender and a push-subscribed player exist in BASEBALL_DB
    const existingAdmin = db.prepare('SELECT id FROM users WHERE LOWER(email) = ?').get(allowedSender);
    let adminUserId = existingAdmin ? existingAdmin.id : null;
    if (!adminUserId) {
      const ins = db.prepare(
        "INSERT INTO users (email, name, role, is_admin, clubhouse_opted_in) VALUES (?, ?, 'admin', 1, 1)"
      ).run(allowedSender, 'David Rowland');
      adminUserId = Number(ins.lastInsertRowid);
    }

    const pushPlayerEmail = `push-announce-${Date.now()}@example.com`;
    const pushPlayerIns = db.prepare(
      "INSERT INTO users (email, name, role, is_admin, clubhouse_opted_in) VALUES (?, ?, 'member', 0, 1)"
    ).run(pushPlayerEmail, 'Announce Subscriber');
    const pushPlayerId = Number(pushPlayerIns.lastInsertRowid);

    const silentPlayerEmail = `push-silent-${Date.now()}@example.com`;
    const silentPlayerIns = db.prepare(
      "INSERT INTO users (email, name, role, is_admin, clubhouse_opted_in) VALUES (?, ?, 'member', 0, 1)"
    ).run(silentPlayerEmail, 'Silent Member');
    const silentPlayerId = Number(silentPlayerIns.lastInsertRowid);

    const vapidKp = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
    const vapidPubRaw = new Uint8Array(await crypto.subtle.exportKey('raw', vapidKp.publicKey));
    const vapidPrivJwk = await crypto.subtle.exportKey('jwk', vapidKp.privateKey);
    const subKp = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
    const subPubRaw = new Uint8Array(await crypto.subtle.exportKey('raw', subKp.publicKey));
    const subAuth = crypto.getRandomValues(new Uint8Array(16));

    const pushEndpointYes = `https://push.example.test/announce-yes-${Date.now()}`;
    const pushEndpointNo = `https://push.example.test/announce-no-${Date.now()}`;
    db.prepare(`
      INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth, notify_announcements, quiet_enabled, hide_previews)
      VALUES (?, ?, ?, ?, 1, 0, 0)
    `).run(pushPlayerId, pushEndpointYes, b64u(subPubRaw), b64u(subAuth));
    db.prepare(`
      INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth, notify_announcements, quiet_enabled, hide_previews)
      VALUES (?, ?, ?, ?, 0, 0, 0)
    `).run(silentPlayerId, pushEndpointNo, b64u(subPubRaw), b64u(subAuth));

    const baseEnv = {
      RESEND_WEBHOOK_SECRET: testSecret,
      RESEND_RECEIVING_API_KEY: 're_test_receiving_key',
      ADMIN_EMAIL: allowedSender,
      ADMIN_NAME: 'David Rowland',
      INBOUND_ANNOUNCEMENTS_RECIPIENT: secretRecipient,
      VAPID_PUBLIC_KEY: b64u(vapidPubRaw),
      VAPID_PRIVATE_KEY: vapidPrivJwk.d,
      VAPID_SUBJECT: 'mailto:pickupbaseballfoundation@gmail.com',
      BASEBALL_DB: baseballD1,
      DB: baseballD1,
      CHAT_DB: chatD1
    };

    const sendWebhook = async (payloadObj, envOverride = {}, msgId = `svix_${Date.now()}_${Math.random().toString(36).slice(2)}`) => {
      const rawBody = JSON.stringify(payloadObj);
      const now = Math.floor(Date.now() / 1000);
      const headers = createSvixHeaders(testSecret, rawBody, now, msgId);
      return app.request('/api/webhooks/resend', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: rawBody
      }, { ...baseEnv, ...envOverride });
    };

    await t.test('2. Ignores email.received when INBOUND_ANNOUNCEMENTS_RECIPIENT is unset', async () => {
      const res = await sendWebhook(
        { type: 'email.received', data: { email_id: 'email_unconfigured_1', from: allowedSender, to: [secretRecipient] } },
        { INBOUND_ANNOUNCEMENTS_RECIPIENT: '' }
      );
      assert.equal(res.status, 200);
      const data = await res.json();
      assert.equal(data.ignored, 'inbound_announcements_not_configured');
    });

    await t.test('3. Rejects unauthorized sender, spoofed DKIM/DMARC, wrong recipient, and auto-replies', async () => {
      const origFetch = globalThis.fetch;
      let fetchCalls = 0;
      const mockEmailMap = new Map([
        ['email_spoof_dkim', {
          id: 'email_spoof_dkim',
          from: allowedSender,
          to: [secretRecipient],
          subject: 'Fake announcement',
          text: 'Spoofed!',
          authentication: { spf: 'pass', dkim: 'fail', dmarc: 'fail' },
          message_id: '<spoof-dkim@example.com>'
        }],
        ['email_wrong_recip', {
          id: 'email_wrong_recip',
          from: allowedSender,
          to: ['other@test123.resend.app'],
          subject: 'Wrong recipient',
          text: 'Should not post',
          authentication: { spf: 'pass', dkim: 'pass', dmarc: 'pass' },
          message_id: '<wrong-recip@example.com>'
        }],
        ['email_auto_reply', {
          id: 'email_auto_reply',
          from: allowedSender,
          to: [secretRecipient],
          subject: 'Out of office',
          text: 'I am away.',
          headers: { 'auto-submitted': 'auto-replied' },
          authentication: { spf: 'pass', dkim: 'pass', dmarc: 'pass' },
          message_id: '<ooo@example.com>'
        }]
      ]);

      globalThis.fetch = async (url) => {
        fetchCalls++;
        const id = String(url).split('/').pop();
        const found = mockEmailMap.get(id);
        return new Response(JSON.stringify(found || {}), {
          status: found ? 200 : 404,
          headers: { 'Content-Type': 'application/json' }
        });
      };

      try {
        // Unauthorized sender rejected before even calling Resend API
        const resStranger = await sendWebhook({
          type: 'email.received',
          data: { email_id: 'email_stranger_1', from: 'attacker@evil.example', to: [secretRecipient] }
        });
        assert.equal(resStranger.status, 200);
        assert.equal((await resStranger.json()).ignored, 'unauthorized_sender');
        assert.equal(fetchCalls, 0);

        // Spoofed From with failed DKIM/DMARC rejected
        const resSpoof = await sendWebhook({
          type: 'email.received',
          data: { email_id: 'email_spoof_dkim', from: allowedSender, to: [secretRecipient] }
        });
        assert.equal(resSpoof.status, 200);
        assert.equal((await resSpoof.json()).ignored, 'email_auth_failed');

        // Wrong recipient rejected
        const resRecip = await sendWebhook({
          type: 'email.received',
          data: { email_id: 'email_wrong_recip', from: allowedSender, to: ['other@test123.resend.app'] }
        });
        assert.equal(resRecip.status, 200);
        assert.equal((await resRecip.json()).ignored, 'recipient_mismatch');

        // Auto-submitted reply ignored
        const resAuto = await sendWebhook({
          type: 'email.received',
          data: { email_id: 'email_auto_reply', from: allowedSender, to: [secretRecipient] }
        });
        assert.equal(resAuto.status, 200);
        assert.equal((await resAuto.json()).ignored, 'auto_submitted');
      } finally {
        globalThis.fetch = origFetch;
      }
    });

    await t.test('4. Posts authenticated BCC email to #announcements, triggers announcement push, and deduplicates retries', async () => {
      const origFetch = globalThis.fetch;
      const pushedEndpoints = [];
      const emailId = `email_valid_${Date.now()}`;
      const rfcMessageId = `<sunday-announce-${Date.now()}@mail.gmail.com>`;

      globalThis.fetch = async (url) => {
        const u = String(url);
        if (u.startsWith('https://api.resend.com/emails/receiving/')) {
          return new Response(JSON.stringify({
            id: emailId,
            from: `David Rowland <${allowedSender}>`,
            to: ['undisclosed-recipients:;'],
            received_for: [secretRecipient],
            subject: 'Sunday Baseball at 12pm!',
            text: 'Hey everyone,\r\n\r\nGame is ON tomorrow at noon! RSVP at https://www.pickupbaseballfoundation.org\r\n\r\n-- \r\nDavid',
            html: '<p>Game is ON tomorrow at noon!</p>',
            authentication: { spf: 'pass', dkim: 'pass', dmarc: 'pass' },
            message_id: rfcMessageId
          }), { status: 200, headers: { 'Content-Type': 'application/json' } });
        }
        if (u.startsWith('https://push.example.test/')) {
          pushedEndpoints.push(u);
          return new Response('', { status: 201 });
        }
        return new Response('Not found', { status: 404 });
      };

      try {
        const res = await sendWebhook({
          type: 'email.received',
          data: {
            email_id: emailId,
            message_id: rfcMessageId,
            from: `David Rowland <${allowedSender}>`,
            to: [secretRecipient],
            subject: 'Sunday Baseball at 12pm!'
          }
        });
        assert.equal(res.status, 201);
        const data = await res.json();
        assert.equal(data.ok, true);
        assert.equal(data.posted, true);
        assert.equal(data.channel, 'announcements');
        assert.ok(data.message_id > 0);

        const row = chatDb.prepare('SELECT * FROM messages WHERE id = ?').get(data.message_id);
        assert.ok(row);
        assert.equal(row.author_id, adminUserId);
        assert.equal(row.author_name, 'David Rowland');
        assert.equal(row.author_role, 'admin');
        assert.equal(
          row.content,
          '📣 Sunday Baseball at 12pm!\n\nHey everyone,\n\nGame is ON tomorrow at noon! RSVP at https://www.pickupbaseballfoundation.org'
        );
        const meta = JSON.parse(row.metadata_json);
        assert.equal(meta.source, 'email');
        assert.equal(meta.email_id, emailId);

        // Give scheduled async push task a moment to complete in Node
        await new Promise((r) => setTimeout(r, 80));
        assert.equal(pushedEndpoints.includes(pushEndpointYes), true);
        assert.equal(pushedEndpoints.includes(pushEndpointNo), false);

        // Webhook retry with same message_id must deduplicate and not insert a second row
        const beforeCount = chatDb.prepare('SELECT COUNT(*) as c FROM messages WHERE channel_id = ?').get(row.channel_id).c;
        const retryRes = await sendWebhook({
          type: 'email.received',
          data: {
            email_id: emailId,
            message_id: rfcMessageId,
            from: allowedSender,
            to: [secretRecipient],
            subject: 'Sunday Baseball at 12pm!'
          }
        });
        assert.equal(retryRes.status, 200);
        const retryData = await retryRes.json();
        assert.equal(retryData.ok, true);
        assert.equal(retryData.duplicate, true);
        const afterCount = chatDb.prepare('SELECT COUNT(*) as c FROM messages WHERE channel_id = ?').get(row.channel_id).c;
        assert.equal(afterCount, beforeCount);
      } finally {
        globalThis.fetch = origFetch;
      }
    });

    await t.test('5. Returns 503 when Resend Receiving API key lacks permission (401/403)', async () => {
      const origFetch = globalThis.fetch;
      globalThis.fetch = async () => new Response(JSON.stringify({ message: 'Forbidden' }), { status: 403 });
      try {
        const res = await sendWebhook({
          type: 'email.received',
          data: { email_id: 'email_403_test', from: allowedSender, to: [secretRecipient] }
        });
        assert.equal(res.status, 503);
        const data = await res.json();
        assert.equal(data.code, 'INTERNAL_ERROR');
      } finally {
        globalThis.fetch = origFetch;
      }
    });
  });
};
