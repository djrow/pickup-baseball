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
 * @fileoverview Aggregator router and re-exports for `/api/events`.
 * @module routes/events
 *
 * Submodules:
 * - `events/core.js`: listing, attendee candidates, detail view, CRUD
 * - `events/backup.js`: two-mode SQL database backup (scrubbed operational & encrypted DR)
 * - `events/calendar-notifications.js`: ICS feeds, reminders, rainout/reopen notifications, invite tokens
 * - `events/rsvps.js`: RSVP submission, waitlist promotion, attendee removal, comments
 * - `events/duties.js`: default/event volunteer tasks
 * - `events/bp.js`: Batting Practice slot order
 * - `events/helpers.js`: shared waitlist, email concurrency, and reminder helpers
 */

import { Hono } from 'hono';
import { eventsDutiesRouter } from './events/duties.js';
import { eventsBpRouter } from './events/bp.js';
import { eventsBackupRouter } from './events/backup.js';
import { eventsCalendarNotificationsRouter } from './events/calendar-notifications.js';
import { eventsRsvpsRouter } from './events/rsvps.js';
import { eventsCoreRouter } from './events/core.js';

export { sendRemindersForEventD1, processUpcomingEventRemindersD1 } from './events/helpers.js';

export const eventsRouter = /** @type {AppHono} */ (new Hono());

// Register static subroutes (/default-duties, /admin/backup-db, /calendar.ics, /reminders/check) and nested /:id/... routes before eventsCoreRouter's /:id handler.
eventsRouter.route('/', eventsDutiesRouter);
eventsRouter.route('/', eventsBpRouter);
eventsRouter.route('/', eventsBackupRouter);
eventsRouter.route('/', eventsCalendarNotificationsRouter);
eventsRouter.route('/', eventsRsvpsRouter);
eventsRouter.route('/', eventsCoreRouter);
