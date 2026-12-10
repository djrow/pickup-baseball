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
 * @fileoverview Event Page — Group RSVP Form, Participant/Spectator Steppers, Companion Inputs,
 * Post-RSVP Liability Waiver Prompt, Attendee & Waitlist Roster, Organizer Check-In Waiver Badges/Toggles,
 * Volunteer Task & Certified Shift Checklists, and Backup Hero Credit Redemption UI (`event/rsvp.js`).
 * Vanilla ES6 (no bundler, no optional chaining/nullish coalescing).
 *
 * TABLE OF CONTENTS:
 * 1. Attendee & Waitlist Roster Rendering & Organizer Check-In Actions (`renderAttendeesRoster`, `removeRosterAttendee`)
 * 2. Volunteer Task & Certified Shift Checklist & Backup Hero Credit UI (`renderTasksChecklist`)
 * 3. Group RSVP Form Steppers, Summary & State Machine (`getGroupFormCounts`, `updateGroupSummaryUi`, `setupRsvpState`)
 * 4. Group RSVP Submission, Visitor Privacy Consent & Edit Link Request (`setupRsvpForm`, `setupEditLinkForm`)
 */
(function () {
  'use strict';

  var root = typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this);
  if (!root) return;

  var API = root.API = root.API || /** @type {any} */ ({});
  /** @type {any} */
  var EventUI = API._eventUi = API._eventUi || {};
  function renderTasksChecklist(i) { return EventUI.renderTasksChecklist(i); }
  function isCertifiedShiftsEnabled() { return API.isFeatureEnabled('certifiedShifts', state.eventPublicConfig); }
  function isBattingPracticeEnabled() { return API.isFeatureEnabled('battingPractice', state.eventPublicConfig); }
  var state = EventUI.state = EventUI.state || {
    eventId: /** @type {string|null} */ (null),
    visitorToken: '',
    inviteToken: '',
    eventData: /** @type {any} */ (null),
    eventPublicConfig: /** @type {any} */ (null)
  };

  function el(id) {
    return typeof document !== 'undefined' ? /** @type {any} */ (document.getElementById(id)) : null;
  }

  function getGroupFormCounts() {
    var participantsInput = /** @type {HTMLInputElement|null} */ (el('rsvp-players-count'));
    var spectatorsInput = /** @type {HTMLInputElement|null} */ (el('rsvp-spectators-count'));
    var p = participantsInput ? parseInt(participantsInput.value, 10) : 1;
    var s = spectatorsInput ? parseInt(spectatorsInput.value, 10) : 0;
    if (isNaN(p) || p < 0) p = 0;
    if (p > 25) p = 25;
    if (isNaN(s) || s < 0) s = 0;
    if (s > 25) s = 25;
    if (participantsInput && String(p) !== participantsInput.value) participantsInput.value = String(p);
    if (spectatorsInput && String(s) !== spectatorsInput.value) spectatorsInput.value = String(s);
    var checkedTasks = typeof document !== 'undefined' && typeof document.querySelectorAll === 'function'
      ? document.querySelectorAll('input[name="duty_id"]:checked').length
      : 0;
    return { playersCount: p, spectatorsCount: s, checkedTasksCount: checkedTasks };
  }

  function updateGroupSummaryUi() {
    var counts = getGroupFormCounts();
    var p = counts.playersCount;
    var s = counts.spectatorsCount;
    var tCount = counts.checkedTasksCount;

    var participantsCard = el('players-counter-card');
    var spectatorsCard = el('spectators-counter-card');
    var pDecBtn = /** @type {HTMLButtonElement|null} */ (el('players-dec-btn'));
    var sDecBtn = /** @type {HTMLButtonElement|null} */ (el('spectators-dec-btn'));
    var summaryEl = el('rsvp-group-summary');
    var submitBtn = /** @type {HTMLButtonElement|null} */ (el('rsvp-submit-btn'));
    var eventData = state.eventData;

    if (participantsCard && participantsCard.classList) participantsCard.classList.toggle('is-active', p > 0);
    if (spectatorsCard && spectatorsCard.classList) spectatorsCard.classList.toggle('is-active', s > 0 || (p === 0 && tCount > 0));
    if (pDecBtn) pDecBtn.disabled = (p <= 0);
    if (sDecBtn) sDecBtn.disabled = (s <= 0);

    if (summaryEl) {
      if (p === 0 && s === 0 && tCount === 0) {
        summaryEl.className = 'rsvp-group-summary is-empty';
        summaryEl.textContent = 'Add at least 1 player, spectator, or volunteer task to RSVP.';
      } else {
        summaryEl.className = 'rsvp-group-summary';
        var parts = [];
        if (p > 0) {
          parts.push(p + ' ' + (p === 1 ? 'player' : 'players'));
        }
        if (s > 0) {
          if (p === 0 && tCount > 0) {
            parts.push(s + ' ' + (s === 1 ? 'volunteer' : 'volunteers/spectators'));
          } else {
            parts.push(s + ' ' + (s === 1 ? 'spectator' : 'spectators'));
          }
        } else if (p === 0 && tCount > 0) {
          parts.push('1 off-field volunteer');
        }
        var totalPeople = p + (s > 0 ? s : (p === 0 && tCount > 0 ? 1 : 0));
        var totalText = (p > 0 && s > 0) ? (' (' + totalPeople + ' people total)') : '';
        var taskText = tCount > 0 ? (' • Covering ' + tCount + ' group ' + (tCount === 1 ? 'task' : 'tasks')) : '';
        summaryEl.textContent = 'Your group: ' + parts.join(' + ') + totalText + taskText;
      }
    }

    if (submitBtn && eventData && eventData.event && !submitBtn.dataset.submitting) {
      var myRsvp = eventData.myRsvp;
      var maxParticipants = eventData.event.max_players;
      var myCurrentParticipants = (myRsvp && myRsvp.status === 'attending')
        ? (myRsvp.players_count != null ? myRsvp.players_count : (1 + (myRsvp.additional_guests || 0)))
        : 0;
      var otherConfirmedParticipants = Math.max(0, (eventData.totalAttendees || 0) - myCurrentParticipants);
      var wouldWaitlist = Boolean(maxParticipants && maxParticipants > 0 && p > 0 && (otherConfirmedParticipants + p > maxParticipants));

      submitBtn.removeAttribute('data-i18n');
      if (wouldWaitlist) {
        submitBtn.textContent = (myRsvp && myRsvp.status === 'waitlist')
          ? API.t('event.update_waitlist_btn', 'Update Waitlist RSVP')
          : API.t('event.join_waitlist_btn', 'Join Player Waitlist');
      } else if (myRsvp && myRsvp.status === 'attending') {
        submitBtn.textContent = API.t('event.update_rsvp_btn', 'Update RSVP');
      } else {
        submitBtn.textContent = API.t('event.submit_rsvp_btn', 'Confirm RSVP');
      }
      if (typeof API.updateOfflineUi === 'function') {
        API.updateOfflineUi();
      }
    }
  }

  async function setupRsvpState(preserveAlertHtml) {
    var eventData = state.eventData;
    if (!eventData || !eventData.event) return;
    var member = API.currentUser;
    var myRsvp = eventData.myRsvp;
    var visitorFields = el('guest-fields');
    var rsvpBadge = el('rsvp-badge-container');
    var rsvpForm = el('rsvp-form');
    var interactiveTop = el('rsvp-interactive-top');
    var interactiveBottom = el('rsvp-interactive-bottom');
    var loginPrompt = el('rsvp-login-prompt');
    var commentVisitorFields = el('comment-guest-fields');
    var commentForm = el('comment-form');
    var rainoutNotice = el('rsvp-rainout-notice');
    var editLinkBox = el('rsvp-edit-link-box');
    var alertDiv = el('rsvp-alert');
    var cancelBtn = el('rsvp-cancel-btn');

    if (!preserveAlertHtml && alertDiv) {
      alertDiv.innerHTML = '';
    }

    var requireLogin = true;
    if (eventData && eventData.require_login_to_rsvp !== undefined) {
      requireLogin = Boolean(eventData.require_login_to_rsvp);
    } else {
      try {
        var s = await API.getSettings();
        if (s && s.require_login_to_rsvp !== undefined) {
          requireLogin = Boolean(s.require_login_to_rsvp);
        }
      } catch (e) {
        console.warn('Could not load RSVP settings:', e);
        if (typeof API !== 'undefined' && API.recordDiagnostic) {
          API.recordDiagnostic({ route: '/api/auth/settings', method: 'GET', status: 0, code: 'EVENT_SETTINGS_FAILED' });
        }
      }
    }

    var isRainout = Boolean(eventData && eventData.event && eventData.event.status === 'rainout');
    var isRestricted = Boolean(eventData && eventData.event && eventData.event.is_restricted);
    var isAllowed = Boolean(eventData && eventData.event && eventData.event.is_allowed_to_rsvp);

    // Comment form auth state (signing in is always required to view or post comments)
    if (member) {
      if (commentForm && commentForm.dataset.lockedRendered === 'true' && commentForm.dataset.originalHtml) {
        commentForm.innerHTML = commentForm.dataset.originalHtml;
        delete commentForm.dataset.lockedRendered;
      }
      var activeVisitorFields = el('comment-guest-fields') || commentVisitorFields;
      if (activeVisitorFields) activeVisitorFields.style.display = 'none';
      var cName = el('comment-author-name');
      if (cName) cName.required = false;
    } else if (commentForm && !commentForm.dataset.lockedRendered) {
      if (!commentForm.dataset.originalHtml) {
        commentForm.dataset.originalHtml = commentForm.innerHTML;
      }
      commentForm.dataset.lockedRendered = 'true';
      commentForm.innerHTML =
        '<div style="background: var(--bg-subtle); border: 1.5px dashed var(--border); border-radius: var(--radius-sm); padding: 18px; text-align: center;">' +
          '<p style="margin: 0 0 10px 0; color: var(--text-muted); font-size: 0.9rem;">' +
            API.escapeHtml(API.t('event.signin_to_comment')) +
          '</p>' +
          '<a href="/login.html?redirect=' + encodeURIComponent(window.location.href) + '" class="btn btn-outline btn-sm" style="font-weight: 700;">' +
            API.escapeHtml(API.t('event.signin_email_btn')) +
          '</a>' +
        '</div>';
    }

    // 1. Rainout state: close RSVP inputs, keep tasks visible in read-only mode
    if (isRainout) {
      if (loginPrompt) loginPrompt.style.display = 'none';
      if (editLinkBox) editLinkBox.style.display = 'none';
      if (interactiveTop) interactiveTop.style.display = 'none';
      if (interactiveBottom) interactiveBottom.style.display = 'none';
      if (rsvpForm) rsvpForm.style.display = 'block';
      if (rainoutNotice) {
        rainoutNotice.style.display = 'block';
        rainoutNotice.className = 'alert alert-rainout';
        if (myRsvp && myRsvp.status === 'attending') {
          rainoutNotice.innerHTML =
            '<strong>🌧️ Game Called for Rain</strong>' +
            '<p style="margin: 6px 0 0 0;">Your group was confirmed for this game. Volunteer task and gear commitments are excused for today. Stay tuned to the discussion board below for updates!</p>';
        } else {
          rainoutNotice.innerHTML =
            '<strong>🌧️ RSVPs Closed</strong>' +
            '<p style="margin: 6px 0 0 0;">RSVPs and task signups are closed because this game has been called for rain.</p>';
        }
      }
      renderTasksChecklist(false);
      return;
    }

    if (rainoutNotice) {
      rainoutNotice.style.display = 'none';
      rainoutNotice.innerHTML = '';
    }

    // 2. Restricted whitelist locked state
    if (isRestricted && !isAllowed) {
      if (editLinkBox) editLinkBox.style.display = 'none';
      if (interactiveTop) interactiveTop.style.display = 'none';
      if (interactiveBottom) interactiveBottom.style.display = 'none';
      if (rsvpForm) rsvpForm.style.display = 'block';
      if (loginPrompt) {
        loginPrompt.className = 'alert alert-warning';
        loginPrompt.style.display = 'block';
        loginPrompt.style.textAlign = 'center';
        if (!member) {
          loginPrompt.innerHTML =
            '<h4 style="margin: 0 0 6px 0; color: var(--secondary); font-size: 1.05rem;">🔒 Private / Invited Roster Only</h4>' +
            '<p style="margin: 0 0 12px 0; font-size: 0.88rem; color: var(--text-muted);">' +
              'RSVP for this pickup game is restricted to an invited roster. Please sign in with your invited email address to RSVP.' +
            '</p>' +
            '<a href="/login.html?redirect=' + encodeURIComponent(window.location.href) + '" class="btn btn-primary" style="font-weight: 700;">' +
              'Sign In with Invited Email' +
            '</a>';
        } else {
          loginPrompt.innerHTML =
            '<h4 style="margin: 0 0 6px 0; color: var(--secondary); font-size: 1.05rem;">🔒 Restricted Roster</h4>' +
            '<p style="margin: 0; font-size: 0.88rem; color: var(--text-muted);">' +
              'RSVP for this game is restricted to an invited list. Your account (<strong dir="ltr" class="tech-token">' + API.escapeHtml(member.email) + '</strong>) is not on the roster for this event. Please contact the organizer if you should be included.' +
            '</p>';
        }
      }
      renderTasksChecklist(false);
      return;
    }

    // 3. Sign-in required and visitor is logged out: show clean sign-in CTA + read-only tasks list
    if (!member && requireLogin) {
      if (editLinkBox) editLinkBox.style.display = 'none';
      if (interactiveTop) interactiveTop.style.display = 'none';
      if (interactiveBottom) interactiveBottom.style.display = 'none';
      if (rsvpForm) rsvpForm.style.display = 'block';
      if (loginPrompt) {
        loginPrompt.className = 'alert alert-info';
        loginPrompt.style.display = 'block';
        loginPrompt.style.textAlign = 'center';
        loginPrompt.innerHTML =
          '<h4 style="margin: 0 0 6px 0; color: var(--secondary); font-size: 1.05rem;">' + API.escapeHtml(API.t('event.signin_required_title')) + '</h4>' +
          '<p style="margin: 0 0 12px 0; font-size: 0.88rem; color: var(--text-muted);">' +
            API.escapeHtml(API.t('event.signin_required_desc')) +
          '</p>' +
          '<a href="/login.html?redirect=' + encodeURIComponent(window.location.href) + '" class="btn btn-primary" style="font-weight: 700;">' +
            API.escapeHtml(API.t('event.signin_required_btn')) +
          '</a>';
      }
      renderTasksChecklist(false);
      return;
    }

    // 4. Interactive RSVP form enabled!
    if (rsvpForm) rsvpForm.style.display = 'block';
    if (interactiveTop) interactiveTop.style.display = 'block';
    if (interactiveBottom) interactiveBottom.style.display = 'block';

    var visitorConsentWrap = el('visitor-consent-wrap');
    var rsvpRosterConsentEl = /** @type {HTMLInputElement|null} */ (el('rsvp-roster-consent'));
    var rsvpNotifyEmailsEl = /** @type {HTMLInputElement|null} */ (el('rsvp-notify-emails'));
    var rsvpNameEl = /** @type {HTMLInputElement|null} */ (el('rsvp-name'));
    var rsvpEmailEl = /** @type {HTMLInputElement|null} */ (el('rsvp-email'));

    if (member) {
      if (loginPrompt) loginPrompt.style.display = 'none';
      if (editLinkBox) editLinkBox.style.display = 'none';
      if (visitorFields) visitorFields.style.display = 'none';
      if (visitorConsentWrap) visitorConsentWrap.style.display = 'none';
      if (rsvpNameEl) rsvpNameEl.required = false;
      if (rsvpEmailEl) rsvpEmailEl.required = false;
    } else {
      if (loginPrompt) loginPrompt.style.display = 'flex';
      if (editLinkBox) editLinkBox.style.display = 'block';
      if (visitorFields) visitorFields.style.display = 'grid';
      if (visitorConsentWrap) visitorConsentWrap.style.display = 'block';
      if (rsvpNameEl) rsvpNameEl.required = true;
      if (rsvpEmailEl) rsvpEmailEl.required = false;
    }

    if (!preserveAlertHtml && isRestricted && isAllowed && member && alertDiv && (!myRsvp || myRsvp.status !== 'attending')) {
      alertDiv.innerHTML = '<div class="alert alert-success" style="font-size: 0.85rem; padding: 8px 12px; margin-bottom: 12px;">✓ Your account is on the invited list for this game.</div>';
    }

    var maxParticipants = eventData.event.max_players;
    var totalParticipants = eventData.totalAttendees != null ? eventData.totalAttendees : (eventData.attendees || []).length;
    var isFull = Boolean(maxParticipants && maxParticipants > 0 && totalParticipants >= maxParticipants);

    var participantsInput = /** @type {HTMLInputElement|null} */ (el('rsvp-players-count'));
    var spectatorsInput = /** @type {HTMLInputElement|null} */ (el('rsvp-spectators-count'));
    var companionNamesInput = /** @type {HTMLInputElement|null} */ (el('rsvp-guest-names'));
    var gearInput = /** @type {HTMLInputElement|null} */ (el('rsvp-gear'));
    var optionalDetails = /** @type {HTMLDetailsElement|null} */ (el('rsvp-optional-details'));

    if (myRsvp) {
      if (rsvpBadge) {
        if (myRsvp.status === 'attending') {
          rsvpBadge.innerHTML = '<span class="badge badge-green">' + API.escapeHtml(API.t('home.you_are_attending')) + '</span>';
          if (cancelBtn) cancelBtn.style.display = 'inline-flex';
        } else if (myRsvp.status === 'waitlist') {
          var waitlist = eventData.waitlist || [];
          var idx = waitlist.findIndex(function (w) { return w.id === myRsvp.id; });
          var myPos = (idx !== -1 ? idx + 1 : 1);
          rsvpBadge.innerHTML = '<span class="badge badge-orange">⏳ ' + API.escapeHtml(API.t('event.waitlist_pos_badge', { pos: myPos })) + '</span>';
          if (cancelBtn) cancelBtn.style.display = 'inline-flex';
          if (!preserveAlertHtml && alertDiv) {
            alertDiv.innerHTML =
              '<div class="alert alert-info" style="border-left: 4px solid var(--primary); border-inline-start: 4px solid var(--primary); background: var(--bg-subtle); margin-bottom: 14px;">' +
                '<strong>⏳ Your Group is #' + myPos + ' on the Player Waitlist</strong>' +
                '<p style="margin: 4px 0 0 0; font-size: 0.86rem; color: var(--text-muted);">' +
                  'The playing roster is at capacity. If a player cancels, you will be promoted automatically and emailed! (Spectators with 0 players can confirm immediately.)' +
                '</p>' +
              '</div>';
          }
        } else {
          rsvpBadge.innerHTML = '<span class="badge badge-gray">' + API.escapeHtml(API.t('event.cant_make_it_badge')) + '</span>';
          if (cancelBtn) cancelBtn.style.display = 'none';
        }
      }

      if (myRsvp.name && rsvpNameEl) rsvpNameEl.value = myRsvp.name;
      if (myRsvp.email && rsvpEmailEl) rsvpEmailEl.value = myRsvp.email;
      if (gearInput) gearInput.value = myRsvp.gear_bringing || '';
      if (companionNamesInput) companionNamesInput.value = myRsvp.guest_names || '';
      if (rsvpRosterConsentEl) rsvpRosterConsentEl.checked = Boolean(myRsvp.roster_consent);
      if (rsvpNotifyEmailsEl) rsvpNotifyEmailsEl.checked = Boolean(myRsvp.notify_emails);

      if (myRsvp.status !== 'declined') {
        var pCount = myRsvp.players_count != null ? myRsvp.players_count : (1 + (myRsvp.additional_guests || 0));
        var sCount = myRsvp.spectators_count != null ? myRsvp.spectators_count : 0;
        if (participantsInput) participantsInput.value = String(pCount);
        if (spectatorsInput) spectatorsInput.value = String(sCount);
      } else {
        if (participantsInput) participantsInput.value = '1';
        if (spectatorsInput) spectatorsInput.value = '0';
      }

      if (optionalDetails) {
        optionalDetails.open = Boolean((myRsvp.gear_bringing && myRsvp.gear_bringing.trim()) || (myRsvp.guest_names && myRsvp.guest_names.trim()));
      }
    } else {
      if (rsvpBadge) rsvpBadge.innerHTML = '';
      if (cancelBtn) cancelBtn.style.display = 'none';
      if (participantsInput) participantsInput.value = '1';
      if (spectatorsInput) spectatorsInput.value = '0';
      if (rsvpRosterConsentEl) rsvpRosterConsentEl.checked = false;
      if (rsvpNotifyEmailsEl) rsvpNotifyEmailsEl.checked = false;
      if (!preserveAlertHtml && isFull && alertDiv) {
        alertDiv.innerHTML =
          '<div class="alert alert-warning" style="border-left: 4px solid var(--primary); border-inline-start: 4px solid var(--primary); background: var(--bg-subtle); margin-bottom: 14px;">' +
            '<strong>⚠️ Playing Roster Full (' + totalParticipants + '/' + maxParticipants + ' Players)</strong>' +
            '<p style="margin: 4px 0 0 0; font-size: 0.86rem; color: var(--text-muted);">' +
              'On-field player signups join the auto-promoting waitlist. Coming as a spectator or off-field volunteer? Set <strong>Players to 0</strong> below to confirm immediately!' +
            '</p>' +
          '</div>';
      }
    }

    var rsvpBpCb = /** @type {HTMLInputElement|null} */ (el('rsvp-bp-signup'));
    if (rsvpBpCb) {
      var hasMyBp = Boolean(eventData.bp_signups && eventData.bp_signups.some(function (s) { return s.is_mine; }));
      rsvpBpCb.checked = hasMyBp;
    }

    renderTasksChecklist(true);
    updateGroupSummaryUi();
  }

  function setupRsvpForm() {
    var form = el('rsvp-form');
    var alertBox = el('rsvp-alert');
    var participantsInput = /** @type {HTMLInputElement|null} */ (el('rsvp-players-count'));
    var spectatorsInput = /** @type {HTMLInputElement|null} */ (el('rsvp-spectators-count'));
    var pDecBtn = el('players-dec-btn');
    var pIncBtn = el('players-inc-btn');
    var sDecBtn = el('spectators-dec-btn');
    var sIncBtn = el('spectators-inc-btn');
    var dutiesList = el('rsvp-duties-list');
    var cancelBtn = /** @type {HTMLButtonElement|null} */ (el('rsvp-cancel-btn'));
    if (!form) return;

    function stepValue(inputEl, delta) {
      if (!inputEl) return;
      var current = parseInt(inputEl.value, 10) || 0;
      var next = Math.max(0, Math.min(25, current + delta));
      inputEl.value = String(next);
      updateGroupSummaryUi();
    }

    if (pDecBtn) pDecBtn.addEventListener('click', function () { stepValue(participantsInput, -1); });
    if (pIncBtn) pIncBtn.addEventListener('click', function () { stepValue(participantsInput, 1); });
    if (sDecBtn) sDecBtn.addEventListener('click', function () { stepValue(spectatorsInput, -1); });
    if (sIncBtn) sIncBtn.addEventListener('click', function () { stepValue(spectatorsInput, 1); });
    if (participantsInput) participantsInput.addEventListener('input', updateGroupSummaryUi);
    if (spectatorsInput) spectatorsInput.addEventListener('input', updateGroupSummaryUi);

    if (dutiesList) {
      dutiesList.addEventListener('change', function (e) {
        var target = /** @type {HTMLInputElement|null} */ (e.target);
        if (target && target.name === 'duty_id') {
          var row = typeof target.closest === 'function' ? target.closest('.rsvp-task-row') : null;
          if (row && row.classList) {
            row.classList.toggle('is-checked', target.checked);
          }
          updateGroupSummaryUi();
        }
      });
    }

    if (cancelBtn) {
      cancelBtn.addEventListener('click', async function () {
        var submitBtn = /** @type {HTMLButtonElement|null} */ (el('rsvp-submit-btn'));
        cancelBtn.disabled = true;
        cancelBtn.textContent = 'Cancelling...';
        if (submitBtn) submitBtn.disabled = true;
        if (alertBox) alertBox.innerHTML = '';

        var nameEl = /** @type {HTMLInputElement|null} */ (el('rsvp-name'));
        var emailEl = /** @type {HTMLInputElement|null} */ (el('rsvp-email'));
        var name = nameEl ? nameEl.value : '';
        var email = emailEl ? emailEl.value : '';

        try {
          var res = await API.postRsvp(state.eventId, {
            status: 'declined',
            name: name,
            email: email,
            players_count: 0,
            spectators_count: 0,
            gear_bringing: '',
            guest_names: '',
            duty_ids: [],
            management_token: state.visitorToken,
            invite_token: state.inviteToken
          });

          if (res.error) {
            if (alertBox) alertBox.innerHTML = '<div class="alert alert-error">' + API.escapeHtml(res.error) + '</div>';
          } else {
            if (res.managementToken) {
              state.visitorToken = res.managementToken;
              try { localStorage.setItem('guest_token_' + state.eventId, state.visitorToken); } catch (e) { /* localStorage unavailable */ }
            }
            if (alertBox) {
              alertBox.innerHTML = '<div class="alert alert-info">' + API.escapeHtml(res.message || 'Your RSVP has been cancelled.') + '</div>';
            }
            if (typeof EventUI.loadEventData === 'function') {
              await EventUI.loadEventData(true);
            }
          }
        } catch (err) {
          if (alertBox) alertBox.innerHTML = '<div class="alert alert-error">Network error. Please try again.</div>';
        } finally {
          cancelBtn.disabled = false;
          cancelBtn.textContent = API.t('event.cancel_rsvp_btn', "Can't Make It");
          if (submitBtn) submitBtn.disabled = false;
        }
      });
    }

    form.addEventListener('submit', async function (e) {
      e.preventDefault();
      if (alertBox) alertBox.innerHTML = '';

      var counts = getGroupFormCounts();
      var participantsCount = counts.playersCount;
      var spectatorsCount = counts.spectatorsCount;

      var checkedDuties = Array.from(document.querySelectorAll('input[name="duty_id"]:checked'))
        .map(function (cb) { return parseInt(/** @type {HTMLInputElement} */ (cb).value, 10); });

      if (participantsCount === 0 && spectatorsCount === 0 && checkedDuties.length === 0) {
        if (alertBox) {
          alertBox.innerHTML = '<div class="alert alert-error">Please add at least 1 player, spectator, or group task to confirm your RSVP.</div>';
        }
        return;
      }

      if (participantsCount === 0 && spectatorsCount === 0 && checkedDuties.length > 0) {
        spectatorsCount = 1;
      }

      var submitBtn = /** @type {HTMLButtonElement|null} */ (el('rsvp-submit-btn'));
      if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.dataset.submitting = 'true';
        submitBtn.textContent = API.t('event.saving_rsvp', 'Saving RSVP...');
      }

      var nameEl = /** @type {HTMLInputElement|null} */ (el('rsvp-name'));
      var emailEl = /** @type {HTMLInputElement|null} */ (el('rsvp-email'));
      var name = nameEl ? nameEl.value : '';
      var email = emailEl ? emailEl.value : '';
      var gearEl = /** @type {HTMLInputElement|null} */ (el('rsvp-gear'));
      var gear = gearEl ? gearEl.value : '';
      var companionNamesEl = /** @type {HTMLInputElement|null} */ (el('rsvp-guest-names'));
      var companionNames = ((companionNamesEl && companionNamesEl.value) || '').trim();
      var redeemHeroEl = /** @type {HTMLInputElement|null} */ (el('redeem-hero-credit-checkbox'));
      var redeemHeroCredit = Boolean(isCertifiedShiftsEnabled() && redeemHeroEl && redeemHeroEl.checked);

      var bpSignupEl = /** @type {HTMLInputElement|null} */ (el('rsvp-bp-signup'));
      var bpSignup = Boolean(isBattingPracticeEnabled() && bpSignupEl && bpSignupEl.checked);

      /** @type {Record<string, any>} */
      var payload = {
        status: 'attending',
        name: name,
        email: email,
        players_count: participantsCount,
        spectators_count: spectatorsCount,
        additional_guests: Math.max(0, participantsCount - 1),
        guest_names: companionNames,
        gear_bringing: gear,
        duty_ids: checkedDuties,
        redeem_hero_credit: redeemHeroCredit,
        bp_signup: bpSignup,
        management_token: state.visitorToken,
        invite_token: state.inviteToken
      };

      if (!API.currentUser) {
        var rosterConsentEl = /** @type {HTMLInputElement|null} */ (el('rsvp-roster-consent'));
        var notifyEmailsEl = /** @type {HTMLInputElement|null} */ (el('rsvp-notify-emails'));
        payload.roster_consent = Boolean(rosterConsentEl && rosterConsentEl.checked);
        payload.notify_emails = Boolean(notifyEmailsEl && notifyEmailsEl.checked);
      }

      try {
        var res = await API.postRsvp(state.eventId, payload);
        if (submitBtn) {
          delete submitBtn.dataset.submitting;
          submitBtn.disabled = false;
        }

        if (res.error) {
          if (alertBox) alertBox.innerHTML = '<div class="alert alert-error">' + API.escapeHtml(res.error) + '</div>';
          updateGroupSummaryUi();
        } else {
          if (res.managementToken) {
            state.visitorToken = res.managementToken;
            try { localStorage.setItem('guest_token_' + state.eventId, state.visitorToken); } catch (e) { /* localStorage unavailable */ }
          }
          var alertClass = res.status === 'waitlist' ? 'alert-info' : 'alert-success';
          var promptHtml = '';
          var currentWaiver = (API.currentUser && API.currentUser.waiver_status) || (state.eventData && state.eventData.myRsvp && state.eventData.myRsvp.waiver_status) || 'none';
          if (currentWaiver === 'none') {
            promptHtml =
              '<div style="margin-top: 10px; padding: 10px 12px; background: var(--bg-surface); border: 1px dashed var(--primary); border-radius: 6px; font-size: 0.85rem; display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap;">' +
                '<span data-i18n="event.waiver_prompt_text">' + API.escapeHtml(API.t('event.waiver_prompt_text', '📝 Player Waiver: Please sign the waiver online before arriving at the field.')) + '</span>' +
                '<a href="/waiver.html?redirect=/event.html?id=' + encodeURIComponent(state.eventId || '') + '" class="btn btn-sm btn-primary" style="font-size: 0.8rem; font-weight: 700; text-decoration: none; padding: 4px 10px;" data-i18n="event.waiver_prompt_btn">' + API.escapeHtml(API.t('event.waiver_prompt_btn', 'Sign Waiver Before Arrival →')) + '</a>' +
              '</div>';
          }
          if (alertBox) {
            alertBox.innerHTML = '<div class="alert ' + alertClass + '">' + API.escapeHtml(res.message) + promptHtml + '</div>';
            maybeShowPostRsvpPushPrompt(alertBox);
          }
          if (typeof EventUI.loadEventData === 'function') {
            await EventUI.loadEventData(true);
          }
        }
      } catch (err) {
        if (submitBtn) {
          delete submitBtn.dataset.submitting;
          submitBtn.disabled = false;
        }
        if (alertBox) alertBox.innerHTML = '<div class="alert alert-error">Network error. Please try again.</div>';
        updateGroupSummaryUi();
      }
    });
  }

  function setupEditLinkForm() {
    var toggleBtn = el('rsvp-edit-link-toggle-btn');
    var form = el('rsvp-edit-link-form');
    var emailInput = /** @type {HTMLInputElement|null} */ (el('rsvp-edit-link-email'));
    var submitBtn = /** @type {HTMLButtonElement|null} */ (el('rsvp-edit-link-submit-btn'));
    var statusEl = el('rsvp-edit-link-status');
    if (!toggleBtn || !form || !emailInput || !submitBtn) return;

    toggleBtn.addEventListener('click', function () {
      var isOpen = form.style.display !== 'none';
      form.style.display = isOpen ? 'none' : 'flex';
      toggleBtn.setAttribute('aria-expanded', isOpen ? 'false' : 'true');
      if (!isOpen) {
        if (!emailInput.value) {
          var rsvpEmailEl = /** @type {HTMLInputElement|null} */ (el('rsvp-email'));
          if (rsvpEmailEl && rsvpEmailEl.value) {
            emailInput.value = rsvpEmailEl.value.trim();
          }
        }
        emailInput.focus();
      }
    });

    form.addEventListener('submit', async function (e) {
      e.preventDefault();
      var email = (emailInput.value || '').trim();
      if (!email) return;

      submitBtn.disabled = true;
      submitBtn.textContent = API.t('event.edit_link_sending', 'Sending...');
      if (statusEl) statusEl.innerHTML = '';

      try {
        var res = await API.requestRsvpEditLink(state.eventId, email);
        if (statusEl) {
          if (res && res.error) {
            statusEl.innerHTML = '<div class="alert alert-error" style="font-size: 0.82rem; margin: 0;">' + API.escapeHtml(res.error) + '</div>';
          } else {
            statusEl.innerHTML = '<div class="alert alert-success" style="font-size: 0.82rem; margin: 0;">' + API.escapeHtml((res && res.message) || 'If an RSVP with that email exists for this event, a fresh edit link has been sent.') + '</div>';
            emailInput.value = '';
          }
        }
      } catch (err) {
        if (statusEl) {
          statusEl.innerHTML = '<div class="alert alert-error" style="font-size: 0.82rem; margin: 0;">Network error. Please try again.</div>';
        }
      } finally {
        submitBtn.disabled = false;
        submitBtn.textContent = API.t('event.edit_link_send_btn', 'Send Edit Link');
      }
    });
  }

  function maybeShowPostRsvpPushPrompt(alertBox) {
    if (!alertBox || !API.currentUser) return;
    if (typeof window === 'undefined' || !('serviceWorker' in navigator) || !('PushManager' in window) || typeof Notification === 'undefined') return;
    if (Notification.permission !== 'default') return;
    try {
      if (localStorage.getItem('pbf_push_prompt_dismissed') === '1') return;
    } catch (e) { /* ignore */ }

    fetch('/api/push/vapid-public-key', { credentials: 'same-origin' })
      .then(function (r) { return r.json(); })
      .then(function (keyRes) {
        if (!keyRes || !keyRes.enabled || !keyRes.publicKey) return;
        var banner = document.createElement('div');
        banner.style.cssText = 'margin-top: 10px; padding: 10px 12px; background: var(--bg-subtle); border: 1px solid var(--border); border-radius: 6px; font-size: 0.84rem; display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap;';
        var msg = document.createElement('span');
        msg.textContent = '🔔 Want instant rainout & field-change alerts on this device?';
        var actions = document.createElement('div');
        actions.style.cssText = 'display: flex; gap: 6px; align-items: center;';
        var enableBtn = document.createElement('button');
        enableBtn.type = 'button';
        enableBtn.className = 'btn btn-sm btn-primary';
        enableBtn.textContent = 'Enable Rainout Alerts';
        var dismissBtn = document.createElement('button');
        dismissBtn.type = 'button';
        dismissBtn.className = 'btn btn-sm btn-outline';
        dismissBtn.textContent = 'Not now';

        enableBtn.addEventListener('click', function () {
          enableBtn.disabled = true;
          Notification.requestPermission().then(function (perm) {
            if (perm !== 'granted') {
              banner.remove();
              return;
            }
            var padding = '='.repeat((4 - (keyRes.publicKey.length % 4)) % 4);
            var base64 = (keyRes.publicKey + padding).replace(/-/g, '+').replace(/_/g, '/');
            var rawData = window.atob(base64);
            var appKey = new Uint8Array(rawData.length);
            for (var i = 0; i < rawData.length; i++) appKey[i] = rawData.charCodeAt(i);
            return navigator.serviceWorker.ready.then(function (reg) {
              return reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: appKey });
            }).then(function (sub) {
              var subJson = sub.toJSON();
              return fetch('/api/push/subscribe', {
                method: 'POST',
                credentials: 'same-origin',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  endpoint: subJson.endpoint,
                  keys: subJson.keys,
                  notify_rainouts: true,
                  notify_reminders: true,
                  notify_announcements: false
                })
              });
            }).then(function () {
              msg.textContent = '✅ Rainout & reminder push alerts enabled!';
              actions.remove();
            });
          }).catch(function () {
            enableBtn.disabled = false;
          });
        });

        dismissBtn.addEventListener('click', function () {
          try { localStorage.setItem('pbf_push_prompt_dismissed', '1'); } catch (e) { /* ignore */ }
          banner.remove();
        });

        actions.appendChild(enableBtn);
        actions.appendChild(dismissBtn);
        banner.appendChild(msg);
        banner.appendChild(actions);
        alertBox.appendChild(banner);
      })
      .catch(function () { /* ignore */ });
  }

  EventUI.getGroupFormCounts = getGroupFormCounts;
  EventUI.updateGroupSummaryUi = updateGroupSummaryUi;
  EventUI.setupRsvpState = setupRsvpState;
  EventUI.setupRsvpForm = setupRsvpForm;
  EventUI.setupEditLinkForm = setupEditLinkForm;
})();
