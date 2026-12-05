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
