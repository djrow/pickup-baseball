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
 * Clubhouse Chat Router Aggregator
 * Mounts focused sub-routers for bootstrap/sync, channels, messages/reactions, and moderation/mutes.
 */

import { Hono } from 'hono';
import { chatSyncRouter } from './chat/sync.js';
import { chatChannelsRouter } from './chat/channels.js';
import { chatMessagesRouter } from './chat/messages.js';
import { chatModerationRouter } from './chat/moderation.js';
import { chatBlocksRouter } from './chat/blocks.js';

export {
  abbreviateMemberNames,
  resolveChannel,
  isPrivateEncryptedBoard,
  isPublicGuestChannel,
  canUserAccessChannel,
  getBlockedUserIds,
  isPeerBlocked,
  getDmPeerIds,
  isAnyPeerBlocked,
  rejectIfDmPeerBlocked
} from './chat/helpers.js';

export const chatRouter = /** @type {AppHono} */ (new Hono());

chatRouter.route('/', chatSyncRouter);
chatRouter.route('/', chatChannelsRouter);
chatRouter.route('/', chatMessagesRouter);
chatRouter.route('/', chatModerationRouter);
chatRouter.route('/', chatBlocksRouter);
