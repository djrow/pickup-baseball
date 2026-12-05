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
 * @fileoverview Unified Database Schema, Idempotent Migrations & Default Volunteer Tasks.
 * Stable re-export barrel over `src/app/schema/*.js`.
 * Compatible with Cloudflare D1 and local SQLite (via `src/d1-sqlite.js` adapter).
 *
 * @module app/schema
 */

export {
  DEFAULT_BASEBALL_DUTIES,
  CREATE_TABLES_SQL
} from './schema/baseball-ddl.js';

export {
  DEFAULT_CHAT_CHANNELS,
  CREATE_CHAT_TABLES_SQL
} from './schema/chat-ddl.js';

export {
  ALTER_STATEMENTS,
  CHAT_ALTER_STATEMENTS,
  ensureClubhouseOptInBackfill
} from './schema/migrations.js';

export {
  ensureD1Schema,
  ensureBaseballD1Schema,
  ensureChatD1Schema,
  ensureDualD1Schema,
  pruneEphemeralBaseballRows,
  pruneEphemeralChatRows,
  getDefaultDuties,
  getRequireLoginSetting,
  getDisallowZeroLoginMediaSetting
} from './schema/engine.js';
