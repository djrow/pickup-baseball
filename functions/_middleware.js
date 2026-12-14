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

/* global HTMLRewriter */
import { resolveConfig } from '../src/app/config.js';

/**
 * Cloudflare Pages Middleware: inject instance-specific <title> and <meta> tags
 * into static HTML responses so social link previews and crawlers see downstream branding.
 *
 * @param {any} context
 * @returns {Promise<Response>}
 */
export async function onRequest(context) {
  const res = await context.next();
  const method = context.request && context.request.method;
  if (method !== 'GET' && method !== 'HEAD') return res;

  const contentType = (res.headers.get('content-type') || '').toLowerCase();
  if (!contentType.includes('text/html')) return res;
  if (typeof HTMLRewriter === 'undefined') return res;

  const cfg = resolveConfig(context.env);
  const siteTitle = cfg.SITE_TITLE || cfg.COMMUNITY_NAME || 'Open Clubhouse';
  const siteDesc = cfg.SITE_DESCRIPTION || '';

  let titleBuf = '';
  let rewriter = new HTMLRewriter()
    .on('title', {
      text(chunk) {
        titleBuf += chunk.text;
        if (chunk.lastInTextNode) {
          const updated = titleBuf.replace(/Open Clubhouse/g, siteTitle);
          titleBuf = '';
          chunk.replace(updated);
        } else {
          chunk.remove();
        }
      }
    })
    .on('meta[property="og:title"]', {
      element(el) {
        el.setAttribute('content', siteTitle);
      }
    });

  if (siteDesc) {
    rewriter = rewriter
      .on('meta[name="description"]', {
        element(el) {
          el.setAttribute('content', siteDesc);
        }
      })
      .on('meta[property="og:description"]', {
        element(el) {
          el.setAttribute('content', siteDesc);
        }
      });
  }

  return rewriter.transform(res);
}
