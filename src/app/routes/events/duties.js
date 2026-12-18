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
 * @fileoverview Default and event volunteer task (duties) routes.
 * @module routes/events/duties
 */

import { Hono } from 'hono';
import { requireOrganizer, requireAdmin } from '../../security.js';
import { purgePublicEdgeCache } from '../../edge-cache.js';
import { getDefaultDuties } from '../../schema.js';
import { normalizeDutyFlags } from '../../policy.js';

export const eventsDutiesRouter = /** @type {AppHono} */ (new Hono());

eventsDutiesRouter.get('/default-duties', async (c) => {
  const duties = await getDefaultDuties(c.env.DB, c.env);
  return c.json({ duties });
});

eventsDutiesRouter.put('/default-duties', requireAdmin, async (c) => {
  try {
    const { duties } = await /** @type {any} */ (c.req).json();
    if (!Array.isArray(duties)) {
      return c.json({ error: 'duties array is required.' }, 400);
    }
    if (duties.length > 25) {
      return c.json({ error: 'Default duties template cannot exceed 25 tasks.' }, 400);
    }

    const validDuties = duties.filter(d => d && d.title && String(d.title).trim());
    const batch = [c.env.DB.prepare('DELETE FROM default_duties')];
    for (let idx = 0; idx < validDuties.length; idx++) {
      const d = validDuties[idx];
      const flags = normalizeDutyFlags(d);
      if (flags.invalidBadge) {
        return c.json({ error: `Invalid required_badge on duty '${String(d.title).trim()}'. Must be 'machine', 'field', or null.` }, 400);
      }
      batch.push(
        c.env.DB.prepare(
          'INSERT INTO default_duties (title, description, slots_needed, sort_order, grants_coordinator, required_badge) VALUES (?, ?, ?, ?, ?, ?)'
        ).bind(
          String(d.title).trim().slice(0, 120),
          String(d.description || '').trim().slice(0, 300),
          Math.min(50, Math.max(1, parseInt(d.slots_needed || 1, 10) || 1)),
          idx,
          flags.grantsCoordinator,
          flags.requiredBadge
        )
      );
    }

    await c.env.DB.batch(batch);
    const updated = await getDefaultDuties(c.env.DB, c.env);
    return c.json({ success: true, duties: updated, message: 'Default task template updated successfully!' });
  } catch (err) {
    console.error('[Events] Error saving default duties:', err);
    return c.json({ error: 'Failed to update default tasks template.' }, 500);
  }
});

eventsDutiesRouter.post('/:id/duties', requireOrganizer, async (c) => {
  try {
    const eventId = parseInt(c.req.param('id'), 10);
    if (!eventId || isNaN(eventId) || eventId <= 0) {
      return c.json({ error: 'Invalid event ID.' }, 400);
    }
    const event = await c.env.DB.prepare('SELECT id FROM events WHERE id = ?').bind(eventId).first();
    if (!event) return c.json({ error: 'Event not found.' }, 404);

    const body = await /** @type {any} */ (c.req).json();
    const { title, description, slots_needed } = body;
    if (!title || !String(title).trim()) {
      return c.json({ error: 'Task title is required.' }, 400);
    }

    const flags = normalizeDutyFlags(body);
    if (flags.invalidBadge) {
      return c.json({ error: "Invalid required_badge. Must be 'machine', 'field', or null." }, 400);
    }

    const maxSortRow = await c.env.DB.prepare('SELECT MAX(sort_order) as max_sort FROM event_duties WHERE event_id = ?').bind(eventId).first();
    const nextSort = (maxSortRow && maxSortRow.max_sort !== null) ? Number(maxSortRow.max_sort) + 1 : 0;

    const res = await c.env.DB.prepare(
      'INSERT INTO event_duties (event_id, title, description, slots_needed, sort_order, grants_coordinator, required_badge) VALUES (?, ?, ?, ?, ?, ?, ?)'
    ).bind(
      eventId,
      String(title).trim().slice(0, 120),
      String(description || '').trim().slice(0, 300),
      Math.min(50, Math.max(1, parseInt(slots_needed || 1, 10) || 1)),
      nextSort,
      flags.grantsCoordinator,
      flags.requiredBadge
    ).run();

    const duty = await c.env.DB.prepare('SELECT * FROM event_duties WHERE id = ?').bind(res.meta.last_row_id).first();
    await purgePublicEdgeCache(c, { events: true, eventId });
    return c.json({ success: true, duty });
  } catch (err) {
    console.error('[Events] Error adding task:', err);
    return c.json({ error: 'Failed to add task.' }, 500);
  }
});

eventsDutiesRouter.put('/:id/duties/:dutyId', requireOrganizer, async (c) => {
  try {
    const eventId = parseInt(c.req.param('id'), 10);
    const dutyId = parseInt(c.req.param('dutyId'), 10);
    if (!eventId || isNaN(eventId) || eventId <= 0 || !dutyId || isNaN(dutyId) || dutyId <= 0) {
      return c.json({ error: 'Invalid event or task ID.' }, 400);
    }
    const existing = await c.env.DB.prepare('SELECT * FROM event_duties WHERE id = ? AND event_id = ?').bind(dutyId, eventId).first();
    if (!existing) return c.json({ error: 'Task not found.' }, 404);

    const body = await /** @type {any} */ (c.req).json();
    const { title, description, slots_needed } = body;

    if (title !== undefined && (!title || !String(title).trim())) {
      return c.json({ error: 'Task title cannot be empty.' }, 400);
    }

    const flags = normalizeDutyFlags(body);
    if (body.required_badge !== undefined && flags.invalidBadge) {
      return c.json({ error: "Invalid required_badge. Must be 'machine', 'field', or null." }, 400);
    }

    const nextGrantsCoordinator = body.grants_coordinator !== undefined
      ? flags.grantsCoordinator
      : (existing.grants_coordinator ? 1 : 0);
    const nextRequiredBadge = body.required_badge !== undefined
      ? flags.requiredBadge
      : (existing.required_badge || null);

    await c.env.DB.prepare(`
      UPDATE event_duties
      SET title = COALESCE(?, title),
          description = COALESCE(?, description),
          slots_needed = COALESCE(?, slots_needed),
          grants_coordinator = ?,
          required_badge = ?
      WHERE id = ? AND event_id = ?
    `).bind(
      title ? String(title).trim().slice(0, 120) : null,
      description !== undefined ? String(description).trim().slice(0, 300) : null,
      slots_needed ? Math.min(50, Math.max(1, parseInt(slots_needed, 10) || 1)) : null,
      nextGrantsCoordinator,
      nextRequiredBadge,
      dutyId,
      eventId
    ).run();

    const updated = await c.env.DB.prepare('SELECT * FROM event_duties WHERE id = ?').bind(dutyId).first();
    await purgePublicEdgeCache(c, { events: true, eventId });
    return c.json({ success: true, duty: updated });
  } catch (err) {
    console.error('[Events] Error updating task:', err);
    return c.json({ error: 'Failed to update task.' }, 500);
  }
});

eventsDutiesRouter.delete('/:id/duties/:dutyId', requireOrganizer, async (c) => {
  try {
    const eventId = parseInt(c.req.param('id'), 10);
    const dutyId = parseInt(c.req.param('dutyId'), 10);
    if (!eventId || isNaN(eventId) || eventId <= 0 || !dutyId || isNaN(dutyId) || dutyId <= 0) {
      return c.json({ error: 'Invalid event or task ID.' }, 400);
    }
    const res = await c.env.DB.prepare('DELETE FROM event_duties WHERE id = ? AND event_id = ?').bind(dutyId, eventId).run();
    if (res.meta.changes === 0) return c.json({ error: 'Task not found.' }, 404);
    await purgePublicEdgeCache(c, { events: true, eventId });
    return c.json({ success: true, message: 'Task removed.' });
  } catch (err) {
    console.error('[Events] Error deleting task:', err);
    return c.json({ error: 'Failed to delete task.' }, 500);
  }
});
