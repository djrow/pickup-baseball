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
 * @fileoverview Client-Side Weather Engine & Smart Rainout Assistant.
 * Powered by Open-Meteo (100% free, zero API keys, client-side browser fetch).
 * Evaluates pre-game rainfall drainage decay plus a 5-day pre-game precipitation outlook.
 * Pure vanilla ES6 (no optional chaining/nullish coalescing).
 *
 * TABLE OF CONTENTS:
 * 1. Bay Area Venue Coordinate Registry & Geocoding Cache (`extractCoordinates`, `resolveCoordsForLocation`)
 * 2. WMO Weather Code Dictionary & Pacific Time Helpers (`getWeatherCodeInfo`, `getPacificDateParts`, `getPacificTodayDateKey`)
 * 3. Open-Meteo Fetch & 5-Day Forecast Aggregator (`fetchForecast`, `buildDailyForecast`, `getForecastForGame`)
 * 4. Smart Rainout Assistant Drainage Heuristic (`calculateFieldDrainage`)
 * 5. Game Detail & Calendar Card UI Renderers (`renderDailyRainTrackHtml`, `renderAssistantWidget`, `populateCardWeatherBadges`)
 *
 * @global WeatherService
 */

(function(window) {
  'use strict';

  // =========================================================================
  // HEURISTIC CONFIGURATION (Easily adjusted parameters)
  // =========================================================================
  var HEURISTIC_CONFIG = {
    // 5-day pre-game drainage lookback window (120 hours) so mid-week storms (e.g. 4" on Wed)
    // still register soggy ground on Sunday even when Sat/Sun are dry
    LOOKBACK_DAYS: 5,
    LOOKBACK_HOURS: 120,

    // Soil drainage decay rate in hours for surface film moisture:
    // Water that fell t hours before game time is weighted by exp(-t / DRAINAGE_DECAY_HOURS)
    DRAINAGE_DECAY_HOURS: 14.0,

    // Slower subsoil saturation decay for heavy multi-day storms (> DEEP_SOAK_TRIGGER_INCHES)
    DEEP_SOAK_DECAY_HOURS: 60.0,
    DEEP_SOAK_TRIGGER_INCHES: 1.0,
    DEEP_SOAK_RETENTION_WEIGHT: 0.45,

    // Effective Surface Moisture (ESM) thresholds in inches:
    // ESM combines 14h surface-film decay + 60h deep-soak tail across the 5-day (120h) lookback
    THRESHOLDS: {
      DRY_MAX: 0.08,    // Below 0.08": Firm & Dry infield (No puddles)
      DAMP_MAX: 0.22,   // 0.08" - 0.22": Damp / soft dirt (Playable with care)
      ALERT_MAX: 0.45   // 0.22" - 0.45": Puddle Alert (Drying / raking needed)
      // Above 0.45": High Rainout Likelihood (Waterlogged / standing puddles)
    },

    // Minimum dry hours required after heavy rain (>0.30") to drain puddles
    MIN_DRY_HOURS_FOR_HEAVY_RAIN: 5,

    // Client-side cache TTL in milliseconds (30 minutes fresh, 4h stale-while-revalidate with live UI update)
    CACHE_TTL_MS: 30 * 60 * 1000,
    STALE_MAX_AGE_MS: 4 * 60 * 60 * 1000
  };

  // Known field coordinates across the SF Bay Area (Default: Bushrod Park, Oakland)
  var DEFAULT_COORDS = {
    latitude: 37.8427,
    longitude: -122.2699,
    name: 'Bushrod Park, Oakland, CA'
  };

  var FIELD_COORDS_MAP = {
    // Oakland Fields
    'bushrod': { latitude: 37.8427, longitude: -122.2699, name: 'Bushrod Park, Oakland' },
    'raimondi': { latitude: 37.8184, longitude: -122.2965, name: 'Raimondi Park, Oakland' },
    'grove shafter': { latitude: 37.8344, longitude: -122.2655, name: 'Grove Shafter Park, Oakland' },
    'rickey henderson': { latitude: 37.8315, longitude: -122.2678, name: 'Rickey Henderson Field, Oakland' },
    'carter': { latitude: 37.8315, longitude: -122.2678, name: 'Carter Playing Fields, Oakland' },
    'mosswood': { latitude: 37.8252, longitude: -122.2625, name: 'Mosswood Park, Oakland' },
    'laney': { latitude: 37.7941, longitude: -122.2612, name: 'Laney College / Curt Flood Field, Oakland' },
    'curt flood': { latitude: 37.7941, longitude: -122.2612, name: 'Curt Flood Field, Oakland' },
    'greenman': { latitude: 37.7661, longitude: -122.1895, name: 'Greenman Field, Oakland' },
    'lowell': { latitude: 37.8088, longitude: -122.2905, name: 'Lowell Park, Oakland' },

    // Berkeley & Albany & El Cerrito Fields
    'san pablo park': { latitude: 37.8560, longitude: -122.2836, name: 'San Pablo Park, Berkeley' },
    'san pablo': { latitude: 37.8560, longitude: -122.2836, name: 'San Pablo Park, Berkeley' },
    'james kenney': { latitude: 37.8688, longitude: -122.2968, name: 'James Kenney Park, Berkeley' },
    'codornices': { latitude: 37.8894, longitude: -122.2628, name: 'Codornices Park, Berkeley' },
    'live oak': { latitude: 37.8847, longitude: -122.2685, name: 'Live Oak Park, Berkeley' },
    'evans diamond': { latitude: 37.8703, longitude: -122.2646, name: 'Evans Diamond, Berkeley' },
    'maxwell': { latitude: 37.8703, longitude: -122.2646, name: 'Maxwell Family Field, Berkeley' },
    'memorial park': { latitude: 37.8899, longitude: -122.2954, name: 'Memorial Park, Albany' },
    'castro park': { latitude: 37.9152, longitude: -122.3087, name: 'Castro Park, El Cerrito' },

    // Alameda, Emeryville & San Leandro
    'washington park': { latitude: 37.7719, longitude: -122.2745, name: 'Washington Park, Alameda' },
    'krusi': { latitude: 37.7618, longitude: -122.2472, name: 'Krusi Park, Alameda' },
    'rittler': { latitude: 37.7601, longitude: -122.2359, name: 'Rittler Park, Alameda' },
    'leydecker': { latitude: 37.7335, longitude: -122.2482, name: 'Leydecker Field, Alameda' },

    // San Francisco Diamonds & Parks
    'big rec': { latitude: 37.7686, longitude: -122.4674, name: 'Big Rec Field, San Francisco' },
    'nealon': { latitude: 37.7686, longitude: -122.4674, name: 'Nealon Field (Big Rec), SF' },
    'crocker amazon': { latitude: 37.7126, longitude: -122.4385, name: 'Crocker Amazon Park, San Francisco' },
    'balboa': { latitude: 37.7247, longitude: -122.4439, name: 'Balboa Park, San Francisco' },
    'moscone': { latitude: 37.8041, longitude: -122.4357, name: 'Moscone Field, San Francisco' },
    'lang field': { latitude: 37.7844, longitude: -122.4302, name: 'Lang Field, San Francisco' },
    'silver terrace': { latitude: 37.7333, longitude: -122.4042, name: 'Silver Terrace, San Francisco' },
    'jackson park': { latitude: 37.7635, longitude: -122.3986, name: 'Jackson Park, San Francisco' },
    'fort scott': { latitude: 37.8016, longitude: -122.4716, name: 'Fort Scott Field, Presidio SF' },

    // Contra Costa & Richmond
    'nicholl': { latitude: 37.9307, longitude: -122.3488, name: 'Nicholl Park, Richmond' },

    // Peninsula & South Bay
    'central park': { latitude: 37.5614, longitude: -122.3218, name: 'Central Park, San Mateo' },
    'baylands': { latitude: 37.4526, longitude: -122.1197, name: 'Baylands Athletic Center, Palo Alto' },
    'excite ballpark': { latitude: 37.3225, longitude: -121.8656, name: 'Excite Ballpark, San Jose' },
    'municipal stadium': { latitude: 37.3225, longitude: -121.8656, name: 'Municipal Stadium, San Jose' }
  };

  var CITY_COORDS_MAP = {
    // Regional City Fallbacks (checked only if no specific diamond matches)
    'oakland': { latitude: 37.8044, longitude: -122.2711, name: 'Oakland, CA' },
    'berkeley': { latitude: 37.8716, longitude: -122.2727, name: 'Berkeley, CA' },
    'alameda': { latitude: 37.7652, longitude: -122.2416, name: 'Alameda, CA' },
    'emeryville': { latitude: 37.8313, longitude: -122.2852, name: 'Emeryville, CA' },
    'san leandro': { latitude: 37.7249, longitude: -122.1561, name: 'San Leandro, CA' },
    'san francisco': { latitude: 37.7749, longitude: -122.4194, name: 'San Francisco, CA' },
    'richmond': { latitude: 37.9358, longitude: -122.3477, name: 'Richmond, CA' },
    'walnut creek': { latitude: 37.9101, longitude: -122.0652, name: 'Walnut Creek, CA' },
    'san jose': { latitude: 37.3382, longitude: -121.8863, name: 'San Jose, CA' },
    'palo alto': { latitude: 37.4419, longitude: -122.1430, name: 'Palo Alto, CA' },
    'san mateo': { latitude: 37.5630, longitude: -122.3255, name: 'San Mateo, CA' },
    'marin': { latitude: 37.9735, longitude: -122.5311, name: 'Marin County, CA' },
    'san rafael': { latitude: 37.9735, longitude: -122.5311, name: 'San Rafael, CA' }
  };

  /**
   * Parse latitude and longitude directly from coordinates or map links
   * Supports e.g. "37.8560, -122.2836", "@37.8560,-122.2836", or Google Maps query URLs
   */
  function extractCoordinates(str) {
    if (!str) return null;
    var s = String(str);
    var match = s.match(/(-?\d{1,2}\.\d{3,})\s*,\s*(-?\d{1,3}\.\d{3,})/);
    if (match) {
      var lat = parseFloat(match[1]);
      var lon = parseFloat(match[2]);
      if (!isNaN(lat) && !isNaN(lon) && lat >= -90 && lat <= 90 && lon >= -180 && lon <= 180) {
        var cleanName = s.replace(/https?:\/\/\S+/gi, '')
          .replace(/(-?\d{1,2}\.\d{3,})\s*,\s*(-?\d{1,3}\.\d{3,})/, '')
          .replace(/[@()#]/g, '')
          .trim();
        return {
          latitude: lat,
          longitude: lon,
          name: cleanName || 'Custom Diamond'
        };
      }
    }
    return null;
  }

  var GEOCODE_CACHE = {};

  async function fetchWithTimeout(url, timeoutMs, maxAttempts) {
    var ms = timeoutMs || 5000;
    var attempts = maxAttempts || 2;
    if (typeof AbortController === 'undefined') {
      return fetch(url, { cache: 'no-store' });
    }
    var lastErr = null;
    for (var attempt = 0; attempt < attempts; attempt++) {
      var controller = new AbortController();
      var timer = setTimeout(function() { controller.abort(); }, ms);
      try {
        return await fetch(url, { signal: controller.signal, cache: 'no-store' });
      } catch (err) {
        lastErr = err;
      } finally {
        clearTimeout(timer);
      }
    }
    throw lastErr || new Error('Weather request timed out');
  }

  /**
   * Live geocode lookup using Open-Meteo Geocoding API (client-side, free, no key required)
   */
  async function geocodeLocation(locationStr) {
    if (!locationStr || typeof fetch !== 'function') return null;
    var rawStr = String(locationStr).slice(0, 100);
    var query = rawStr
      .replace(/https?:\/\/\S+/gi, '')
      .replace(/\bfield\s*\d+\b/gi, '')
      .replace(/\bdiamond\s*\d+\b/gi, '')
      .replace(/[#@<>&"']/g, '')
      .trim();
    if (!query || query.length < 2 || !/[a-zA-Z0-9]/.test(query)) return null;

    var cacheKey = query.toLowerCase();
    if (Object.prototype.hasOwnProperty.call(GEOCODE_CACHE, cacheKey)) {
      return GEOCODE_CACHE[cacheKey] || null;
    }

    try {
      var url = 'https://geocoding-api.open-meteo.com/v1/search?name=' + encodeURIComponent(query) + '&count=1&language=en&format=json';
      var res = await fetchWithTimeout(url, 3500, 1);
      if (!res.ok) {
        GEOCODE_CACHE[cacheKey] = null;
        return null;
      }
      var data = await res.json();
      if (data && data.results && data.results.length > 0) {
        var first = data.results[0];
        var nameStr = first.name + (first.admin1 ? ', ' + first.admin1 : '');
        var result = {
          latitude: first.latitude,
          longitude: first.longitude,
          name: nameStr
        };
        GEOCODE_CACHE[cacheKey] = result;
        return result;
      }
      GEOCODE_CACHE[cacheKey] = null;
    } catch (err) {
      // Return null on network error to allow fallback
    }
    return null;
  }

  function getCoordsForLocation(locationStr) {
    if (!locationStr) return DEFAULT_COORDS;

    // 1. Direct coordinates regex check
    var directCoords = extractCoordinates(locationStr);
    if (directCoords) return directCoords;

    var lower = String(locationStr).toLowerCase();

    // 2. Specific diamond/field check (longest keys first for specific matches)
    var fieldKeys = Object.keys(FIELD_COORDS_MAP);
    fieldKeys.sort(function(a, b) { return b.length - a.length; });
    for (var i = 0; i < fieldKeys.length; i++) {
      if (lower.indexOf(fieldKeys[i]) !== -1) {
        return FIELD_COORDS_MAP[fieldKeys[i]];
      }
    }

    // 3. Broad city fallbacks (only if no diamond/field matched)
    var cityKeys = Object.keys(CITY_COORDS_MAP);
    cityKeys.sort(function(a, b) { return b.length - a.length; });
    for (var j = 0; j < cityKeys.length; j++) {
      if (lower.indexOf(cityKeys[j]) !== -1) {
        return CITY_COORDS_MAP[cityKeys[j]];
      }
    }

    // 4. In-memory geocode cache check
    var cleanKey = lower.replace(/https?:\/\/\S+/gi, '').replace(/\bfield\s*\d+\b/gi, '').trim();
    if (GEOCODE_CACHE[cleanKey]) {
      return GEOCODE_CACHE[cleanKey];
    }

    return DEFAULT_COORDS;
  }

  async function resolveCoordsForLocation(locationStr) {
    if (!locationStr) return DEFAULT_COORDS;

    var syncResult = getCoordsForLocation(locationStr);
    if (syncResult !== DEFAULT_COORDS) {
      return syncResult;
    }

    // Dynamic geocoding fallback
    try {
      var geocoded = await geocodeLocation(locationStr);
      if (geocoded) return geocoded;
    } catch (e) {
      console.warn('[Weather] Geocoding fallback failed:', e);
    }

    return DEFAULT_COORDS;
  }

  // WMO Weather code interpretations (WMO Code -> Emoji + Plain Description)
  function getWeatherCodeInfo(code) {
    var c = parseInt(code, 10);
    if (isNaN(c)) return { emoji: '⛅', condition: 'Fair', isRain: false };

    if (c === 0) return { emoji: '☀️', condition: 'Sunny & Clear', isRain: false };
    if (c === 1) return { emoji: '🌤️', condition: 'Mainly Clear', isRain: false };
    if (c === 2) return { emoji: '⛅', condition: 'Partly Cloudy', isRain: false };
    if (c === 3) return { emoji: '☁️', condition: 'Overcast', isRain: false };
    if (c === 45 || c === 48) return { emoji: '🌫️', condition: 'Foggy', isRain: false };
    if (c >= 51 && c <= 55) return { emoji: '🌦️', condition: 'Light Drizzle', isRain: true };
    if (c === 56 || c === 57) return { emoji: '🌧️', condition: 'Freezing Drizzle', isRain: true };
    if (c === 61) return { emoji: '🌧️', condition: 'Light Rain', isRain: true };
    if (c === 63) return { emoji: '🌧️', condition: 'Moderate Rain', isRain: true };
    if (c === 65) return { emoji: '🌧️', condition: 'Heavy Rain', isRain: true };
    if (c === 66 || c === 67) return { emoji: '🌧️', condition: 'Freezing Rain', isRain: true };
    if (c >= 71 && c <= 77) return { emoji: '🌨️', condition: 'Snow Showers', isRain: true };
    if (c === 80) return { emoji: '🌦️', condition: 'Scattered Showers', isRain: true };
    if (c === 81) return { emoji: '🌧️', condition: 'Moderate Showers', isRain: true };
    if (c === 82) return { emoji: '🌧️', condition: 'Heavy Rain Showers', isRain: true };
    if (c >= 95) return { emoji: '⛈️', condition: 'Thunderstorm', isRain: true };

    return { emoji: '⛅', condition: 'Partly Cloudy', isRain: false };
  }

  // Parse ISO date string to Pacific Time parts (America/Los_Angeles)
  function getPacificDateParts(isoStr) {
    if (!isoStr) return null;
    var str = String(isoStr).trim();
    // Normalize date-only string (e.g. "2026-11-15") to target noon Pacific (20:00 UTC in standard time)
    // so JS Date doesn't parse it as UTC midnight and roll back to the previous calendar day in Pacific
    if (/^\d{4}-\d{2}-\d{2}$/.test(str)) {
      str = str + 'T20:00:00.000Z';
    } else if (/^\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}/.test(str)) {
      str = str.replace(' ', 'T');
      if (str.indexOf('Z') === -1 && str.indexOf('+') === -1 && str.indexOf('-') === -1) {
        str = str + 'Z';
      }
    }
    var d = new Date(str);
    if (isNaN(d.getTime())) return null;
    try {
      var formatter = new Intl.DateTimeFormat('en-US', {
        timeZone: 'America/Los_Angeles',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false
      });
      var parts = formatter.formatToParts(d);
      var partMap = {};
      for (var i = 0; i < parts.length; i++) {
        partMap[parts[i].type] = parts[i].value;
      }
      var h = partMap.hour === '24' ? '00' : partMap.hour;
      return {
        year: partMap.year,
        month: partMap.month,
        day: partMap.day,
        hour: h,
        dateKey: partMap.year + '-' + partMap.month + '-' + partMap.day,
        hourKey: partMap.year + '-' + partMap.month + '-' + partMap.day + 'T' + h + ':00'
      };
    } catch (e) {
      // Fallback
      var y = d.getUTCFullYear();
      var m = String(d.getUTCMonth() + 1).padStart(2, '0');
      var day = String(d.getUTCDate()).padStart(2, '0');
      return {
        year: String(y),
        month: m,
        day: day,
        hour: '12',
        dateKey: y + '-' + m + '-' + day,
        hourKey: y + '-' + m + '-' + day + 'T12:00'
      };
    }
  }

  // Fetch forecast from Open-Meteo with client-side cache and in-flight deduplication
  var inMemoryCache = {};
  var inFlightForecasts = {};
  var lastUpdatedByCoord = {};
  var updatedStampSeq = 0;
  var updatedStampTimer = null;

  function formatUpdatedAgo(timestampMs) {
    var ts = Number(timestampMs);
    if (!isFinite(ts) || ts <= 0) return '';
    var diffMs = Math.max(0, Date.now() - ts);
    if (diffMs < 60000) return 'Updated just now';
    var mins = Math.floor(diffMs / 60000);
    if (mins < 60) return 'Updated ' + mins + 'm ago';
    var hours = Math.floor(mins / 60);
    if (hours < 24) return 'Updated ' + hours + 'h ago';
    var days = Math.floor(hours / 24);
    return 'Updated ' + days + 'd ago';
  }

  function escapeStampAttr(s) {
    var esc = (typeof window !== 'undefined' && window.API && window.API.escapeHtml) ? window.API.escapeHtml : function(v) {
      return String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    };
    return esc(s);
  }

  function renderUpdatedStampHtml(timestampMs, surfaceId, priority) {
    var ts = Number(timestampMs);
    if (!isFinite(ts) || ts <= 0) return '';
    var label = formatUpdatedAgo(ts);
    if (!label) return '';
    updatedStampSeq += 1;
    var prio = Number(priority);
    if (!isFinite(prio)) prio = 10;
    var titleText = '';
    try {
      titleText = 'Last updated ' + new Date(ts).toLocaleString();
    } catch (e) { /* ignore locale formatting errors */ }
    return '<span class="weather-updated-stamp"' +
      ' data-weather-updated-ts="' + String(Math.floor(ts)) + '"' +
      ' data-weather-surface="' + escapeStampAttr(surfaceId || 'default') + '"' +
      ' data-weather-priority="' + String(prio) + '"' +
      ' data-weather-seq="' + String(updatedStampSeq) + '"' +
      (titleText ? ' title="' + escapeStampAttr(titleText) + '"' : '') +
      ' hidden>' + escapeStampAttr(label) + '</span>';
  }

  function isStampContainerVisible(stampEl) {
    if (!stampEl) return false;
    var node = /** @type {any} */ (stampEl.parentNode || stampEl.parentElement || null);
    if (!node) return true;
    while (node && node.nodeType === 1) {
      if (node.hidden) return false;
      if (node.style && node.style.display === 'none') return false;
      if (typeof window !== 'undefined' && typeof window.getComputedStyle === 'function') {
        try {
          var cs = window.getComputedStyle(node);
          if (cs && (cs.display === 'none' || cs.visibility === 'hidden')) return false;
        } catch (e) { /* ignore non-Element mock nodes */ }
      }
      node = node.parentNode || node.parentElement || null;
    }
    return true;
  }

  function ensureUpdatedStampTicker() {
    if (updatedStampTimer) return;
    if (typeof setInterval !== 'function' || typeof document === 'undefined') return;
    updatedStampTimer = setInterval(function() {
      syncUpdatedStampVisibility();
    }, 60000);
    if (updatedStampTimer && typeof updatedStampTimer.unref === 'function') {
      updatedStampTimer.unref();
    }
  }

  function syncUpdatedStampVisibility() {
    if (typeof document === 'undefined' || typeof document.querySelectorAll !== 'function') return null;
    var stamps = document.querySelectorAll('.weather-updated-stamp');
    if (!stamps || stamps.length === 0) return null;

    var winner = null;
    var winnerPrio = -Infinity;
    var winnerSeq = -Infinity;

    for (var i = 0; i < stamps.length; i++) {
      var st = /** @type {HTMLElement} */ (stamps[i]);
      var ts = st.getAttribute ? st.getAttribute('data-weather-updated-ts') : (st.dataset ? st.dataset.weatherUpdatedTs : null);
      if (ts) {
        var label = formatUpdatedAgo(Number(ts));
        if (label) st.textContent = label;
      }
      if (!isStampContainerVisible(st)) continue;
      var prio = Number((st.getAttribute && st.getAttribute('data-weather-priority')) || 0);
      var seq = Number((st.getAttribute && st.getAttribute('data-weather-seq')) || 0);
      if (!isFinite(prio)) prio = 0;
      if (!isFinite(seq)) seq = 0;
      if (prio > winnerPrio || (prio === winnerPrio && seq > winnerSeq)) {
        winner = st;
        winnerPrio = prio;
        winnerSeq = seq;
      }
    }

    for (var j = 0; j < stamps.length; j++) {
      var el = /** @type {HTMLElement} */ (stamps[j]);
      var shouldHide = el !== winner;
      el.hidden = shouldHide;
      if (el.setAttribute && el.removeAttribute) {
        if (shouldHide) el.setAttribute('hidden', '');
        else el.removeAttribute('hidden');
      }
    }

    ensureUpdatedStampTicker();
    return winner;
  }

  var WEATHER_CACHE_PREFIX = 'pbf_weather_cache_nbm_';

  function normalizeModelSection(section) {
    if (!section || typeof section !== 'object') return section;
    var keys = Object.keys(section);
    var nbmSuffix = '_ncep_nbm_conus';
    var bestSuffix = '_best_match';
    var baseNames = {};
    var hasSuffixed = false;

    for (var i = 0; i < keys.length; i++) {
      var k = keys[i];
      if (k.length > nbmSuffix.length && k.slice(-nbmSuffix.length) === nbmSuffix) {
        baseNames[k.slice(0, -nbmSuffix.length)] = true;
        hasSuffixed = true;
      } else if (k.length > bestSuffix.length && k.slice(-bestSuffix.length) === bestSuffix) {
        baseNames[k.slice(0, -bestSuffix.length)] = true;
        hasSuffixed = true;
      }
    }
    if (!hasSuffixed) return section;

    var out = {};
    for (var j = 0; j < keys.length; j++) {
      var key = keys[j];
      if (
        !(key.length > nbmSuffix.length && key.slice(-nbmSuffix.length) === nbmSuffix) &&
        !(key.length > bestSuffix.length && key.slice(-bestSuffix.length) === bestSuffix)
      ) {
        out[key] = section[key];
      }
    }

    var bases = Object.keys(baseNames);
    for (var b = 0; b < bases.length; b++) {
      var base = bases[b];
      var nbmArr = Array.isArray(section[base + nbmSuffix]) ? section[base + nbmSuffix] : null;
      var bestArr = Array.isArray(section[base + bestSuffix]) ? section[base + bestSuffix] : null;
      if (!nbmArr && !bestArr) continue;
      if (!nbmArr) {
        out[base] = bestArr;
        continue;
      }
      if (!bestArr) {
        out[base] = nbmArr;
        continue;
      }
      var len = Math.max(nbmArr.length, bestArr.length);
      var merged = new Array(len);
      for (var idx = 0; idx < len; idx++) {
        var nVal = idx < nbmArr.length ? nbmArr[idx] : null;
        merged[idx] = nVal != null ? nVal : (idx < bestArr.length ? bestArr[idx] : null);
      }
      out[base] = merged;
    }
    return out;
  }

  function normalizeForecastPayload(data) {
    if (!data || typeof data !== 'object') return data;
    var normHourly = data.hourly ? normalizeModelSection(data.hourly) : data.hourly;
    var normDaily = data.daily ? normalizeModelSection(data.daily) : data.daily;
    if (normHourly === data.hourly && normDaily === data.daily) {
      return data;
    }
    return Object.assign({}, data, { hourly: normHourly, daily: normDaily });
  }

  function isValidForecastPayload(data) {
    return Boolean(data && !data.error && data.hourly && Array.isArray(data.hourly.time) && data.hourly.time.length > 0);
  }

  async function fetchForecast(lat, lon, onFreshData) {
    var coordSuffix = Number(lat).toFixed(4) + '_' + Number(lon).toFixed(4);
    var key = WEATHER_CACHE_PREFIX + coordSuffix;
    var staleFallback = null;
    var staleFallbackTimestamp = 0;
    var staleFallbackAge = Infinity;
    var MAX_STALE_FALLBACK_AGE_MS = 24 * 60 * 60 * 1000;
    var now = Date.now();

    // 1. Check in-memory cache
    var mem = inMemoryCache[key];
    if (mem && isValidForecastPayload(mem.data)) {
      var memTs = Number(mem.timestamp) || now;
      var memAge = now - (mem.timestamp || 0);
      if (memAge < HEURISTIC_CONFIG.CACHE_TTL_MS) {
        lastUpdatedByCoord[key] = memTs;
        return mem.data;
      }
      if (memAge < MAX_STALE_FALLBACK_AGE_MS) {
        staleFallback = mem.data;
        staleFallbackTimestamp = memTs;
        staleFallbackAge = memAge;
      }
    }

    // 2. Check persistent localStorage, then sessionStorage
    try {
      if (typeof localStorage !== 'undefined') {
        var rawLocal = localStorage.getItem(key);
        if (rawLocal) {
          var parsedLocal = JSON.parse(rawLocal);
          if (parsedLocal && isValidForecastPayload(parsedLocal.data)) {
            var localTs = Number(parsedLocal.timestamp) || now;
            var localAge = now - (parsedLocal.timestamp || 0);
            if (localAge < HEURISTIC_CONFIG.CACHE_TTL_MS) {
              inMemoryCache[key] = parsedLocal;
              lastUpdatedByCoord[key] = localTs;
              return parsedLocal.data;
            }
            if (localAge < MAX_STALE_FALLBACK_AGE_MS && localAge < staleFallbackAge) {
              staleFallback = parsedLocal.data;
              staleFallbackTimestamp = localTs;
              staleFallbackAge = localAge;
            }
          }
        }
      }
    } catch (e) { /* localStorage cache unavailable or invalid JSON */ }

    try {
      if (typeof sessionStorage !== 'undefined') {
        var raw = sessionStorage.getItem(key);
        if (raw) {
          var parsed = JSON.parse(raw);
          if (parsed && isValidForecastPayload(parsed.data)) {
            var ssTs = Number(parsed.timestamp) || now;
            var ssAge = now - (parsed.timestamp || 0);
            if (ssAge < HEURISTIC_CONFIG.CACHE_TTL_MS) {
              inMemoryCache[key] = parsed;
              lastUpdatedByCoord[key] = ssTs;
              return parsed.data;
            }
            if (ssAge < MAX_STALE_FALLBACK_AGE_MS && ssAge < staleFallbackAge) {
              staleFallback = parsed.data;
              staleFallbackTimestamp = ssTs;
              staleFallbackAge = ssAge;
            }
          }
        }
      }
    } catch (e) { /* sessionStorage cache unavailable or invalid JSON */ }

    var startNetworkFetch = function() {
      if (inFlightForecasts[key]) {
        return inFlightForecasts[key];
      }

      var url = 'https://api.open-meteo.com/v1/forecast?' +
        'latitude=' + encodeURIComponent(lat) +
        '&longitude=' + encodeURIComponent(lon) +
        '&hourly=precipitation,weathercode,temperature_2m,apparent_temperature,cloud_cover,cloud_cover_low,cloud_cover_mid,cloud_cover_high,direct_radiation,wind_speed_10m,wind_direction_10m' +
        '&daily=precipitation_sum,precipitation_probability_max,weathercode,temperature_2m_max,temperature_2m_min,sunset,uv_index_max' +
        '&temperature_unit=fahrenheit' +
        '&wind_speed_unit=mph' +
        '&precipitation_unit=inch' +
        '&timezone=America%2FLos_Angeles' +
        '&forecast_days=10' +
        '&past_days=6' +
        '&models=best_match,ncep_nbm_conus';

      var reqPromise = (async function() {
        try {
          var res = await fetchWithTimeout(url, 8000, 2);
          if (!res.ok) {
            throw new Error('Open-Meteo request failed with HTTP ' + res.status);
          }
          var data = normalizeForecastPayload(await res.json());
          if (!isValidForecastPayload(data)) {
            throw new Error('Open-Meteo returned invalid forecast payload');
          }

          var cacheEntry = { timestamp: Date.now(), data: data };
          inMemoryCache[key] = cacheEntry;
          lastUpdatedByCoord[key] = cacheEntry.timestamp;
          var serializedEntry = null;
          try {
            serializedEntry = JSON.stringify(cacheEntry);
          } catch (e) { /* skip storage persistence if forecast payload cannot be serialized */ }
          if (serializedEntry) {
            try {
              if (typeof localStorage !== 'undefined') localStorage.setItem(key, serializedEntry);
            } catch (e) { /* localStorage quota / private mode */ }
            try {
              if (typeof sessionStorage !== 'undefined') sessionStorage.setItem(key, serializedEntry);
            } catch (e) { /* sessionStorage quota / private mode */ }
          }

          return data;
        } catch (err) {
          if (staleFallback) {
            lastUpdatedByCoord[key] = staleFallbackTimestamp || now;
            return staleFallback;
          }
          throw err;
        } finally {
          delete inFlightForecasts[key];
        }
      })();

      inFlightForecasts[key] = reqPromise;
      return reqPromise;
    };

    // Stale-while-revalidate: serve recent (<4h) cached forecast immediately, then live-update UI once fresh data arrives
    if (staleFallback && staleFallbackAge < HEURISTIC_CONFIG.STALE_MAX_AGE_MS) {
      lastUpdatedByCoord[key] = staleFallbackTimestamp || now;
      startNetworkFetch().then(function(freshData) {
        if (typeof onFreshData === 'function' && freshData) {
          try {
            onFreshData(freshData);
          } catch (cbErr) {
            console.warn('[Weather] Failed to apply refreshed forecast:', cbErr);
          }
        }
      }).catch(function() { /* background refresh best-effort */ });
      return staleFallback;
    }

    return startNetworkFetch();
  }

  /**
   * Warm the default field (Bushrod Park) forecast in parallel with page API calls
   */
  function prefetchDefault() {
    if (typeof fetch !== 'function') return;
    fetchForecast(DEFAULT_COORDS.latitude, DEFAULT_COORDS.longitude).catch(function() { /* non-blocking warmup */ });
  }

  /**
   * Helper: Get current date key in America/Los_Angeles timezone (YYYY-MM-DD)
   */
  function getPacificTodayDateKey() {
    try {
      var formatter = new Intl.DateTimeFormat('en-US', {
        timeZone: 'America/Los_Angeles',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit'
      });
      var parts = formatter.formatToParts(new Date());
      var partMap = {};
      for (var i = 0; i < parts.length; i++) {
        partMap[parts[i].type] = parts[i].value;
      }
      return partMap.year + '-' + partMap.month + '-' + partMap.day;
    } catch (e) {
      var now = new Date();
      var y = now.getFullYear();
      var m = String(now.getMonth() + 1).padStart(2, '0');
      var d = String(now.getDate()).padStart(2, '0');
      return y + '-' + m + '-' + d;
    }
  }

  /**
   * Helper: Build 5-day daily forecast breakdown for the event day and 4 previous days
   */
  function buildDailyForecast(dailyData, hourlyData, targetDateKey, todayDateKey) {
    var days = [];
    var weekdays = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    var currentTodayKey = todayDateKey || getPacificTodayDateKey();

    if (dailyData && Array.isArray(dailyData.time) && dailyData.time.length > 0) {
      var targetIdx = -1;
      if (targetDateKey) {
        targetIdx = dailyData.time.indexOf(targetDateKey);
      }
      var endIdx = targetIdx !== -1 ? targetIdx + 1 : dailyData.time.length;
      var startIdx = Math.max(0, endIdx - 5);

      var sliceTimes = dailyData.time.slice(startIdx, endIdx);
      var slicePrecip = dailyData.precipitation_sum ? dailyData.precipitation_sum.slice(startIdx, endIdx) : [];
      var sliceCodes = dailyData.weathercode ? dailyData.weathercode.slice(startIdx, endIdx) : [];
      var sliceProb = dailyData.precipitation_probability_max ? dailyData.precipitation_probability_max.slice(startIdx, endIdx) : [];
      var sliceMax = dailyData.temperature_2m_max ? dailyData.temperature_2m_max.slice(startIdx, endIdx) : [];
      var sliceMin = dailyData.temperature_2m_min ? dailyData.temperature_2m_min.slice(startIdx, endIdx) : [];

      for (var i = 0; i < sliceTimes.length; i++) {
        var dateStr = sliceTimes[i];
        var parts = dateStr.split('-');
        var weekdayShort = '';
        var monthDay = '';
        if (parts.length === 3) {
          var dateObj = new Date(parseInt(parts[0], 10), parseInt(parts[1], 10) - 1, parseInt(parts[2], 10), 12, 0, 0);
          weekdayShort = weekdays[dateObj.getDay()] || '';
          monthDay = parseInt(parts[1], 10) + '/' + parseInt(parts[2], 10);
        }
        var rainVal = Math.round((Number(slicePrecip[i]) || 0) * 100) / 100;
        var code = sliceCodes[i] || 0;
        var wInfo = getWeatherCodeInfo(code);
        var isGame = Boolean(targetDateKey && dateStr === targetDateKey);
        var isToday = Boolean(currentTodayKey && dateStr === currentTodayKey);

        days.push({
          date: dateStr,
          dayName: weekdayShort || ('Day ' + (i + 1)),
          dayMonth: monthDay || '',
          rain: rainVal,
          rainFormatted: rainVal.toFixed(2) + '"',
          code: code,
          emoji: wInfo.emoji,
          condition: wInfo.condition,
          prob: sliceProb[i] != null ? Math.round(sliceProb[i]) : null,
          tempMax: sliceMax[i] != null ? Math.round(sliceMax[i]) : null,
          tempMin: sliceMin[i] != null ? Math.round(sliceMin[i]) : null,
          isGameDay: isGame,
          isToday: isToday
        });
      }
    } else if (dailyData && Array.isArray(dailyData.precipitation_sum) && dailyData.precipitation_sum.length > 0) {
      var pSlice = dailyData.precipitation_sum.slice(-5);
      for (var pi = 0; pi < pSlice.length; pi++) {
        var pVal = Math.round((Number(pSlice[pi]) || 0) * 100) / 100;
        var isLast = (pi === pSlice.length - 1);
        days.push({
          date: '',
          dayName: 'Day ' + (pi + 1),
          dayMonth: '',
          rain: pVal,
          rainFormatted: pVal.toFixed(2) + '"',
          code: 0,
          emoji: '☀️',
          condition: 'Clear',
          isGameDay: isLast,
          isToday: false
        });
      }
    } else if (hourlyData && Array.isArray(hourlyData.time) && hourlyData.time.length > 0) {
      var byDate = {};
      var dateOrder = [];
      for (var h = 0; h < hourlyData.time.length; h++) {
        var t = hourlyData.time[h];
        var dKey = t.split('T')[0];
        if (!byDate[dKey]) {
          byDate[dKey] = { precip: 0, code: 0, temps: [] };
          dateOrder.push(dKey);
        }
        var r = Number(hourlyData.precipitation[h]) || 0;
        byDate[dKey].precip += r;
        if (t.indexOf('T12:00') !== -1 || byDate[dKey].code === 0) {
          byDate[dKey].code = hourlyData.weathercode ? (hourlyData.weathercode[h] || 0) : 0;
        }
        if (hourlyData.temperature_2m && hourlyData.temperature_2m[h] != null) {
          byDate[dKey].temps.push(hourlyData.temperature_2m[h]);
        }
      }
      var hTargetIdx = -1;
      if (targetDateKey) {
        hTargetIdx = dateOrder.indexOf(targetDateKey);
      }
      var hEndIdx = hTargetIdx !== -1 ? hTargetIdx + 1 : dateOrder.length;
      var hStartIdx = Math.max(0, hEndIdx - 5);
      var sliceDateKeys = dateOrder.slice(hStartIdx, hEndIdx);

      for (var j = 0; j < sliceDateKeys.length; j++) {
        var dk = sliceDateKeys[j];
        var item = byDate[dk];
        var pParts = dk.split('-');
        var pDateObj = new Date(parseInt(pParts[0], 10), parseInt(pParts[1], 10) - 1, parseInt(pParts[2], 10), 12, 0, 0);
        var pWeekday = weekdays[pDateObj.getDay()] || '';
        var pRain = Math.round(item.precip * 100) / 100;
        var pInfo = getWeatherCodeInfo(item.code);
        var pMax = item.temps.length ? Math.round(Math.max.apply(null, item.temps)) : null;
        var pMin = item.temps.length ? Math.round(Math.min.apply(null, item.temps)) : null;
        var hIsGame = Boolean(targetDateKey && dk === targetDateKey);
        var hIsToday = Boolean(currentTodayKey && dk === currentTodayKey);

        days.push({
          date: dk,
          dayName: pWeekday,
          dayMonth: parseInt(pParts[1], 10) + '/' + parseInt(pParts[2], 10),
          rain: pRain,
          rainFormatted: pRain.toFixed(2) + '"',
          code: item.code,
          emoji: pInfo.emoji,
          condition: pInfo.condition,
          prob: null,
          tempMax: pMax,
          tempMin: pMin,
          isGameDay: hIsGame,
          isToday: hIsToday
        });
      }
    }

    return days;
  }

  /**
   * Helper: Convert wind degrees (0-360) to 8-point compass direction
   */
  async function getForecastForGame(eventDateIso, locationStr, onUpdate) {
    var parts = getPacificDateParts(eventDateIso);
    if (!parts) return null;

    var coords = await resolveCoordsForLocation(locationStr);
    var coordKey = WEATHER_CACHE_PREFIX + Number(coords.latitude).toFixed(4) + '_' + Number(coords.longitude).toFixed(4);
    var buildResult = function(rawData) {
      var drainage = calculateFieldDrainage(rawData.hourly, parts.hourKey, rawData.daily);
      if (drainage && drainage.available) {
        drainage.locationName = coords.name;
        drainage.dateKey = parts.dateKey;
        drainage.updatedAt = lastUpdatedByCoord[coordKey] || null;
      }
      return drainage;
    };
    try {
      var onFresh = typeof onUpdate === 'function'
        ? function(freshData) {
            var updated = buildResult(freshData);
            if (updated) onUpdate(updated);
          }
        : null;
      var data = await fetchForecast(coords.latitude, coords.longitude, onFresh);
      return buildResult(data) || {
        available: false,
        error: true,
        message: 'Weather forecast temporarily unavailable'
      };
    } catch (err) {
      console.warn('[Weather] Unable to load forecast:', err.message);
      return {
        available: false,
        error: true,
        message: 'Weather forecast temporarily unavailable'
      };
    }
  }

  /**
   * Render horizontal 5-day rainfall & weather outlook cards across the panel
   */
  var root = typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this);
  var W = root._WeatherInternal = root._WeatherInternal || {};
  if ((typeof window === 'undefined' || (typeof module !== 'undefined' && module.exports)) && typeof require === 'function' && typeof W.calculateFieldDrainage !== 'function') {
    var wSubs = ['./weather/drainage.js', './weather/render.js'];
    for (var wi = 0; wi < wSubs.length; wi++) {
      try { var wp = require.resolve(wSubs[wi]); if (require.cache && require.cache[wp]) delete require.cache[wp]; } catch (e) { /* ignore */ }
      try { require(wSubs[wi]); } catch (e) { /* ignore */ }
    }
  }
  W.HEURISTIC_CONFIG = HEURISTIC_CONFIG;
  W.buildDailyForecast = buildDailyForecast;
  W.getWeatherCodeInfo = getWeatherCodeInfo;
  W.getPacificDateParts = getPacificDateParts;
  W.getPacificTodayDateKey = getPacificTodayDateKey;
  W.getForecastForGame = getForecastForGame;
  W.normalizeForecastPayload = normalizeForecastPayload;
  W.formatUpdatedAgo = formatUpdatedAgo;
  W.renderUpdatedStampHtml = renderUpdatedStampHtml;
  W.syncUpdatedStampVisibility = syncUpdatedStampVisibility;
  var calculateFieldDrainage = W.calculateFieldDrainage;
  var renderDailyRainTrackHtml = W.renderDailyRainTrackHtml;
  var renderFiveDayLinePlotHtml = W.renderFiveDayLinePlotHtml;
  var renderLoadingWidget = W.renderLoadingWidget;
  var renderAssistantWidget = W.renderAssistantWidget;
  var populateCardWeatherBadges = W.populateCardWeatherBadges;
  window.WeatherService = {
    HEURISTIC_CONFIG: HEURISTIC_CONFIG,
    extractCoordinates: extractCoordinates,
    getCoordsForLocation: getCoordsForLocation,
    resolveCoordsForLocation: resolveCoordsForLocation,
    getWeatherCodeInfo: getWeatherCodeInfo,
    getPacificDateParts: getPacificDateParts,
    getPacificTodayDateKey: getPacificTodayDateKey,
    fetchForecast: fetchForecast,
    normalizeForecastPayload: normalizeForecastPayload,
    prefetchDefault: prefetchDefault,
    calculateFieldDrainage: calculateFieldDrainage,
    buildDailyForecast: buildDailyForecast,
    renderDailyRainTrackHtml: renderDailyRainTrackHtml,
    renderFiveDayLinePlotHtml: renderFiveDayLinePlotHtml,
    getForecastForGame: getForecastForGame,
    renderLoadingWidget: renderLoadingWidget,
    renderAssistantWidget: renderAssistantWidget,
    populateCardWeatherBadges: populateCardWeatherBadges,
    formatUpdatedAgo: formatUpdatedAgo,
    renderUpdatedStampHtml: renderUpdatedStampHtml,
    syncUpdatedStampVisibility: syncUpdatedStampVisibility
  };

})(window);
