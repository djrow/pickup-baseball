// @ts-check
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
 * Lightweight Navigation Bar Bootstrapper for Static Pages (404, About, Donate)
 */
(function () {
  'use strict';

  document.addEventListener('DOMContentLoaded', async function () {
    try {
      if (!window.API) return;
      var cached = API.getCachedUser();
      if (cached) API.renderNav(cached);
      var user = await API.getMe();
      API.renderNav(user);
      if (typeof API.getPublicConfig === 'function') {
        var pubCfg = await API.getPublicConfig();
        var feats = pubCfg && pubCfg.features ? pubCfg.features : null;
        if (feats) {
          var links = document.querySelectorAll('a[href]');
          for (var i = 0; i < links.length; i++) {
            var href = links[i].getAttribute('href') || '';
            if ((feats.donatePage === false && /donate\.html$/i.test(href)) ||
                (feats.artStudio === false && /art\.html$/i.test(href)) ||
                (feats.waiver === false && /waiver\.html$/i.test(href))) {
              /** @type {HTMLElement} */ (links[i]).style.display = 'none';
            }
          }
        }
      }
    } catch (e) {
      console.warn('Nav bootstrap failed:', e);
      if (window.API && typeof window.API.recordDiagnostic === 'function') {
        window.API.recordDiagnostic({ route: '/api/auth/me', method: 'GET', status: 0, code: 'NAV_INIT_FAILED' });
      }
    }
  });
})();
