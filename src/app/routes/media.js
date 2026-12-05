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
 * Media Router Aggregator (Ticket #68 / ADR-0008 / ADR-0010)
 * Mounts focused sub-routers for Gallery media items, Clubhouse attachments, and Admin storage status.
 */

import { Hono } from 'hono';
import { mediaGalleryRouter } from './media/gallery.js';
import { mediaAttachmentsRouter } from './media/attachments.js';
import { getAdminStorageStatusHandler } from './media/admin.js';

export { getAdminStorageStatusHandler };

export const mediaRouter = /** @type {AppHono} */ (new Hono());
export const attachmentsRouter = /** @type {AppHono} */ (new Hono());

mediaRouter.route('/', mediaGalleryRouter);
attachmentsRouter.route('/', mediaAttachmentsRouter);
