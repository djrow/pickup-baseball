/**
 * @fileoverview Aggregator router and re-exports for `/api/auth`.
 * @module routes/auth
 *
 * Submodules:
 * - `auth/login-sessions.js`: OTP/magic-link login, session lifecycle, history, calendar token
 * - `auth/export-erasure.js`: scoped data export, member self-delete, visitor erasure
 * - `auth/profile-media.js`: profile, consents, Clubhouse opt-in, walk-up audio/clips, avatars
 * - `auth/admin.js`: user/role/badge/ban management, setup-health, global app settings
 * - `auth/helpers.js`: shared OTP, session, erasure, and walk-up song helpers
 */

import { Hono } from 'hono';
import { authLoginSessionsRouter } from './auth/login-sessions.js';
import { authExportErasureRouter } from './auth/export-erasure.js';
import { authProfileMediaRouter } from './auth/profile-media.js';
import { authAdminRouter } from './auth/admin.js';

export { sanitizeWalkupSongPayload } from './auth/helpers.js';
export { serveUserAvatar } from './auth/profile-media.js';
export { getSettingsHandler, putSettingsHandler, testAppscriptHandler } from './auth/admin.js';

export const authRouter = /** @type {AppHono} */ (new Hono());

authRouter.route('/', authLoginSessionsRouter);
authRouter.route('/', authExportErasureRouter);
authRouter.route('/', authProfileMediaRouter);
authRouter.route('/', authAdminRouter);
