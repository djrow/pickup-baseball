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
 * @fileoverview Member profile, consents, Clubhouse opt-in, walk-up music/clips, and avatar routes for `/api/auth`.
 * @module routes/auth/profile-media
 */

import { Hono } from 'hono';
import { resolveConfig } from '../../config.js';
import {
  arrayBufferToBase64,
  base64ToUint8Array,
  stripJpegMetadata,
  isValidRasterImageBuffer,
  checkRateLimit,
  requireAuth,
  purgeUserSessionCache
} from '../../security.js';
import { logEvent } from '../../errors.js';
import { isGDriveConfigured, uploadGDriveBytes, streamGDriveFile, getGDriveFileMetadata, deleteGDriveFile, serveByteRangeResponse } from '../../gdrive.js';
import { resolveStorageProvider, r2StorageAdapter } from '../../storage/index.js';
import { generateToken } from '../../security.js';
import {
  CONSENT_TYPES,
  getConsentPolicyMetadata,
  parseOptionalBoolean,
  recordConsentChange
} from '../../consent.js';
import { sanitizeWalkupSongPayload } from './helpers.js';

export const authProfileMediaRouter = /** @type {AppHono} */ (new Hono());

const MEMBER_CONSENT_SPECS = [
  { snake: 'roster_visibility', camel: 'rosterVisibility', consentType: CONSENT_TYPES.ROSTER_VISIBILITY, defaultVal: 0 },
  { snake: 'profile_sharing', camel: 'profileSharing', consentType: CONSENT_TYPES.PROFILE_SHARING, defaultVal: 0 },
  { snake: 'notify_rsvp_confirm', camel: 'notifyRsvpConfirm', consentType: CONSENT_TYPES.NOTIFY_RSVP_CONFIRM, defaultVal: 1 },
  { snake: 'notify_rainouts', camel: 'notifyRainouts', consentType: CONSENT_TYPES.NOTIFY_RAINOUTS, defaultVal: 1 },
  { snake: 'notify_event_reminders', camel: 'notifyEventReminders', consentType: CONSENT_TYPES.NOTIFY_EVENT_REMINDERS, defaultVal: 1 },
  { snake: 'notify_community_updates', camel: 'notifyCommunityUpdates', consentType: CONSENT_TYPES.NOTIFY_COMMUNITY_UPDATES, defaultVal: 0 }
];

async function applyMemberProfileAndConsents(db, user, body, profileFields, env = null) {
  /** @type {Record<string, any> | null} */
  const currentRow = await db.prepare(`
    SELECT
      COALESCE(roster_visibility, 0) as roster_visibility,
      COALESCE(profile_sharing, 0) as profile_sharing,
      COALESCE(notify_rsvp_confirm, 1) as notify_rsvp_confirm,
      COALESCE(notify_rainouts, 1) as notify_rainouts,
      COALESCE(notify_event_reminders, 1) as notify_event_reminders,
      COALESCE(notify_community_updates, 0) as notify_community_updates
    FROM users
    WHERE id = ?
  `).bind(user.id).first();

  const nextValues = Object.create(null);
  const transitions = [];

  for (const spec of MEMBER_CONSENT_SPECS) {
    const rawCurrent = currentRow && currentRow[spec.snake] !== undefined ? Number(currentRow[spec.snake]) : spec.defaultVal;
    const prevVal = rawCurrent ? 1 : 0;
    const rawInput = body && body[spec.snake] !== undefined ? body[spec.snake] : (body ? body[spec.camel] : undefined);
    const parsed = parseOptionalBoolean(rawInput);
    const nextVal = parsed !== undefined ? (parsed ? 1 : 0) : prevVal;
    nextValues[spec.snake] = nextVal;
    if (nextVal !== prevVal) {
      transitions.push({ consentType: spec.consentType, granted: Boolean(nextVal) });
    }
  }

  if (profileFields) {
    await db.prepare(`
      UPDATE users
      SET name = ?, bio = ?, walkup_song = ?,
          roster_visibility = ?, profile_sharing = ?,
          notify_rsvp_confirm = ?, notify_rainouts = ?,
          notify_event_reminders = ?, notify_community_updates = ?
      WHERE id = ?
    `).bind(
      profileFields.cleanName,
      profileFields.cleanBio,
      profileFields.cleanWalkupSong,
      nextValues.roster_visibility,
      nextValues.profile_sharing,
      nextValues.notify_rsvp_confirm,
      nextValues.notify_rainouts,
      nextValues.notify_event_reminders,
      nextValues.notify_community_updates,
      user.id
    ).run();
    user.name = profileFields.cleanName;
    user.bio = profileFields.cleanBio;
    user.walkup_song = profileFields.cleanWalkupSong;
  } else {
    await db.prepare(`
      UPDATE users
      SET roster_visibility = ?, profile_sharing = ?,
          notify_rsvp_confirm = ?, notify_rainouts = ?,
          notify_event_reminders = ?, notify_community_updates = ?
      WHERE id = ?
    `).bind(
      nextValues.roster_visibility,
      nextValues.profile_sharing,
      nextValues.notify_rsvp_confirm,
      nextValues.notify_rainouts,
      nextValues.notify_event_reminders,
      nextValues.notify_community_updates,
      user.id
    ).run();
  }

  for (const spec of MEMBER_CONSENT_SPECS) {
    const val = nextValues[spec.snake];
    user[spec.camel] = Boolean(val);
    user[spec.snake] = val;
  }

  for (const tr of transitions) {
    await recordConsentChange(db, {
      subjectType: 'member',
      userId: user.id,
      consentType: tr.consentType,
      granted: tr.granted
    }, env);
  }

  await purgeUserSessionCache(db, user.id);
}

authProfileMediaRouter.put('/profile', requireAuth, async (c) => {
  const user = c.get('user');
  const db = c.env && (c.env.BASEBALL_DB || c.env.DB);
  if (!db) return c.json({ error: 'Database unavailable.' }, 500);
  try {
    const body = await /** @type {any} */ (c.req).json();
    const { name, bio, walkup_song } = body || {};
    if (!name || !String(name).trim()) {
      return c.json({ error: 'Name cannot be empty.' }, 400);
    }
    const cleanName = String(name).trim().slice(0, 120);
    const cleanBio = String(bio || '').trim().slice(0, 280);
    const cleanWalkupSong = sanitizeWalkupSongPayload(walkup_song);

    const prevRow = await db.prepare('SELECT walkup_song FROM users WHERE id = ?').bind(user.id).first();
    const prevWalkupSong = prevRow && prevRow.walkup_song ? String(prevRow.walkup_song) : '';

    await applyMemberProfileAndConsents(db, user, body || {}, { cleanName, cleanBio, cleanWalkupSong }, c.env);

    // Best-effort cleanup of replaced walk-up audio clip if unreferenced elsewhere
    const oldClipMatch = prevWalkupSong.match(/\/api\/auth\/walkup-clip\/([A-Za-z0-9_-]{8,128})/);
    if (oldClipMatch && oldClipMatch[1] && !String(cleanWalkupSong || '').includes(oldClipMatch[1])) {
      const oldId = oldClipMatch[1];
      const clipPattern = `%/api/auth/walkup-clip/${oldId}%`;
      const otherUserRef = await db.prepare('SELECT 1 FROM users WHERE id != ? AND walkup_song LIKE ? LIMIT 1')
        .bind(user.id, clipPattern).first().catch(() => null);
      const otherBpRef = await db.prepare('SELECT 1 FROM batting_practice_signups WHERE walkup_song LIKE ? LIMIT 1')
        .bind(clipPattern).first().catch(() => null);
      if (!otherUserRef && !otherBpRef) {
        if (oldId.startsWith('r2clip_')) {
          await r2StorageAdapter.deleteObject(c.env, { objectKey: `walkup-clips/${oldId}` }).catch(() => {});
        } else if (isGDriveConfigured(c.env)) {
          await deleteGDriveFile(c.env, oldId).catch(() => {});
        }
      }
    }

    return c.json({ success: true, message: 'Profile updated successfully.', user });
  } catch (err) {
    console.error('[Auth] Error updating profile:', err);
    return c.json({ error: 'Failed to update profile.' }, 500);
  }
});

authProfileMediaRouter.get('/music-search', requireAuth, async (c) => {
  const user = c.get('user');
  const db = c.env && (c.env.BASEBALL_DB || c.env.DB);
  if (db) {
    const rl = await checkRateLimit(db, `music_search:${user.id}`, 30, 60, c.env);
    if (!rl.allowed) return c.json({ error: 'Too many requests. Please wait a moment.' }, 429);
  }
  const q = String(c.req.query('q') || '').trim().slice(0, 100);
  if (q.length < 2) {
    return c.json({ results: [] });
  }
  const makeFetchOpts = () => {
    const opts = {
      headers: {
        Accept: 'application/json',
        'User-Agent': 'CommunityHub/1.0'
      }
    };
    if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') {
      opts.signal = AbortSignal.timeout(2500);
    }
    return opts;
  };

  // Run Deezer and iTunes searches in parallel so slow/blocked Deezer egress never stalls autocomplete
  const fetchDeezer = async () => {
    try {
      const deezerUrl = `https://api.deezer.com/search?q=${encodeURIComponent(q)}&limit=6`;
      const dzResp = await fetch(deezerUrl, makeFetchOpts());
      if (!dzResp.ok) return [];
      const dzData = JSON.parse(await dzResp.text());
      const dzList = Array.isArray(dzData && dzData.data) ? dzData.data : [];
      return dzList
        .filter((item) => item && item.title && item.artist && item.artist.name)
        .map((item) => {
          const trackName = String(item.title).slice(0, 80);
          const artistName = String(item.artist.name).slice(0, 60);
          const albumName = (item.album && typeof item.album.title === 'string') ? String(item.album.title).slice(0, 80) : '';
          const artworkUrl = (item.album && typeof item.album.cover_medium === 'string')
            ? item.album.cover_medium
            : ((item.album && typeof item.album.cover_small === 'string') ? item.album.cover_small : '');
          const previewUrl = (typeof item.preview === 'string' && item.preview.startsWith('https://'))
            ? item.preview
            : '';
          const deezerId = item.id != null ? String(item.id).replace(/\D/g, '').slice(0, 15) : '';
          const durationSec = Number(item.duration) > 0 ? Math.min(3600, Math.round(Number(item.duration))) : 0;
          return {
            trackName,
            artistName,
            albumName,
            releaseYear: '',
            label: `${trackName} — ${artistName}`,
            artworkUrl,
            deezerId,
            previewUrl,
            durationSec
          };
        });
    } catch (err) {
      return [];
    }
  };

  const fetchItunes = async () => {
    try {
      const url = `https://itunes.apple.com/search?media=music&entity=song&limit=6&term=${encodeURIComponent(q)}`;
      const resp = await fetch(url, makeFetchOpts());
      if (!resp.ok) return [];
      const rawText = await resp.text();
      const data = JSON.parse(rawText);
      const list = Array.isArray(data && data.results) ? data.results : [];
      return list
        .filter((item) => item && item.trackName && item.artistName)
        .map((item) => ({
          trackName: String(item.trackName).slice(0, 80),
          artistName: String(item.artistName).slice(0, 60),
          albumName: typeof item.collectionName === 'string' ? String(item.collectionName).slice(0, 80) : '',
          releaseYear: typeof item.releaseDate === 'string' ? String(item.releaseDate).slice(0, 4) : '',
          label: `${String(item.trackName).slice(0, 80)} — ${String(item.artistName).slice(0, 60)}`,
          artworkUrl: typeof item.artworkUrl100 === 'string'
            ? item.artworkUrl100
            : (typeof item.artworkUrl60 === 'string' ? item.artworkUrl60 : ''),
          deezerId: '',
          previewUrl: (typeof item.previewUrl === 'string' && item.previewUrl.startsWith('https://'))
            ? item.previewUrl
            : '',
          durationSec: Number(item.trackTimeMillis) > 0 ? Math.min(3600, Math.round(Number(item.trackTimeMillis) / 1000)) : 0
        }));
    } catch (err) {
      return [];
    }
  };

  const [dzOutcome, itOutcome] = await Promise.allSettled([fetchDeezer(), fetchItunes()]);
  const dzResults = dzOutcome.status === 'fulfilled' ? dzOutcome.value : [];
  if (dzResults.length > 0) {
    return c.json({ results: dzResults });
  }
  const itResults = itOutcome.status === 'fulfilled' ? itOutcome.value : [];
  return c.json({ results: itResults });
});

authProfileMediaRouter.get('/music-preview', requireAuth, async (c) => {
  const user = c.get('user');
  const db = c.env && (c.env.BASEBALL_DB || c.env.DB);
  if (db) {
    const rl = await checkRateLimit(db, `music_preview:${user.id}`, 30, 60, c.env);
    if (!rl.allowed) return c.json({ error: 'Too many requests. Please wait a moment.' }, 429);
  }
  const deezerId = String(c.req.query('deezerId') || '').trim().replace(/\D/g, '').slice(0, 15);
  const q = String(c.req.query('q') || '').trim().slice(0, 100);
  if (!deezerId && q.length < 2) {
    return c.json({ previewUrl: '' });
  }
  const makeFetchOpts = () => {
    const opts = {
      headers: {
        Accept: 'application/json',
        'User-Agent': 'CommunityHub/1.0'
      }
    };
    if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') {
      opts.signal = AbortSignal.timeout(2000);
    }
    return opts;
  };

  if (deezerId) {
    try {
      const dzResp = await fetch(`https://api.deezer.com/track/${encodeURIComponent(deezerId)}`, makeFetchOpts());
      if (dzResp.ok) {
        const dzTrack = JSON.parse(await dzResp.text());
        if (dzTrack && typeof dzTrack.preview === 'string' && dzTrack.preview.startsWith('https://')) {
          return c.json({ previewUrl: dzTrack.preview });
        }
      }
    } catch (err) {
      // Fall through to parallel search fallback
    }
  }

  if (q.length >= 2) {
    const fetchDeezerPreview = async () => {
      try {
        const dzResp = await fetch(`https://api.deezer.com/search?q=${encodeURIComponent(q)}&limit=1`, makeFetchOpts());
        if (!dzResp.ok) return '';
        const dzData = JSON.parse(await dzResp.text());
        const first = Array.isArray(dzData && dzData.data) ? dzData.data[0] : null;
        return (first && typeof first.preview === 'string' && first.preview.startsWith('https://')) ? first.preview : '';
      } catch (err) {
        return '';
      }
    };

    const fetchItunesPreview = async () => {
      try {
        const itResp = await fetch(`https://itunes.apple.com/search?media=music&entity=song&limit=1&term=${encodeURIComponent(q)}`, makeFetchOpts());
        if (!itResp.ok) return '';
        const itData = JSON.parse(await itResp.text());
        const first = Array.isArray(itData && itData.results) ? itData.results[0] : null;
        return (first && typeof first.previewUrl === 'string' && first.previewUrl.startsWith('https://')) ? first.previewUrl : '';
      } catch (err) {
        return '';
      }
    };

    const [dzOut, itOut] = await Promise.allSettled([fetchDeezerPreview(), fetchItunesPreview()]);
    const dzUrl = dzOut.status === 'fulfilled' ? dzOut.value : '';
    if (dzUrl) return c.json({ previewUrl: dzUrl });
    const itUrl = itOut.status === 'fulfilled' ? itOut.value : '';
    if (itUrl) return c.json({ previewUrl: itUrl });
  }

  return c.json({ previewUrl: '' });
});

function parseDurationTextToSec(text) {
  const parts = String(text || '').trim().split(':').map((p) => parseInt(p, 10));
  if (parts.some((n) => isNaN(n) || n < 0)) return 0;
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  return 0;
}

function collectYoutubeVideoRenderers(node, out) {
  if (!node || typeof node !== 'object' || out.length >= 15) return;
  if (Array.isArray(node)) {
    for (let i = 0; i < node.length && out.length < 15; i++) {
      collectYoutubeVideoRenderers(node[i], out);
    }
    return;
  }
  if (node.videoRenderer && node.videoRenderer.videoId) {
    out.push(node.videoRenderer);
    return;
  }
  const keys = Object.keys(node);
  for (let i = 0; i < keys.length && out.length < 15; i++) {
    collectYoutubeVideoRenderers(node[keys[i]], out);
  }
}

authProfileMediaRouter.get('/youtube-search', requireAuth, async (c) => {
  const user = c.get('user');
  const db = c.env && (c.env.BASEBALL_DB || c.env.DB);
  if (db) {
    const rl = await checkRateLimit(db, `yt_search:${user.id}`, 20, 60, c.env);
    if (!rl.allowed) return c.json({ error: 'Too many requests. Please wait a moment.' }, 429);
  }
  const q = String(c.req.query('q') || '').trim().slice(0, 120);
  const targetDuration = parseInt(String(c.req.query('duration') || '0'), 10) || 0;
  if (q.length < 2) {
    return c.json({ results: [] });
  }

  const makeSignal = () => (
    typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
      ? AbortSignal.timeout(3000)
      : undefined
  );

  let ytData = null;

  // Primary: YouTube InnerTube JSON API (avoids HTML consent walls on Cloudflare Workers)
  try {
    const itResp = await fetch('https://www.youtube.com/youtubei/v1/search?prettyPrint=false', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
        'Accept-Language': 'en-US,en;q=0.9',
        'Origin': 'https://www.youtube.com',
        'Referer': 'https://www.youtube.com/'
      },
      body: JSON.stringify({
        context: {
          client: {
            clientName: 'WEB',
            clientVersion: '2.20240726.00.00',
            hl: 'en',
            gl: 'US'
          }
        },
        query: q
      }),
      signal: makeSignal()
    });
    if (itResp.ok) {
      const parsedIt = JSON.parse(await itResp.text());
      const probe = [];
      collectYoutubeVideoRenderers(parsedIt, probe);
      if (probe.length > 0) {
        ytData = parsedIt;
      }
    }
  } catch (err) {
    // Fall through to HTML search fallback
  }

  // Fallback: YouTube HTML search page
  if (!ytData) {
    try {
      const searchUrl = `https://www.youtube.com/results?search_query=${encodeURIComponent(q)}&hl=en`;
      const resp = await fetch(searchUrl, {
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
          'Accept-Language': 'en-US,en;q=0.9',
          'Cookie': 'CONSENT=YES+cb.20210328-17-p0.en+FX+999'
        },
        signal: makeSignal()
      });
      if (resp.ok) {
        const html = await resp.text();
        const marker = 'var ytInitialData = ';
        const startIdx = html.indexOf(marker);
        if (startIdx !== -1) {
          const jsonStart = startIdx + marker.length;
          const endIdx = html.indexOf(';</script>', jsonStart);
          if (endIdx !== -1) {
            ytData = JSON.parse(html.slice(jsonStart, endIdx));
          }
        }
      }
    } catch (err) {
      return c.json({ results: [] });
    }
  }

  if (!ytData) {
    return c.json({ results: [] });
  }

  try {
    const renderers = [];
    collectYoutubeVideoRenderers(ytData, renderers);

    const seen = new Set();
    const candidates = [];
    for (const vr of renderers) {
      const videoId = String(vr.videoId || '');
      if (!/^[A-Za-z0-9_-]{11}$/.test(videoId) || seen.has(videoId)) continue;
      seen.add(videoId);
      const titleRuns = vr.title && Array.isArray(vr.title.runs) ? vr.title.runs : [];
      const title = titleRuns.map((r) => r.text || '').join('').trim() || (vr.title && vr.title.simpleText) || '';
      const ownerRuns = vr.ownerText && Array.isArray(vr.ownerText.runs) ? vr.ownerText.runs : [];
      const channel = ownerRuns.map((r) => r.text || '').join('').trim() || '';
      const overlayLen = Array.isArray(vr.thumbnailOverlays)
        ? vr.thumbnailOverlays.reduce((acc, ov) => acc || (ov && ov.thumbnailOverlayTimeStatusRenderer && ov.thumbnailOverlayTimeStatusRenderer.text && ov.thumbnailOverlayTimeStatusRenderer.text.simpleText) || '', '')
        : '';
      const durationText = (vr.lengthText && vr.lengthText.simpleText)
        ? String(vr.lengthText.simpleText).trim()
        : String(overlayLen || '').trim();
      const durationSec = parseDurationTextToSec(durationText);
      if (!title || durationSec === 0) continue; // skip live streams / shorts without duration

      // Score: prefer matching duration + embed-friendly audio/lyric uploads (avoid over-boosting VEVO which often blocks embeds)
      let score = 0;
      if (targetDuration > 0 && durationSec > 0) {
        const diff = Math.abs(durationSec - targetDuration);
        score -= diff * 2;
        if (diff <= 5) score += 40;
        else if (diff <= 15) score += 20;
      }
      const lowerTitle = title.toLowerCase();
      const lowerChan = channel.toLowerCase();
      if (lowerTitle.includes('official audio') || lowerTitle.includes('audio')) score += 16;
      if (lowerTitle.includes('lyrics') || lowerTitle.includes('lyric')) score += 14;
      if (lowerChan.includes('topic')) score += 10;
      if (lowerChan.includes('vevo')) score -= 5;
      if (lowerTitle.includes('cover') || lowerTitle.includes('karaoke') || lowerTitle.includes('live')) score -= 20;

      candidates.push({
        videoId,
        title: title.slice(0, 100),
        channel: channel.slice(0, 60),
        durationText,
        durationSec,
        thumbnail: `https://i.ytimg.com/vi/${videoId}/mqdefault.jpg`,
        _score: score
      });
    }

    candidates.sort((a, b) => b._score - a._score);
    const results = candidates.slice(0, 8).map(({ _score, ...rest }) => rest);
    return c.json({ results });
  } catch (err) {
    return c.json({ results: [] });
  }
});

const ALLOWED_WALKUP_AUDIO_MIMES = new Set([
  'audio/mpeg',
  'audio/mp3',
  'audio/mp4',
  'audio/x-m4a',
  'audio/aac',
  'audio/wav',
  'audio/x-wav',
  'audio/ogg',
  'audio/webm'
]);
const MAX_WALKUP_CLIP_BYTES = 2 * 1024 * 1024; // 2 MB

/**
 * Validate magic bytes for allowed walk-up audio formats.
 * @param {Uint8Array} bytes
 * @param {string} mimeType
 * @returns {boolean}
 */
function isValidAudioBuffer(bytes, mimeType) {
  if (!bytes || bytes.length < 4) return false;
  const hasId3 = bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33;
  const hasFtyp = bytes.length >= 8 &&
    bytes[4] === 0x66 && bytes[5] === 0x74 && bytes[6] === 0x79 && bytes[7] === 0x70;

  if (mimeType === 'audio/mpeg' || mimeType === 'audio/mp3') {
    return hasId3 || (bytes[0] === 0xFF && (bytes[1] & 0xE0) === 0xE0);
  }
  if (mimeType === 'audio/mp4' || mimeType === 'audio/x-m4a') {
    return hasFtyp;
  }
  if (mimeType === 'audio/aac') {
    return (bytes[0] === 0xFF && (bytes[1] & 0xF6) === 0xF0) || hasId3 || hasFtyp;
  }
  if (mimeType === 'audio/wav' || mimeType === 'audio/x-wav') {
    return bytes.length >= 12 &&
      bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
      bytes[8] === 0x57 && bytes[9] === 0x41 && bytes[10] === 0x56 && bytes[11] === 0x45;
  }
  if (mimeType === 'audio/ogg') {
    return bytes[0] === 0x4F && bytes[1] === 0x67 && bytes[2] === 0x67 && bytes[3] === 0x53;
  }
  if (mimeType === 'audio/webm') {
    return bytes[0] === 0x1A && bytes[1] === 0x45 && bytes[2] === 0xDF && bytes[3] === 0xA3;
  }
  return false;
}

authProfileMediaRouter.post('/walkup-clip', requireAuth, async (c) => {
  if (!resolveConfig(c.env).FEATURE_WALKUP_SONGS) {
    return c.json({ error: 'Feature disabled.' }, 404);
  }
  const user = c.get('user');
  const db = c.env && (c.env.BASEBALL_DB || c.env.DB);
  if (!db) return c.json({ error: 'Database unavailable.' }, 500);

  const rl = await checkRateLimit(db, `walkup_clip:${user.id}`, 10, 600, c.env);
  if (!rl.allowed) {
    return c.json({ error: 'Too many clip uploads. Please wait a few minutes.' }, 429);
  }
  const provider = resolveStorageProvider(c.env);
  if (provider !== 'r2' && !isGDriveConfigured(c.env)) {
    return c.json({ error: 'Cloudflare R2 or Google Drive storage must be configured for custom audio clips.' }, 503);
  }

  try {
    const formData = await c.req.formData();
    const file = formData.get('audio');
    if (!file || typeof file === 'string' || typeof file.arrayBuffer !== 'function') {
      return c.json({ error: 'No audio file uploaded.' }, 400);
    }
    const mimeType = String(file.type || '').toLowerCase().split(';')[0].trim();
    if (!ALLOWED_WALKUP_AUDIO_MIMES.has(mimeType)) {
      return c.json({ error: 'Unsupported audio format. Please upload MP3, M4A, WAV, OGG, or WebM.' }, 400);
    }
    if (file.size > MAX_WALKUP_CLIP_BYTES) {
      return c.json({ error: 'Audio clip must be 2 MB or smaller.' }, 400);
    }
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (!bytes.length || bytes.length > MAX_WALKUP_CLIP_BYTES) {
      return c.json({ error: 'Audio clip is empty or exceeds 2 MB.' }, 400);
    }
    if (!isValidAudioBuffer(bytes, mimeType)) {
      return c.json({ error: 'Invalid or corrupted audio file content.' }, 400);
    }

    const extMap = {
      'audio/mpeg': 'mp3',
      'audio/mp3': 'mp3',
      'audio/mp4': 'm4a',
      'audio/x-m4a': 'm4a',
      'audio/aac': 'aac',
      'audio/wav': 'wav',
      'audio/x-wav': 'wav',
      'audio/ogg': 'ogg',
      'audio/webm': 'webm'
    };
    const ext = extMap[mimeType] || 'mp3';
    const fileName = `walkup-u${user.id}-${Date.now()}.${ext}`;
    if (provider === 'r2') {
      const clipId = `r2clip_${generateToken().slice(0, 24)}`;
      const objectKey = `walkup-clips/${clipId}`;
      await r2StorageAdapter.putObject(c.env, { kind: 'media', objectKey, mimeType, bytes });
      return c.json({
        success: true,
        fileId: clipId,
        clipUrl: `/api/auth/walkup-clip/${encodeURIComponent(clipId)}`
      });
    }
    const fileId = await uploadGDriveBytes(c.env, {
      fileName,
      mimeType,
      bytes,
      appProperties: { kind: 'walkup_clip', userId: String(user.id) }
    });
    if (!fileId) {
      return c.json({ error: 'Failed to save audio clip to Google Drive.' }, 500);
    }
    return c.json({
      success: true,
      fileId,
      clipUrl: `/api/auth/walkup-clip/${encodeURIComponent(fileId)}`
    });
  } catch (err) {
    console.error('[Auth] Error uploading walk-up clip:', err);
    return c.json({ error: 'Failed to upload audio clip.' }, 500);
  }
});

authProfileMediaRouter.get('/walkup-clip/:fileId', requireAuth, async (c) => {
  const fileId = String(c.req.param('fileId') || '').trim();
  if (!/^[A-Za-z0-9_-]{8,128}$/.test(fileId)) {
    return c.json({ error: 'Invalid clip ID.' }, 400);
  }
  if (fileId.startsWith('r2clip_')) {
    const db = c.env && (c.env.BASEBALL_DB || c.env.DB);
    let authorized = false;
    if (db) {
      const pattern = `%/api/auth/walkup-clip/${fileId}%`;
      const userRef = await db.prepare('SELECT 1 FROM users WHERE walkup_song LIKE ? LIMIT 1').bind(pattern).first();
      if (userRef) {
        authorized = true;
      } else {
        const bpRef = await db.prepare('SELECT 1 FROM batting_practice_signups WHERE walkup_song LIKE ? LIMIT 1').bind(pattern).first();
        if (bpRef) authorized = true;
      }
    }
    if (!authorized) {
      return c.json({ error: 'Audio clip not found.' }, 404);
    }
    const objectKey = `walkup-clips/${fileId}`;
    const bucket = c.env && (c.env.MEDIA_BUCKET || c.env.R2_BUCKET);
    if (bucket && typeof bucket.get === 'function') {
      const obj = await bucket.get(objectKey);
      if (!obj) return c.json({ error: 'Audio clip not found.' }, 404);
      const ab = await obj.arrayBuffer();
      const objMime = (obj.httpMetadata && obj.httpMetadata.contentType) || 'audio/mpeg';
      return serveByteRangeResponse(new Uint8Array(ab), objMime, c.req.header('range') || '', 'private, max-age=3600');
    }
    const target = await r2StorageAdapter.getDownloadTarget(c.env, {
      kind: 'media',
      objectKey,
      mimeType: 'audio/mpeg',
      isPublic: false
    });
    if (target.type === 'redirect') {
      return c.redirect(target.url, 302);
    }
    return c.json({ error: 'Audio clip not found.' }, 404);
  }
  if (!isGDriveConfigured(c.env)) {
    return c.json({ error: 'Google Drive storage is not configured.' }, 503);
  }
  try {
    const meta = await getGDriveFileMetadata(c.env, fileId);
    const metaMime = String((meta && meta.mimeType) || '').toLowerCase().split(';')[0].trim();
    if (!meta || !ALLOWED_WALKUP_AUDIO_MIMES.has(metaMime)) {
      return c.json({ error: 'Audio clip not found.' }, 404);
    }

    let authorized = Boolean(meta.appProperties && meta.appProperties.kind === 'walkup_clip');
    if (!authorized) {
      const db = c.env && (c.env.BASEBALL_DB || c.env.DB);
      if (db) {
        const pattern = `%/api/auth/walkup-clip/${fileId}%`;
        const userRef = await db.prepare('SELECT 1 FROM users WHERE walkup_song LIKE ? LIMIT 1').bind(pattern).first();
        if (userRef) {
          authorized = true;
        } else {
          const bpRef = await db.prepare('SELECT 1 FROM batting_practice_signups WHERE walkup_song LIKE ? LIMIT 1').bind(pattern).first();
          if (bpRef) authorized = true;
        }
      }
    }

    if (!authorized) {
      return c.json({ error: 'Audio clip not found.' }, 404);
    }

    return await streamGDriveFile(c.env, fileId, c.req.header('range') || '', metaMime || 'audio/mpeg', null, {
      useEdgeCache: false,
      cacheControl: 'private, max-age=3600'
    });
  } catch (err) {
    return c.json({ error: 'Audio clip not found.' }, 404);
  }
});

authProfileMediaRouter.get('/consent', requireAuth, async (c) => {
  const user = c.get('user');
  const db = c.env && (c.env.BASEBALL_DB || c.env.DB);
  if (!db) return c.json({ error: 'Database unavailable.' }, 500);

  try {
    const [{ policyVersion, policySha256 }, recordsRes] = await Promise.all([
      getConsentPolicyMetadata(c.env),
      db.prepare(`
        SELECT id, subject_type, user_id, consent_type, policy_version, policy_sha256,
               status, granted_at, withdrawn_at, created_at
        FROM consent_records
        WHERE user_id = ?
        ORDER BY id ASC
      `).bind(user.id).all()
    ]);

    return c.json({
      policy_version: policyVersion,
      policy_sha256: policySha256,
      consents: {
        roster_visibility: Boolean(user.rosterVisibility),
        profile_sharing: Boolean(user.profileSharing),
        clubhouse_opted_in: Boolean(user.clubhouseOptedIn),
        notify_rsvp_confirm: Boolean(user.notifyRsvpConfirm),
        notify_rainouts: Boolean(user.notifyRainouts),
        notify_event_reminders: Boolean(user.notifyEventReminders),
        notify_community_updates: Boolean(user.notifyCommunityUpdates)
      },
      records: (recordsRes && recordsRes.results) || []
    });
  } catch (err) {
    logEvent('error', 'auth_consent_load_failed', { userId: user.id, err });
    return c.json({ error: 'Failed to load consent preferences.' }, 500);
  }
});

authProfileMediaRouter.put('/consent', requireAuth, async (c) => {
  const user = c.get('user');
  const db = c.env && (c.env.BASEBALL_DB || c.env.DB);
  if (!db) return c.json({ error: 'Database unavailable.' }, 500);

  try {
    const body = await /** @type {any} */ (c.req).json().catch(() => ({}));
    await applyMemberProfileAndConsents(db, user, body, null, c.env);
    const { policyVersion, policySha256 } = await getConsentPolicyMetadata(c.env);
    return c.json({
      success: true,
      policy_version: policyVersion,
      policy_sha256: policySha256,
      user
    });
  } catch (err) {
    logEvent('error', 'auth_consent_update_failed', { userId: user.id, err });
    return c.json({ error: 'Failed to update consent preferences.' }, 500);
  }
});

async function handleClubhouseOptInToggle(c) {
  const user = c.get('user');
  const db = c.env && (c.env.BASEBALL_DB || c.env.DB);
  const chatDb = c.env && c.env.CHAT_DB;
  if (!db) return c.json({ error: 'Database unavailable.' }, 500);

  try {
    const body = await /** @type {any} */ (c.req).json().catch(() => ({}));
    const rawFlag = body.opted_in !== undefined ? body.opted_in : body.clubhouse_opted_in;
    if (rawFlag === undefined) {
      return c.json({ error: 'opted_in boolean is required.' }, 400);
    }
    const optedIn = Boolean(parseOptionalBoolean(rawFlag));
    const val = optedIn ? 1 : 0;

    const currentRow = await db.prepare(
      'SELECT COALESCE(clubhouse_opted_in, 0) as clubhouse_opted_in FROM users WHERE id = ?'
    ).bind(user.id).first();
    const prevOptedIn = Boolean(currentRow ? currentRow.clubhouse_opted_in : user.clubhouseOptedIn);

    await db.prepare('UPDATE users SET clubhouse_opted_in = ? WHERE id = ?').bind(val, user.id).run();

    if (prevOptedIn !== optedIn) {
      await recordConsentChange(db, {
        subjectType: 'member',
        userId: user.id,
        consentType: CONSENT_TYPES.CLUBHOUSE_OPT_IN,
        granted: optedIn
      }, c.env);
    }

    if (chatDb) {
      if (optedIn) {
        await chatDb.prepare('DELETE FROM clubhouse_opted_out WHERE user_id = ?').bind(user.id).run();
      } else {
        await chatDb.prepare('INSERT OR IGNORE INTO clubhouse_opted_out (user_id) VALUES (?)').bind(user.id).run();
        await chatDb.prepare('DELETE FROM voice_participants WHERE user_id = ?').bind(user.id).run();
      }
      try {
        await chatDb.prepare(`
          INSERT INTO sync_events (channel_id, event_type, target_id, payload_json, created_at)
          VALUES (0, 'member_opt_change', ?, ?, ?)
        `).bind(user.id, JSON.stringify({ user_id: user.id, clubhouse_opted_in: val }), Math.floor(Date.now() / 1000)).run();
      } catch (e) {
        logEvent('warn', 'chat_sync_event_write_failed', { eventType: 'member_opt_change', err: e });
      }
    }

    user.clubhouseOptedIn = optedIn;
    user.clubhouse_opted_in = val;
    await purgeUserSessionCache(c.env.DB, user.id);

    return c.json({
      success: true,
      clubhouseOptedIn: optedIn,
      clubhouse_opted_in: val,
      user
    });
  } catch (err) {
    console.error('[Auth] Error updating Clubhouse opt-in status:', err);
    return c.json({ error: 'Failed to update Clubhouse membership setting.' }, 500);
  }
}

authProfileMediaRouter.put('/clubhouse-opt-in', requireAuth, handleClubhouseOptInToggle);
authProfileMediaRouter.post('/clubhouse-opt-in', requireAuth, handleClubhouseOptInToggle);

authProfileMediaRouter.post('/avatar', requireAuth, async (c) => {
  const user = c.get('user');
  const db = c.env && (c.env.BASEBALL_DB || c.env.DB);
  if (db) {
    const rl = await checkRateLimit(db, `avatar_upload:${user.id}`, 10, 600, c.env);
    if (!rl.allowed) return c.json({ error: 'Too many avatar uploads. Please try again later.' }, 429);
  }
  try {
    const body = await c.req.parseBody();
    const file = body['avatar'];
    if (!file || typeof file === 'string') {
      return c.json({ error: 'No image file uploaded.' }, 400);
    }

    const allowedMimes = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];
    const mime = (file.type || '').toLowerCase();
    if (!allowedMimes.includes(mime)) {
      return c.json({ error: 'Only JPEG, PNG, WebP, or GIF image files are allowed.' }, 400);
    }

    const buffer = await file.arrayBuffer();
    if (buffer.byteLength > 250 * 1024) {
      return c.json({ error: 'Image size exceeds 250KB limit.' }, 400);
    }
    if (!isValidRasterImageBuffer(buffer, mime)) {
      return c.json({ error: 'Invalid or corrupted image file content.' }, 400);
    }

    const cleanBuffer = mime === 'image/jpeg' ? stripJpegMetadata(buffer) : buffer;
    const dataUrl = `data:${mime};base64,${arrayBufferToBase64(cleanBuffer)}`;

    await c.env.DB.prepare('UPDATE users SET avatar_url = ? WHERE id = ?').bind(dataUrl, user.id).run();
    await purgeUserSessionCache(c.env.DB, user.id);
    const avatarUrl = `/api/users/${user.id}/avatar?v=${dataUrl.length}`;
    user.avatarUrl = avatarUrl;

    return c.json({ success: true, avatarUrl, message: 'Profile picture updated successfully!' });
  } catch (err) {
    console.error('[Auth] Error updating avatar:', err);
    return c.json({ error: 'Failed to upload profile picture.' }, 500);
  }
});

authProfileMediaRouter.delete('/avatar', requireAuth, async (c) => {
  const user = c.get('user');
  try {
    await c.env.DB.prepare('UPDATE users SET avatar_url = NULL WHERE id = ?').bind(user.id).run();
    await purgeUserSessionCache(c.env.DB, user.id);
    user.avatarUrl = null;
    return c.json({ success: true, message: 'Profile picture removed.' });
  } catch (err) {
    console.error('[Auth] Error removing avatar:', err);
    return c.json({ error: 'Failed to remove profile picture.' }, 500);
  }
});

// Top-level handlers mounted directly under /api
export async function serveUserAvatar(c) {
  try {
    const requester = c.get('user');
    if (!requester) {
      return c.json({ error: 'Authentication required.' }, 401);
    }

    const userId = parseInt(c.req.param('id'), 10);
    if (!userId || isNaN(userId) || userId <= 0) return c.text('Not found', 404);

    const row = await c.env.DB.prepare(
      'SELECT id, avatar_url, COALESCE(profile_sharing, 0) as profile_sharing FROM users WHERE id = ?'
    ).bind(userId).first();
    if (!row) return c.text('Not found', 404);

    const isOwner = Number(requester.id) === Number(userId);
    const isOrganizer = Boolean(requester.canManageEvents || requester.isAdmin);
    const hasProfileSharing = Boolean(row.profile_sharing);
    if (!isOwner && !isOrganizer && !hasProfileSharing) {
      return c.json({ error: 'Avatar is private unless profile sharing is enabled.' }, 403);
    }

    if (!row.avatar_url) return c.text('No avatar', 404);

    const raw = String(row.avatar_url).trim();
    const etag = `W/"av-${userId}-${raw.length}"`;
    if (c.req.header('If-None-Match') === etag) {
      return new Response(null, {
        status: 304,
        headers: {
          'ETag': etag,
          'Cache-Control': 'private, max-age=3600',
          'Vary': 'Cookie'
        }
      });
    }

    const match = raw.match(/^data:(image\/(?:jpeg|png|webp|gif));base64,([A-Za-z0-9+/=]+)$/i);
    if (!match) return c.text('Invalid avatar format', 404);

    const bytes = base64ToUint8Array(match[2]);
    return new Response(bytes.buffer, {
      status: 200,
      headers: {
        'Content-Type': match[1].toLowerCase(),
        'Cache-Control': 'private, max-age=3600',
        'Vary': 'Cookie',
        'ETag': etag,
        'X-Content-Type-Options': 'nosniff'
      }
    });
  } catch (err) {
    console.error('[Avatar] Error serving avatar:', err);
    return c.text('Error serving avatar', 500);
  }
}
