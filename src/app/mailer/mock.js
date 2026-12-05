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
 * Mock Email Adapter (`mock`)
 * Deterministic test/dev recorder with zero network calls.
 */

export const mockAdapter = {
  name: 'mock',

  async sendSingle(env, message, _options = {}) {
    if (env && env.NODE_ENV !== 'test') {
      console.log(`[Email Dispatch (Mock)] To: ${message.to} | Subject: ${message.subject}`);
    }
    return { messageId: 'mock-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8) };
  },

  async sendBatch(env, messages, _options = {}) {
    const sent = messages.map((m, idx) => ({
      index: m.originalIndex !== undefined ? m.originalIndex : idx,
      to: m.to,
      messageId: 'mock-batch-' + Date.now() + '-' + idx
    }));
    return { sent, failed: [] };
  }
};
