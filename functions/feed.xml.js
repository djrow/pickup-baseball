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

import { renderFeedXmlResponse } from '../src/app/feeds.js';
import { getPreviewOriginLockout } from '../src/app/config.js';

export async function onRequest(context) {
  const reqUrl = new URL(context.request.url);
  const lockout = getPreviewOriginLockout(reqUrl, context.env);
  if (lockout) {
    if (context.request.method === 'GET' || context.request.method === 'HEAD') {
      return lockout.redirectResponse();
    }
    return new Response('Direct origin/preview feed access is disabled.', {
      status: 403,
      headers: { 'Content-Type': 'text/plain; charset=utf-8', 'X-Content-Type-Options': 'nosniff' }
    });
  }
  const edgeCache = (typeof caches !== 'undefined' && caches && caches.default) ? caches.default : null;
  const cacheKey = new Request(`${reqUrl.origin}/feed.xml`, { method: 'GET' });
  if (edgeCache) {
    try {
      const match = await edgeCache.match(cacheKey);
      if (match) return match;
    } catch (e) {
      /* best-effort edge cache match */
    }
  }

  const db = context.env && (context.env.BASEBALL_DB || context.env.DB);
  const res = await renderFeedXmlResponse(db, context.request.url, context.env);
  if (edgeCache && res.status === 200) {
    try {
      await edgeCache.put(cacheKey, res.clone());
    } catch (e) {
      /* best-effort edge cache put */
    }
  }
  return res;
}
