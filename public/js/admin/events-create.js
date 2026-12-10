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
 * @fileoverview Admin Dashboard — Event Scheduling, 1-Click Next Sunday Helper, Restricted Event Candidate Picker,
 * Default Volunteer Task & Certified Shift Template Editor, and Scheduled Event Management Cards (`admin/events-tasks.js`).
 * Vanilla ES6 (no bundler, no optional chaining/nullish coalescing).
 *
 * TABLE OF CONTENTS:
 * 1. Default Volunteer Tasks & Certified Shift Template Loader (`loadDefaultDuties`, `setDefaultDateTime`)
 * 2. Editable Volunteer Task Rows & Default Template Editor (`setupTaskBuilder`, `setupDefaultTemplateEditor`)
 * 3. Event Creation Form, 1-Click Next Sunday Helper & Restricted Candidate Picker (`setupQuickSundayButton`, `setupCreateForm`)
 * 4. Scheduled Event Management Cards, Inline Turnout, Field Drainage & Task Manager (`loadAdminEvents`, `renderTaskManagerContent`)
 */
(function () {
  'use strict';

  var root = typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this);
  if (!root) return;

  var API = root.API = root.API || /** @type {any} */ ({});
  /** @type {any} */
  var AdminUI = API._adminUi = API._adminUi || {};
  var state = AdminUI.state = AdminUI.state || /** @type {any} */ ({});

  function el(id) {
    return typeof document !== 'undefined' ? /** @type {any} */ (document.getElementById(id)) : null;
  }

  function cloneList(arr) {
    if (typeof AdminUI.cloneList === 'function') {
      return AdminUI.cloneList(arr);
    }
    return JSON.parse(JSON.stringify(arr || []));
  }

  function loadAdminEvents() { return AdminUI.loadAdminEvents(); }
  function showAlert(msg, isError) {
    if (typeof AdminUI.showAlert === 'function') {
      AdminUI.showAlert(msg, isError);
    }
  }

  function isAdminCertifiedShiftsEnabled() {
    if (typeof AdminUI.isAdminCertifiedShiftsEnabled === 'function') {
      return AdminUI.isAdminCertifiedShiftsEnabled();
    }
    return API.isFeatureEnabled('certifiedShifts', state.adminPublicConfig);
  }

  async function loadDefaultDuties() {
    try {
      var data = await API.getDefaultDuties();
      state.orgDefaultDuties = data.duties || [];
    } catch (err) {
      if (state.adminPublicConfig && state.adminPublicConfig.preset === 'generic-community') {
        state.orgDefaultDuties = [
          { title: 'Event Coordinator', description: 'Help welcome attendees, coordinate the schedule, and keep things running smoothly.', slots_needed: 1, grants_coordinator: 1, required_badge: null },
          { title: 'Setup / Check-In', description: 'Arrive early to help set up the space and greet arriving attendees.', slots_needed: 2, grants_coordinator: 0, required_badge: null },
          { title: 'Cleanup', description: 'Stay a few minutes after to help pack up gear and leave the space tidy.', slots_needed: 2, grants_coordinator: 0, required_badge: null }
        ];
      } else {
        state.orgDefaultDuties = [
          { title: 'Bases', description: 'Bring 3 throw-down bases.', slots_needed: 1, grants_coordinator: 0, required_badge: null },
          { title: 'Pitching machine and power', description: 'Bring a pitching machine and a way to run it on the field.', slots_needed: 1, grants_coordinator: 0, required_badge: 'machine' },
          { title: 'Game Baseballs', description: 'Bring game balls bucket.', slots_needed: 1, grants_coordinator: 0, required_badge: null },
          { title: 'Field Dragging', description: 'Arrive 20 mins early to drag the infield with the pull rake.', slots_needed: 2, grants_coordinator: 0, required_badge: 'field' },
          { title: 'Game Facilitator', description: 'Help coordinate teams, batting order, and fair play throughout the game.', slots_needed: 1, grants_coordinator: 1, required_badge: null },
          { title: 'Water / Food', description: 'Bring drinking water, ice, and dugout snacks or fruit for players.', slots_needed: 1, grants_coordinator: 0, required_badge: null }
        ];
      }
    }
    state.builderDuties = cloneList(state.orgDefaultDuties);
    state.templateDuties = cloneList(state.orgDefaultDuties);
  }

  function setDefaultDateTime() {
    var dateInput = /** @type {HTMLInputElement|null} */ (el('event-date-input'));
    if (dateInput) {
      dateInput.value = String(API.isoToPacificLocalInput(API.getNextSundayNoonPacificIso()));
    }
  }

  // -------------------------------------------------------------
  // SHARED EDITABLE VOLUNTEER TASK ROWS (New Event Builder + Org Default Template)
  // -------------------------------------------------------------
  function readEditableTaskRows(containerId) {
    var container = el(containerId);
    if (!container) return [];
    var rows = container.querySelectorAll('.editable-task-row');
    /** @type {any[]} */
    var updated = [];
    rows.forEach(function (row) {
      var coordChk = /** @type {HTMLInputElement|null} */ (row.querySelector('.editable-task-coordinator'));
      var badgeSel = /** @type {HTMLSelectElement|null} */ (row.querySelector('.editable-task-badge'));
      var titleInput = /** @type {HTMLInputElement|null} */ (row.querySelector('.editable-task-title'));
      var descInput = /** @type {HTMLInputElement|null} */ (row.querySelector('.editable-task-desc'));
      var slotsInput = /** @type {HTMLInputElement|null} */ (row.querySelector('.editable-task-slots'));
      var preservedBadge = row.getAttribute('data-required-badge') || '';
      var rawBadge = badgeSel ? badgeSel.value : preservedBadge;
      updated.push({
        title: titleInput ? titleInput.value : '',
        description: descInput ? descInput.value : '',
        slots_needed: parseInt(slotsInput ? slotsInput.value : '1', 10) || 1,
        grants_coordinator: coordChk && coordChk.checked ? 1 : 0,
        required_badge: rawBadge ? rawBadge : null
      });
    });
    return updated;
  }

  function removeTaskBuilderRow(index) {
    state.builderDuties = readEditableTaskRows('task-builder-list');
    state.builderDuties.splice(index, 1);
    renderTaskBuilder();
  }

  function removeTemplateRow(index) {
    state.templateDuties = readEditableTaskRows('default-template-list');
    state.templateDuties.splice(index, 1);
    renderDefaultTemplateList();
  }

  function renderEditableTaskRows(containerId, list, removeKind, emptyHtml) {
    var container = el(containerId);
    if (!container) return;
    if (!list || list.length === 0) {
      container.innerHTML = '<div style="text-align: center; padding: 18px; background: var(--bg-card); border: 1px dashed var(--border); border-radius: var(--radius-sm); color: var(--text-muted); font-size: 0.9rem;">' + emptyHtml + '</div>';
      return;
    }

    var showCertified = isAdminCertifiedShiftsEnabled();
    container.innerHTML = list.map(function (duty, idx) {
      var isCoord = Boolean(duty.grants_coordinator);
      var reqBadge = duty.required_badge || '';
      var rowPrefix = API.escapeHtml(containerId + '-row-' + idx);
      var taskTitleLabel = API.escapeHtml(duty.title || ('#' + (idx + 1)));
      return (
        '<div class="editable-task-row" data-required-badge="' + API.escapeHtml(reqBadge) + '" style="display: grid; grid-template-columns: 2fr 3fr 100px 40px; gap: 10px; align-items: center; background: var(--bg-card); padding: 10px 12px; border: 1px solid var(--border); border-radius: var(--radius-sm);">' +
          '<div>' +
            '<label for="' + rowPrefix + '-title" style="font-size: 0.75rem; text-transform: uppercase; color: var(--text-muted); margin-bottom: 2px;">Task Name</label>' +
            '<input type="text" id="' + rowPrefix + '-title" name="' + rowPrefix + '-title" class="editable-task-title" value="' + API.escapeHtml(duty.title) + '" placeholder="e.g. Umpire, Baseballs..." required style="padding: 6px 10px; font-size: 0.9rem;">' +
          '</div>' +
          '<div>' +
            '<label for="' + rowPrefix + '-desc" style="font-size: 0.75rem; text-transform: uppercase; color: var(--text-muted); margin-bottom: 2px;">Description / Details</label>' +
            '<input type="text" id="' + rowPrefix + '-desc" name="' + rowPrefix + '-desc" class="editable-task-desc" value="' + API.escapeHtml(duty.description) + '" placeholder="e.g. Bring bucket of balls..." style="padding: 6px 10px; font-size: 0.9rem;">' +
          '</div>' +
          '<div>' +
            '<label for="' + rowPrefix + '-slots" style="font-size: 0.75rem; text-transform: uppercase; color: var(--text-muted); margin-bottom: 2px;">Volunteers</label>' +
            '<input type="number" id="' + rowPrefix + '-slots" name="' + rowPrefix + '-slots" class="editable-task-slots" min="1" max="15" value="' + (duty.slots_needed || 1) + '" required style="padding: 6px 8px; font-size: 0.9rem; text-align: center;">' +
          '</div>' +
          '<div style="text-align: right; padding-top: 18px;">' +
            '<button type="button" data-action="remove-task-row" data-row-idx="' + idx + '" data-remove-kind="' + removeKind + '" title="Remove task" aria-label="Remove task ' + taskTitleLabel + '" style="background: none; border: none; cursor: pointer; color: var(--danger); font-size: 1.15rem; line-height: 1; min-width: 28px; min-height: 28px; display: inline-flex; align-items: center; justify-content: center;">🗑️</button>' +
          '</div>' +
          '<div style="grid-column: 1 / -1; display: flex; align-items: center; gap: 16px; flex-wrap: wrap; padding-top: 4px; border-top: 1px dashed var(--border); font-size: 0.78rem; color: var(--text-muted);">' +
            '<label style="display: inline-flex; align-items: center; gap: 5px; cursor: pointer; font-weight: 600; margin: 0;">' +
              '<input type="checkbox" id="' + rowPrefix + '-coord" name="' + rowPrefix + '-coord" class="editable-task-coordinator" ' + (isCoord ? 'checked' : '') + ' style="width: 14px; height: 14px; accent-color: var(--primary);">' +
              '<span>📋 Coordinator Access</span>' +
            '</label>' +
            (showCertified ? (
              '<label style="display: inline-flex; align-items: center; gap: 6px; font-weight: 600; margin: 0;">' +
                '<span>Required Badge:</span>' +
                '<select id="' + rowPrefix + '-badge" name="' + rowPrefix + '-badge" class="editable-task-badge" style="padding: 2px 6px; font-size: 0.76rem; border: 1px solid var(--border); border-radius: 4px; background: var(--bg-input); color: var(--text-main);">' +
                  '<option value="" ' + (reqBadge === '' ? 'selected' : '') + '>None (Standard Task)</option>' +
                  '<option value="machine" ' + (reqBadge === 'machine' ? 'selected' : '') + '>⚡ Pitching Machine</option>' +
                  '<option value="field" ' + (reqBadge === 'field' ? 'selected' : '') + '>🚜 Field Dragging</option>' +
                '</select>' +
              '</label>'
            ) : '') +
          '</div>' +
        '</div>'
      );
    }).join('');

    if (!container.dataset.cspBound) {
      container.dataset.cspBound = '1';
      container.addEventListener('click', function (e) {
        var target = /** @type {HTMLElement|null} */ (e.target);
        if (!target || typeof target.closest !== 'function') return;
        var btn = /** @type {HTMLElement|null} */ (target.closest('[data-action="remove-task-row"]'));
        if (!btn || (container.contains && !container.contains(btn))) return;
        var kind = btn.dataset.removeKind;
        var rowIdx = parseInt(btn.dataset.rowIdx || '', 10);
        if (isNaN(rowIdx)) return;
        if (kind === 'builder') {
          removeTaskBuilderRow(rowIdx);
        } else if (kind === 'template') {
          removeTemplateRow(rowIdx);
        }
      });
    }
  }

  function renderTaskBuilder() {
    renderEditableTaskRows('task-builder-list', state.builderDuties, 'builder', 'No tasks added yet. Click <strong>"+ Add Task"</strong> or <strong>"↺ Reset"</strong> above.');
  }

  function renderDefaultTemplateList() {
    renderEditableTaskRows('default-template-list', state.templateDuties, 'template', 'No default tasks configured. Click "+ Add Task to Template" below.');
  }

  function setupTaskBuilder() {
    var addBtn = el('btn-add-task-row');
    var resetBtn = el('btn-reset-default-tasks');
    var clearBtn = el('btn-clear-tasks');
    var saveAsDefaultsBtn = el('btn-save-as-defaults');

    if (addBtn) {
      addBtn.addEventListener('click', function () {
        state.builderDuties = readEditableTaskRows('task-builder-list');
        state.builderDuties.push({ title: '', description: '', slots_needed: 1 });
        renderTaskBuilder();
        var inputs = document.querySelectorAll('#task-builder-list .editable-task-title');
        if (inputs.length > 0) {
          var lastInput = /** @type {HTMLElement} */ (inputs[inputs.length - 1]);
          lastInput.focus();
        }
      });
    }

    if (resetBtn) {
      resetBtn.addEventListener('click', async function () {
        var ok = root.PBFDialog
          ? await root.PBFDialog.confirm("Reset tasks to your organization's default tasks template?")
          : false;
        if (ok) {
          state.builderDuties = cloneList(state.orgDefaultDuties);
          renderTaskBuilder();
        }
      });
    }

    if (clearBtn) {
      clearBtn.addEventListener('click', async function () {
        var ok = root.PBFDialog
          ? await root.PBFDialog.confirm('Remove all tasks from this game? Players will only RSVP without volunteer task signups.', { danger: true })
          : false;
        if (ok) {
          state.builderDuties = [];
          renderTaskBuilder();
        }
      });
    }

    if (saveAsDefaultsBtn) {
      saveAsDefaultsBtn.addEventListener('click', async function () {
        state.builderDuties = readEditableTaskRows('task-builder-list');
        if (state.builderDuties.some(function (d) { return !d.title.trim(); })) {
          if (root.PBFDialog) root.PBFDialog.toast('Please give a title to all tasks before saving as defaults.', { type: 'error' });
          return;
        }
        var ok = root.PBFDialog
          ? await root.PBFDialog.confirm('Save these ' + state.builderDuties.length + " tasks as the organization's permanent default tasks template for all future games?")
          : false;
        if (ok) {
          await saveDefaultsToBackend(state.builderDuties);
        }
      });
    }

    renderTaskBuilder();
  }

  function setupDefaultTemplateEditor() {
    var toggleBtn = el('toggle-default-template-btn');
    var panel = el('default-template-panel');
    var addBtn = el('btn-add-default-template-row');
    var saveBtn = /** @type {HTMLButtonElement|null} */ (el('btn-save-default-template'));
    if (!toggleBtn || !panel) return;

    toggleBtn.addEventListener('click', function () {
      var isHidden = panel.style.display === 'none';
      panel.style.display = isHidden ? 'block' : 'none';
      toggleBtn.textContent = isHidden ? '✕ Close Template' : '✏️ Edit Default Template';
      if (isHidden) {
        state.templateDuties = cloneList(state.orgDefaultDuties);
        renderDefaultTemplateList();
      }
    });

    if (addBtn) {
      addBtn.addEventListener('click', function () {
        state.templateDuties = readEditableTaskRows('default-template-list');
        state.templateDuties.push({ title: '', description: '', slots_needed: 1 });
        renderDefaultTemplateList();
      });
    }

    if (saveBtn) {
      saveBtn.addEventListener('click', async function () {
        state.templateDuties = readEditableTaskRows('default-template-list');
        if (state.templateDuties.some(function (d) { return !d.title.trim(); })) {
          if (root.PBFDialog) root.PBFDialog.toast('Please enter a task name for all items, or click the trash icon to remove empty rows.', { type: 'error' });
          return;
        }
        saveBtn.disabled = true;
        saveBtn.textContent = 'Saving...';
        await saveDefaultsToBackend(state.templateDuties);
        saveBtn.disabled = false;
        saveBtn.textContent = '💾 Save New Default Template';
      });
    }
  }

  async function saveDefaultsToBackend(dutiesToSave) {
    try {
      var data = await API.saveDefaultDuties(dutiesToSave);
      if (data.error) {
        showAlert(data.error, true);
      } else {
        state.orgDefaultDuties = data.duties;
        state.templateDuties = cloneList(state.orgDefaultDuties);
        showAlert('Organization default tasks template saved (' + state.orgDefaultDuties.length + ' tasks)! All future games will use these defaults.', false);
        renderDefaultTemplateList();
      }
    } catch (err) {
      showAlert('Error saving default template.', true);
    }
  }

  // -------------------------------------------------------------
  // EVENT CREATION
  // -------------------------------------------------------------
  function setupQuickSundayButton() {
    var btn = /** @type {HTMLButtonElement|null} */ (el('quick-sunday-btn'));
    if (!btn) return;
    btn.addEventListener('click', async function () {
      var nextSundayIso = API.getNextSundayNoonPacificIso();
      var dateFormatted = API.formatDate(nextSundayIso);
      var location = root.PBFDialog
        ? await root.PBFDialog.prompt('Enter field location for this Sunday game:', 'Central Park - North Meadow Field #4', { title: '⚾ Quick Sunday Game' })
        : null;
      if (!location) return;

      btn.disabled = true;
      btn.textContent = 'Posting game...';

      try {
        var data = await API.createEvent({
          title: 'Sunday Pickup Baseball (' + dateFormatted + ')',
          event_date: nextSundayIso,
          location: location.trim(),
          description: 'Weekly community pickup baseball game. All skill levels welcome! Bring your glove and enthusiasm. Please check off any gear you can share or tasks you can take.',
          use_default_duties: true
        });
        if (data.error) {
          showAlert(data.error, true);
        } else {
          var newId = data.eventId || (data.event && data.event.id);
          showAlert('Successfully posted Sunday game for ' + dateFormatted + '! Redirecting...', false);
          if (newId) {
            setTimeout(function () { window.location.href = '/event.html?id=' + newId; }, 600);
          } else {
            await loadAdminEvents();
          }
        }
      } catch (err) {
        showAlert('Failed to post game.', true);
      } finally {
        btn.disabled = false;
        btn.textContent = '⚡ 1-Click: Post Next Sunday @ Noon';
      }
    });
  }

  async function loadCandidateMembers() {
    var container = el('allowed-players-list');
    if (!container) return;
    try {
      var res = await API.getAttendeeCandidates();
      state.candidateMembersCache = res.users || [];
      renderCandidateMembers(state.candidateMembersCache);
    } catch (err) {
      container.innerHTML = '<span style="color: var(--danger); font-size: 0.85rem;">Failed to load player accounts.</span>';
    }
  }

  function renderCandidateMembers(members) {
    var container = el('allowed-players-list');
    if (!container) return;
    if (!members || members.length === 0) {
      container.innerHTML = '<span style="color: var(--text-muted); font-size: 0.85rem;">No user accounts found.</span>';
      return;
    }
    container.innerHTML = members.map(function (m, idx) {
      var cbId = 'allowed-player-cb-' + (m.id != null ? String(m.id) : String(idx));
      return (
        '<label class="allowed-player-row" style="display: flex; align-items: center; gap: 8px; font-size: 0.85rem; cursor: pointer; margin: 0; padding: 2px 0;">' +
          '<input type="checkbox" id="' + API.escapeHtml(cbId) + '" name="allowed-player-cb" class="allowed-player-cb" value="' + API.escapeHtml(m.email) + '" style="accent-color: var(--primary);">' +
          '<span style="font-weight: 600; color: var(--secondary);">' + API.escapeHtml(m.name) + '</span>' +
          '<span style="color: var(--text-muted); font-size: 0.78rem;">(' + API.escapeHtml(m.email) + ')</span>' +
        '</label>'
      );
    }).join('');

    container.querySelectorAll('.allowed-player-cb').forEach(function (cb) {
      cb.addEventListener('change', updateSelectedMembersCount);
    });
    updateSelectedMembersCount();
  }

  function updateSelectedMembersCount() {
    var countEl = el('selected-players-count');
    var checked = document.querySelectorAll('.allowed-player-cb:checked');
    if (countEl) {
      countEl.textContent = checked.length + ' player' + (checked.length === 1 ? '' : 's') + ' selected';
    }
  }

  function setupCreateForm() {
    var form = /** @type {HTMLFormElement|null} */ (el('create-event-form'));
    var capToggle = /** @type {HTMLInputElement|null} */ (el('event-cap-toggle'));
    var capWrap = el('event-max-players-wrap');
    if (capToggle && capWrap) {
      capToggle.addEventListener('change', function () {
        capWrap.style.display = capToggle.checked ? 'block' : 'none';
      });
    }

    var restrictToggle = /** @type {HTMLInputElement|null} */ (el('event-restrict-toggle'));
    var restrictWrap = el('event-restrict-wrap');
    if (restrictToggle && restrictWrap) {
      restrictToggle.addEventListener('change', function () {
        restrictWrap.style.display = restrictToggle.checked ? 'block' : 'none';
        if (restrictToggle.checked && state.candidateMembersCache.length === 0) {
          loadCandidateMembers();
        }
      });
    }

    var searchInput = /** @type {HTMLInputElement|null} */ (el('allowed-player-search'));
    if (searchInput) {
      searchInput.addEventListener('input', function () {
        var q = searchInput.value.trim().toLowerCase();
        document.querySelectorAll('.allowed-player-row').forEach(function (r) {
          var rowEl = /** @type {HTMLElement} */ (r);
          rowEl.style.display = (rowEl.textContent || '').toLowerCase().indexOf(q) !== -1 ? 'flex' : 'none';
        });
      });
    }

    var selectAllBtn = el('btn-select-all-players');
    if (selectAllBtn) {
      selectAllBtn.addEventListener('click', function () {
        document.querySelectorAll('.allowed-player-row').forEach(function (r) {
          var rowEl = /** @type {HTMLElement} */ (r);
          if (rowEl.style.display !== 'none') {
            var cb = /** @type {HTMLInputElement|null} */ (rowEl.querySelector('.allowed-player-cb'));
            if (cb) cb.checked = true;
          }
        });
        updateSelectedMembersCount();
      });
    }

    var deselectAllBtn = el('btn-deselect-all-players');
    if (deselectAllBtn) {
      deselectAllBtn.addEventListener('click', function () {
        document.querySelectorAll('.allowed-player-cb').forEach(function (cb) {
          /** @type {HTMLInputElement} */ (cb).checked = false;
        });
        updateSelectedMembersCount();
      });
    }

    if (!form) return;

    form.addEventListener('submit', async function (e) {
      e.preventDefault();
      var submitBtn = /** @type {HTMLButtonElement|null} */ (el('create-event-btn'));
      if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.textContent = 'Publishing...';
      }

      try {
        state.builderDuties = readEditableTaskRows('task-builder-list');
        if (state.builderDuties.some(function (d) { return !d.title.trim(); })) {
          showAlert('Please enter a name for all tasks, or click the trash can to delete empty rows.', true);
          return;
        }

        var titleInput = /** @type {HTMLInputElement|null} */ (el('event-title-input'));
        var dateInput = /** @type {HTMLInputElement|null} */ (el('event-date-input'));
        var maxInput = /** @type {HTMLInputElement|null} */ (el('event-max-players-input'));
        var locInput = /** @type {HTMLInputElement|null} */ (el('event-location-input'));
        var mapInput = /** @type {HTMLInputElement|null} */ (el('event-map-input'));
        var descInput = /** @type {HTMLTextAreaElement|null} */ (el('event-desc-input'));

        var title = titleInput ? titleInput.value.trim() : '';
        var rawDate = dateInput ? dateInput.value : '';
        if (!rawDate) {
          showAlert('Please enter a valid date and time for the game.', true);
          return;
        }

        var maxPlayers = (capToggle && capToggle.checked)
          ? (parseInt(maxInput ? maxInput.value : '28', 10) || 28)
          : null;

        var allowedEmails = null;
        if (restrictToggle && restrictToggle.checked) {
          var checkedBoxes = Array.from(document.querySelectorAll('.allowed-player-cb:checked')).map(function (cb) {
            return /** @type {HTMLInputElement} */ (cb).value;
          });
          var extraEmailsEl = /** @type {HTMLTextAreaElement|null} */ (el('event-extra-allowed-emails'));
          var extraEmails = ((extraEmailsEl && extraEmailsEl.value) || '')
            .split(/[,\n;]/)
            .map(function (s) { return s.trim().toLowerCase(); })
            .filter(function (s) { return s.indexOf('@') !== -1; });
          var combined = Array.from(new Set(checkedBoxes.concat(extraEmails)));
          if (combined.length === 0) {
            showAlert('Please select or enter at least one allowed player email, or uncheck the restricted RSVP box.', true);
            return;
          }
          allowedEmails = combined;
        }

        var autoRemindersToggle = /** @type {HTMLInputElement|null} */ (el('event-auto-reminders-toggle'));
        var autoReminders = autoRemindersToggle ? (autoRemindersToggle.checked ? 1 : 0) : 1;

        var data = await API.createEvent({
          title: title,
          event_date: API.localToPacificIso(rawDate),
          location: locInput ? locInput.value.trim() : '',
          location_url: mapInput ? mapInput.value.trim() : '',
          description: descInput ? descInput.value.trim() : '',
          max_players: maxPlayers,
          allowed_emails: allowedEmails,
          auto_reminders: autoReminders,
          custom_duties: state.builderDuties
        });

        if (data.error) {
          showAlert(data.error, true);
        } else {
          var newId = data.eventId || (data.event && data.event.id);
          showAlert('Game "' + title + '" published with ' + state.builderDuties.length + ' volunteer tasks! Redirecting...', false);
          form.reset();
          if (capWrap) capWrap.style.display = 'none';
          if (titleInput) titleInput.value = 'Sunday Pickup Baseball';
          if (locInput) locInput.value = 'Bushrod Park Field 1';
          state.builderDuties = cloneList(state.orgDefaultDuties);
          renderTaskBuilder();
          setDefaultDateTime();
          if (newId) {
            setTimeout(function () { window.location.href = '/event.html?id=' + newId; }, 600);
          } else {
            await loadAdminEvents();
          }
        }
      } catch (err) {
        showAlert((err && err.message) || 'Error creating game.', true);
      } finally {
        if (submitBtn) {
          submitBtn.disabled = false;
          submitBtn.textContent = 'Publish Game';
        }
      }
    });
  }


  AdminUI.loadDefaultDuties = loadDefaultDuties;
  AdminUI.setDefaultDateTime = setDefaultDateTime;
  AdminUI.readEditableTaskRows = readEditableTaskRows;
  AdminUI.renderEditableTaskRows = renderEditableTaskRows;
  AdminUI.renderTaskBuilder = renderTaskBuilder;
  AdminUI.renderDefaultTemplateList = renderDefaultTemplateList;
  AdminUI.removeTaskBuilderRow = removeTaskBuilderRow;
  AdminUI.removeTemplateRow = removeTemplateRow;
  AdminUI.setupTaskBuilder = setupTaskBuilder;
  AdminUI.setupDefaultTemplateEditor = setupDefaultTemplateEditor;
  AdminUI.saveDefaultsToBackend = saveDefaultsToBackend;
  AdminUI.setupQuickSundayButton = setupQuickSundayButton;
  AdminUI.loadCandidateMembers = loadCandidateMembers;
  AdminUI.renderCandidateMembers = renderCandidateMembers;
  AdminUI.updateSelectedMembersCount = updateSelectedMembersCount;
  AdminUI.setupCreateForm = setupCreateForm;
})();
