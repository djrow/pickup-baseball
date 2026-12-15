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
 * Boot / Deploy Configuration Layer (ADR-0001)
 * Resolves community identity, adapter selectors, and sport feature flags purely
 * from environment bindings and the selected preset, with zero D1 database reads.
 */

import { DEFAULT_SITE_CONFIG } from '../../site.config.default.js';
import { SITE_CONFIG } from '../../site.config.js';

/** @type {'generic-community'} */
export const PRESET_GENERIC_COMMUNITY = 'generic-community';
/** @type {'pickup-baseball'} */
export const PRESET_PICKUP_BASEBALL = 'pickup-baseball';

const VALID_MAIL_PROVIDERS = new Set(['resend', 'brevo', 'mock']);
const VALID_STORAGE_PROVIDERS = new Set(['r2', 'gdrive', 'local']);

const RESOLVED_CONFIG_MARKER = Symbol('ResolvedBootConfig');

/**
 * @param {any} val
 * @returns {string}
 */
function cleanString(val) {
  return typeof val === 'string' ? val.trim() : (val === undefined || val === null ? '' : String(val).trim());
}

/**
 * @param {any} rawOrigin
 * @returns {string}
 */
function normalizePublicOrigin(rawOrigin) {
  const trimmed = cleanString(rawOrigin);
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.origin;
    }
  } catch (e) {
    /* invalid PUBLIC_ORIGIN ignored */
  }
  return '';
}

/**
 * @param {any} rawUrl
 * @param {string} fallback
 * @returns {string}
 */
function sanitizeHandbookUrl(rawUrl, fallback) {
  const trimmed = cleanString(rawUrl);
  if (!trimmed) return fallback;
  if (trimmed.startsWith('/') && !trimmed.startsWith('//') && !trimmed.startsWith('/\\')) {
    return trimmed;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.href;
    }
  } catch (e) {
    /* invalid HANDBOOK_URL ignored */
  }
  return fallback;
}

/**
 * @param {any} rawVal
 * @param {boolean} fallback
 * @returns {boolean}
 */
function parseBooleanFlag(rawVal, fallback) {
  if (rawVal === undefined || rawVal === null) return fallback;
  if (typeof rawVal === 'boolean') return rawVal;
  if (typeof rawVal === 'number') {
    if (rawVal === 1) return true;
    if (rawVal === 0) return false;
    return fallback;
  }
  const normalized = String(rawVal).trim().toLowerCase();
  if (!normalized) return fallback;
  if (normalized === '1' || normalized === 'true' || normalized === 'yes' || normalized === 'on') {
    return true;
  }
  if (normalized === '0' || normalized === 'false' || normalized === 'no' || normalized === 'off') {
    return false;
  }
  return fallback;
}

/**
 * @param {any} rawVal
 * @param {number} fallback
 * @returns {number}
 */
function parsePositiveInt(rawVal, fallback) {
  if (rawVal === undefined || rawVal === null || rawVal === '') return fallback;
  const parsed = Number.parseInt(String(rawVal).trim(), 10);
  if (!Number.isFinite(parsed) || parsed <= 0) return fallback;
  return parsed;
}

/**
 * @param {Record<string, any>} env
 * @returns {'resend' | 'brevo' | 'mock'}
 */
function resolveMailProvider(env) {
  const explicit = cleanString(env.MAIL_PROVIDER).toLowerCase();
  if (VALID_MAIL_PROVIDERS.has(explicit)) {
    return /** @type {'resend' | 'brevo' | 'mock'} */ (explicit);
  }
  if (cleanString(env.RESEND_API_KEY)) return 'resend';
  if (cleanString(env.BREVO_API_KEY)) return 'brevo';
  return 'mock';
}

/**
 * @param {Record<string, any>} env
 * @returns {'r2' | 'gdrive' | 'local'}
 */
function resolveStorageProvider(env) {
  const explicit = cleanString(env.STORAGE_PROVIDER).toLowerCase();
  if (VALID_STORAGE_PROVIDERS.has(explicit)) {
    return /** @type {'r2' | 'gdrive' | 'local'} */ (explicit);
  }
  if (env.MEDIA_BUCKET || env.R2_BUCKET || cleanString(env.R2_ACCOUNT_ID)) return 'r2';
  if (cleanString(env.GDRIVE_CLIENT_ID) || cleanString(env.GOOGLE_DRIVE_FOLDER_ID) || cleanString(env.GDRIVE_FOLDER_ID)) return 'gdrive';
  return 'local';
}

const VALID_ICE_URL_SCHEME_RX = /^(?:stuns?|turns?):[^\s]+$/i;
const TURN_URL_SCHEME_RX = /^turns?:/i;

/**
 * Parse and sanitize optional `TURN_ICE_SERVERS_JSON` from environment bindings.
 * Invalid JSON or non-array values fall back safely to `[]`.
 *
 * @param {any} rawVal
 * @returns {Array<{ urls: string | string[], username?: string, credential?: string }>}
 */
function parseTurnIceServers(rawVal) {
  if (rawVal === undefined || rawVal === null || rawVal === '') return [];
  let parsed = rawVal;
  if (typeof rawVal === 'string') {
    const trimmed = rawVal.trim();
    if (!trimmed) return [];
    try {
      parsed = JSON.parse(trimmed);
    } catch (e) {
      return [];
    }
  }
  if (!Array.isArray(parsed)) return [];

  /** @type {Array<{ urls: string | string[], username?: string, credential?: string }>} */
  const out = [];
  for (const item of parsed) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const rawUrls = item.urls !== undefined ? item.urls : item.url;
    /** @type {string | string[] | null} */
    let urls = null;
    if (typeof rawUrls === 'string') {
      const u = rawUrls.trim();
      if (VALID_ICE_URL_SCHEME_RX.test(u)) {
        urls = u;
      }
    } else if (Array.isArray(rawUrls)) {
      const validList = [];
      for (const candidate of rawUrls) {
        if (typeof candidate === 'string') {
          const u = candidate.trim();
          if (VALID_ICE_URL_SCHEME_RX.test(u)) {
            validList.push(u);
          }
        }
      }
      if (validList.length > 0) {
        urls = validList;
      }
    }
    if (!urls) continue;

    /** @type {{ urls: string | string[], username?: string, credential?: string }} */
    const entry = { urls };
    if (typeof item.username === 'string' && item.username.trim()) {
      entry.username = item.username.trim();
    }
    if (typeof item.credential === 'string' && item.credential.trim()) {
      entry.credential = item.credential.trim();
    }
    out.push(entry);
  }
  return out;
}

/**
 * Returns true iff at least one entry in `servers` has a `turn:` or `turns:` URL scheme.
 *
 * @param {Array<{ urls: string | string[] }>} servers
 * @returns {boolean}
 */
function hasTurnServerScheme(servers) {
  if (!Array.isArray(servers) || servers.length === 0) return false;
  return servers.some((entry) => {
    if (!entry || !entry.urls) return false;
    const urlList = Array.isArray(entry.urls) ? entry.urls : [entry.urls];
    return urlList.some((u) => typeof u === 'string' && TURN_URL_SCHEME_RX.test(u.trim()));
  });
}

/**
 * Resolve boot configuration from DEFAULT_SITE_CONFIG, site.config.js, and environment bindings.
 * Performs zero D1 reads.
 *
 * @param {Record<string, any> | null | undefined} [env]
 * @param {Record<string, any> | null | undefined} [siteOverride]
 * @returns {ResolvedBootConfig}
 */
const PICKUP_BASEBALL_DEFAULTS = {
  COMMUNITY_PRESET: PRESET_PICKUP_BASEBALL,
  COMMUNITY_NAME: 'Sunday Pickup Baseball',
  APP_NAME: 'Sunday Pickup Baseball',
  SITE_TITLE: 'Pickup Baseball Foundation',
  DEFAULT_LOCATION: 'Bushrod Park, Oakland, CA',
  HANDBOOK_URL: 'https://github.com/djrow/pickup-baseball/blob/trunk/HANDBOOK.md',
  DONATE_URL: '/donate.html',
  MAILING_LIST_SHEET_ID: '1luZsEVs65bOjMt9RbUWnKHGsNAIbFzAXjVyG04oRZd4',
  FEATURE_WAIVER: true,
  FEATURE_BATTING_PRACTICE: true,
  FEATURE_CERTIFIED_SHIFTS: true,
  FEATURE_SUNDAY_PRIORITY: true,
  FEATURE_WALKUP_SONGS: true,
  FEATURE_FIELD_DRAINAGE: true,
  FEATURE_ART_STUDIO: true,
  FEATURE_DONATE_PAGE: true
};

export function resolveConfig(env, siteOverride = SITE_CONFIG) {
  const rawEnv = env !== undefined && env !== null
    ? env
    : (typeof process !== 'undefined' && process.env ? process.env : {});

  const envPreset = cleanString(rawEnv.COMMUNITY_PRESET).toLowerCase();
  const sitePreset = siteOverride && typeof siteOverride === 'object'
    ? cleanString(/** @type {Record<string, any>} */ (siteOverride).COMMUNITY_PRESET).toLowerCase()
    : '';
  const useSiteOverride = Boolean(siteOverride && typeof siteOverride === 'object') && (!envPreset || !sitePreset || envPreset === sitePreset);
  const effectivePreset = envPreset || sitePreset || PRESET_GENERIC_COMMUNITY;

  /** @type {Record<string, any>} */
  const merged = {
    ...DEFAULT_SITE_CONFIG,
    ...(effectivePreset === PRESET_PICKUP_BASEBALL ? PICKUP_BASEBALL_DEFAULTS : {}),
    ...(useSiteOverride ? siteOverride : {})
  };
  for (const [key, val] of Object.entries(rawEnv)) {
    if (val !== undefined && val !== null && val !== '') {
      merged[key] = val;
    }
  }
  const source = merged;

  const rawPreset = cleanString(source.COMMUNITY_PRESET).toLowerCase();
  const COMMUNITY_PRESET = rawPreset === PRESET_PICKUP_BASEBALL
    ? PRESET_PICKUP_BASEBALL
    : PRESET_GENERIC_COMMUNITY;

  const COMMUNITY_NAME = cleanString(source.COMMUNITY_NAME) || cleanString(source.APP_NAME) || DEFAULT_SITE_CONFIG.COMMUNITY_NAME;
  const PUBLIC_ORIGIN = normalizePublicOrigin(source.PUBLIC_ORIGIN);
  const LOCK_PREVIEW_ORIGIN = source.LOCK_PREVIEW_ORIGIN === 1 || cleanString(source.LOCK_PREVIEW_ORIGIN) === '1';
  const TURN_ICE_SERVERS = parseTurnIceServers(source.TURN_ICE_SERVERS_JSON);
  const TURN_CONFIGURED = hasTurnServerScheme(TURN_ICE_SERVERS);

  const config = {
    COMMUNITY_PRESET,
    COMMUNITY_NAME,
    SITE_TITLE: cleanString(source.SITE_TITLE) || COMMUNITY_NAME,
    SITE_DESCRIPTION: cleanString(source.SITE_DESCRIPTION),
    PUBLIC_ORIGIN,
    LOCK_PREVIEW_ORIGIN,
    ADMIN_EMAIL: cleanString(source.ADMIN_EMAIL),
    FROM_EMAIL: cleanString(source.FROM_EMAIL),
    REPLY_TO_EMAIL: cleanString(source.REPLY_TO_EMAIL),
    CONTACT_EMAIL: cleanString(source.CONTACT_EMAIL),
    DEFAULT_LOCATION: cleanString(source.DEFAULT_LOCATION),
    HANDBOOK_URL: sanitizeHandbookUrl(source.HANDBOOK_URL, ''),
    DONATE_URL: sanitizeHandbookUrl(source.DONATE_URL, ''),
    MAILING_LIST_SHEET_ID: cleanString(source.MAILING_LIST_SHEET_ID),
    MAIL_PROVIDER: resolveMailProvider(source),
    STORAGE_PROVIDER: resolveStorageProvider(source),
    TURN_ICE_SERVERS,
    TURN_CONFIGURED,
    WAIVER_SIGNING_SECRET: cleanString(source.WAIVER_SIGNING_SECRET),
    WAIVER_RETENTION_YEARS: parsePositiveInt(source.WAIVER_RETENTION_YEARS, 3),
    WAIVER_TEXT: cleanString(source.WAIVER_TEXT),
    WAIVER_FORM_VERSION: cleanString(source.WAIVER_FORM_VERSION),
    FEATURE_WAIVER: parseBooleanFlag(source.FEATURE_WAIVER, false),
    FEATURE_BATTING_PRACTICE: parseBooleanFlag(source.FEATURE_BATTING_PRACTICE, false),
    FEATURE_CERTIFIED_SHIFTS: parseBooleanFlag(source.FEATURE_CERTIFIED_SHIFTS, false),
    FEATURE_SUNDAY_PRIORITY: parseBooleanFlag(source.FEATURE_SUNDAY_PRIORITY, false),
    FEATURE_WALKUP_SONGS: parseBooleanFlag(source.FEATURE_WALKUP_SONGS, false),
    FEATURE_FIELD_DRAINAGE: parseBooleanFlag(source.FEATURE_FIELD_DRAINAGE, false),
    FEATURE_ART_STUDIO: parseBooleanFlag(source.FEATURE_ART_STUDIO, false),
    FEATURE_DONATE_PAGE: parseBooleanFlag(source.FEATURE_DONATE_PAGE, false)
  };

  Object.defineProperty(config, RESOLVED_CONFIG_MARKER, {
    value: true,
    enumerable: false
  });

  return config;
}

/**
 * @param {any} candidate
 * @returns {ResolvedBootConfig}
 */
function ensureResolvedConfig(candidate) {
  if (candidate && candidate[RESOLVED_CONFIG_MARKER]) {
    return candidate;
  }
  return resolveConfig(candidate);
}

/**
 * Preview origin lockout is active only when PUBLIC_ORIGIN is set AND LOCK_PREVIEW_ORIGIN=1.
 *
 * @param {Record<string, any> | ResolvedBootConfig | null | undefined} envOrConfig
 * @returns {boolean}
 */
export function isPreviewOriginLocked(envOrConfig) {
  const cfg = ensureResolvedConfig(envOrConfig);
  return Boolean(cfg.PUBLIC_ORIGIN && cfg.LOCK_PREVIEW_ORIGIN);
}

/**
 * Evaluate whether a request to a *.pages.dev preview origin should be redirected/blocked.
 * Returns null when preview access is allowed.
 *
 * @param {URL} reqUrl
 * @param {Record<string, any> | ResolvedBootConfig | null | undefined} envOrConfig
 * @returns {{ publicOrigin: string, publicHost: string, redirectResponse: () => Response } | null}
 */
export function getPreviewOriginLockout(reqUrl, envOrConfig) {
  const cfg = ensureResolvedConfig(envOrConfig);
  if (!isPreviewOriginLocked(cfg)) return null;
  if (!reqUrl || !reqUrl.hostname.toLowerCase().endsWith('.pages.dev')) return null;
  if (reqUrl.origin === cfg.PUBLIC_ORIGIN) return null;

  const publicOrigin = cfg.PUBLIC_ORIGIN;
  const publicHost = new URL(publicOrigin).host;
  return {
    publicOrigin,
    publicHost,
    redirectResponse: () => new Response(null, {
      status: 301,
      headers: {
        'Location': `${publicOrigin}${reqUrl.pathname}${reqUrl.search}`,
        'Strict-Transport-Security': 'max-age=31536000; includeSubDomains; preload',
        'X-Content-Type-Options': 'nosniff',
        'X-Frame-Options': 'DENY',
        'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'"
      }
    })
  };
}

/**
 * Project resolved boot config to non-secret public branding & active feature flags.
 * Never includes emails, secrets, or internal provider credentials.
 *
 * @param {Record<string, any> | ResolvedBootConfig | null | undefined} envOrConfig
 * @returns {{ preset: string, communityName: string, publicOrigin: string | null, handbookUrl: string | null, contactEmail: string | null, defaultLocation: string | null, donateUrl: string | null, turnConfigured: boolean, features: { waiver: boolean, battingPractice: boolean, certifiedShifts: boolean, sundayPriority: boolean, walkupSongs: boolean, fieldDrainage: boolean, artStudio: boolean, donatePage: boolean } }}
 */
export function getPublicConfig(envOrConfig) {
  const cfg = ensureResolvedConfig(envOrConfig);
  return {
    preset: cfg.COMMUNITY_PRESET,
    communityName: cfg.COMMUNITY_NAME,
    publicOrigin: cfg.PUBLIC_ORIGIN || null,
    handbookUrl: cfg.HANDBOOK_URL || null,
    contactEmail: cfg.CONTACT_EMAIL || null,
    defaultLocation: cfg.DEFAULT_LOCATION || null,
    donateUrl: cfg.DONATE_URL || null,
    turnConfigured: Boolean(cfg.TURN_CONFIGURED),
    features: {
      waiver: cfg.FEATURE_WAIVER,
      battingPractice: cfg.FEATURE_BATTING_PRACTICE,
      certifiedShifts: cfg.FEATURE_CERTIFIED_SHIFTS,
      sundayPriority: cfg.FEATURE_SUNDAY_PRIORITY,
      walkupSongs: cfg.FEATURE_WALKUP_SONGS,
      fieldDrainage: cfg.FEATURE_FIELD_DRAINAGE,
      artStudio: cfg.FEATURE_ART_STUDIO,
      donatePage: cfg.FEATURE_DONATE_PAGE
    }
  };
}
