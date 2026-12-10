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
 * @fileoverview Public Edge Cache Middleware & Purge Utilities.
 * Caches unauthenticated public GET responses in isolate memory + caches.default
 * with s-maxage=30-60s, and purges on Organizer/Admin mutations.
 *
 * @module app/edge-cache
 */

import { SESSION_COOKIE_NAME } from './security.js';
import { getCookie } from 'hono/cookie';

/** @type {Map<string, { status: number, headers: [string, string][], body: string, expiresAt: number }>} */
const publicEdgeMemoryCache = new Map();
const EDGE_CACHE_TTL_MS = 60000; // 60s
const MAX_EDGE_CACHE_ENTRIES = 200;

const ALLOWED_EVENTS_FILTER = new Set(['past', 'all']);
const ALLOWED_MEDIA_TYPE = new Set(['photo', 'video', 'youtube', 'all']);
const ALLOWED_MEDIA_ORDER = new Set(['asc', 'desc']);
const ALLOWED_MEDIA_STATUS = new Set(['approved']);

function isUnauthenticatedPublicGet(c) {
  const method = c.req.method.toUpperCase();
  if (method !== 'GET') return false;
  if (getCookie(c, SESSION_COOKIE_NAME)) return false;
  if (c.req.header('Authorization')) return false;
  if (c.req.query('token')) return false; // RSVP management token bypass
  if (c.req.query('invite')) return false; // Rotatable invite token bypass
  return true;
}

/**
 * Builds a canonical cache key URL with route-specific query parameter allowlists.
 * @param {string} rawUrl
 * @param {string} pathname
 * @returns {string}
 */
function buildCanonicalCacheKey(rawUrl, pathname) {
  const u = new URL(rawUrl);
  const canonical = new URL(`${u.origin}${pathname}`);

  if (pathname === '/api/events') {
    const filter = u.searchParams.get('filter');
    if (filter && ALLOWED_EVENTS_FILTER.has(filter)) {
      canonical.searchParams.set('filter', filter);
    }
  } else if (pathname === '/api/media') {
    const album = u.searchParams.get('album');
    const order = u.searchParams.get('order');
    const status = u.searchParams.get('status');
    const type = u.searchParams.get('type');
    if (album) canonical.searchParams.set('album', album);
    if (order && ALLOWED_MEDIA_ORDER.has(order)) canonical.searchParams.set('order', order);
    if (status && ALLOWED_MEDIA_STATUS.has(status)) canonical.searchParams.set('status', status);
    if (type && ALLOWED_MEDIA_TYPE.has(type)) canonical.searchParams.set('type', type);
    canonical.searchParams.sort();
  }
  // /api/events/:id, /api/config/public, /feed.xml, /api/feed.xml: strip all query params

  return canonical.toString();
}

function setPublicEdgeMemoryCacheEntry(key, entry, now) {
  for (const [k, v] of publicEdgeMemoryCache.entries()) {
    if (now >= v.expiresAt) {
      publicEdgeMemoryCache.delete(k);
    }
  }
  if (publicEdgeMemoryCache.size >= MAX_EDGE_CACHE_ENTRIES && !publicEdgeMemoryCache.has(key)) {
    const oldestKey = publicEdgeMemoryCache.keys().next().value;
    if (oldestKey !== undefined) {
      publicEdgeMemoryCache.delete(oldestKey);
    }
  }
  publicEdgeMemoryCache.set(key, entry);
}

function matchesPublicEdgeRoute(pathname) {
  if (pathname === '/api/events') return true;
  if (/^\/api\/events\/\d+$/.test(pathname)) return true;
  if (pathname === '/api/media') return true;
  if (pathname === '/api/config/public') return true;
  if (pathname === '/feed.xml' || pathname === '/api/feed.xml') return true;
  return false;
}

/**
 * Middleware caching unauthenticated public GET requests in memory and caches.default.
 * @param {import('hono').Context} c
 * @param {Function} next
 * @returns {Promise<Response|void>}
 */
export async function publicEdgeCacheMiddleware(c, next) {
  const pathname = c.req.path;
  if (!matchesPublicEdgeRoute(pathname) || !isUnauthenticatedPublicGet(c)) {
    return next();
  }

  const cacheKeyUrl = buildCanonicalCacheKey(c.req.url, pathname);
  const now = Date.now();

  // 1. Check isolate memory cache
  const mem = publicEdgeMemoryCache.get(cacheKeyUrl);
  if (mem && now < mem.expiresAt) {
    const headers = new Headers(mem.headers);
    headers.set('X-Edge-Cache', 'HIT');
    return new Response(mem.body, { status: mem.status, headers });
  }

  // 2. Check caches.default
  const edgeCache = (typeof caches !== 'undefined' && caches && caches.default) ? caches.default : null;
  if (edgeCache) {
    try {
      const match = await edgeCache.match(new Request(cacheKeyUrl, { method: 'GET' }));
      if (match) {
        const body = await match.text();
        const headers = new Headers(match.headers);
        headers.set('X-Edge-Cache', 'HIT');
        setPublicEdgeMemoryCacheEntry(cacheKeyUrl, {
          status: match.status,
          headers: Array.from(headers.entries()),
          body,
          expiresAt: now + EDGE_CACHE_TTL_MS
        }, now);
        return new Response(body, { status: match.status, headers });
      }
    } catch (e) {
      /* best-effort edge cache match */
    }
  }

  await next();

  // Cache response if status is 200
  if (c.res && c.res.status === 200) {
    try {
      const existingCc = c.res.headers.get('Cache-Control') || '';
      if (/\b(?:private|no-store)\b/i.test(existingCc)) {
        return;
      }
      if (!existingCc.includes('s-maxage=')) {
        if (existingCc) {
          c.res.headers.set('Cache-Control', `${existingCc}, s-maxage=60`);
        } else {
          c.res.headers.set('Cache-Control', 'public, max-age=30, s-maxage=60');
        }
      }
      const existingVary = c.res.headers.get('Vary') || '';
      if (!/\bcookie\b/i.test(existingVary)) {
        c.res.headers.set('Vary', existingVary ? `${existingVary}, Cookie` : 'Cookie');
      }
      c.res.headers.set('X-Edge-Cache', 'MISS');

      const cloned = c.res.clone();
      const body = await cloned.text();
      const headersArr = Array.from(c.res.headers.entries());

      setPublicEdgeMemoryCacheEntry(cacheKeyUrl, {
        status: 200,
        headers: headersArr,
        body,
        expiresAt: now + EDGE_CACHE_TTL_MS
      }, now);

      if (edgeCache) {
        const cacheRes = new Response(body, {
          status: 200,
          headers: c.res.headers
        });
        await edgeCache.put(new Request(cacheKeyUrl, { method: 'GET' }), cacheRes);
      }
    } catch (e) {
      /* best-effort edge cache store */
    }
  }
}

/**
 * Purges public edge cache entries from memory and caches.default.
 * @param {string|{ req?: { url?: string } }} [originOrReq]
 * @param {{ events?: boolean, eventId?: number|string|null, media?: boolean, config?: boolean, all?: boolean }} [options]
 * @returns {Promise<void>}
 */
export async function purgePublicEdgeCache(originOrReq, options = {}) {
  let origin = '';
  if (typeof originOrReq === 'string') {
    origin = originOrReq.startsWith('http') ? new URL(originOrReq).origin : originOrReq;
  } else if (originOrReq && originOrReq.req && originOrReq.req.url) {
    try {
      origin = new URL(originOrReq.req.url).origin;
    } catch (e) {
      /* ignore invalid URL */
    }
  }

  const pathsToPurge = new Set();
  if (options.all) {
    publicEdgeMemoryCache.clear();
  }

  if (options.events || options.all) {
    pathsToPurge.add('/api/events');
    pathsToPurge.add('/api/events?filter=past');
    pathsToPurge.add('/api/events?filter=all');
    pathsToPurge.add('/feed.xml');
    pathsToPurge.add('/api/feed.xml');
    if (options.eventId) {
      pathsToPurge.add(`/api/events/${options.eventId}`);
    }
  }
  if (options.media || options.all) {
    pathsToPurge.add('/api/media');
    pathsToPurge.add('/feed.xml');
    pathsToPurge.add('/api/feed.xml');
  }
  if (options.config || options.all) {
    pathsToPurge.add('/api/config/public');
    pathsToPurge.add('/api/events');
  }

  // Purge memory cache (including query-parameterized variants of /api/events and /api/media)
  for (const key of publicEdgeMemoryCache.keys()) {
    try {
      const u = new URL(key);
      const matchesPrefix =
        ((options.events || options.all) && (u.pathname === '/api/events' || u.pathname.startsWith('/api/events/'))) ||
        ((options.media || options.all) && (u.pathname === '/api/media' || u.pathname.startsWith('/api/media/')));
      if (pathsToPurge.has(u.pathname) || matchesPrefix || (options.eventId && u.pathname === `/api/events/${options.eventId}`)) {
        publicEdgeMemoryCache.delete(key);
      }
    } catch (e) {
      publicEdgeMemoryCache.delete(key);
    }
  }

  // Purge caches.default
  const edgeCache = (typeof caches !== 'undefined' && caches && caches.default) ? caches.default : null;
  if (edgeCache && origin) {
    try {
      await Promise.all(
        Array.from(pathsToPurge).map((p) => {
          return edgeCache.delete(new Request(`${origin}${p}`, { method: 'GET' }));
        })
      );
    } catch (e) {
      /* best-effort edge cache delete */
    }
  }
}

export function clearPublicEdgeMemoryCache() {
  publicEdgeMemoryCache.clear();
}

export function getPublicEdgeMemoryCacheSize() {
  return publicEdgeMemoryCache.size;
}
