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
 * @fileoverview Event Page — Attendee Roster & Volunteer Task Checklist.
 * Vanilla ES6 (no bundler, no optional chaining/nullish coalescing).
 */

(function () {
  'use strict';
  var root = typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this);
  if (!root) return;
  var API = root.API = root.API || /** @type {any} */ ({});
  var EventUI = API._eventUi = API._eventUi || {};
  var state = EventUI.state = EventUI.state || {};

  function el(id) {
    return typeof document !== 'undefined' ? /** @type {any} */ (document.getElementById(id)) : null;
  }

  function isBattingPracticeEnabled() {
    if (typeof EventUI.isBattingPracticeEnabled === 'function') {
      return EventUI.isBattingPracticeEnabled();
    }
    return API.isFeatureEnabled('battingPractice', state.eventPublicConfig);
  }

  function isCertifiedShiftsEnabled() {
    if (typeof EventUI.isCertifiedShiftsEnabled === 'function') {
      return EventUI.isCertifiedShiftsEnabled();
    }
    return API.isFeatureEnabled('certifiedShifts', state.eventPublicConfig);
  }

  async function removeRosterAttendee(attendeeId) {
    var ok = root.PBFDialog
      ? await root.PBFDialog.confirm('Remove this group from the game roster?', { danger: true })
      : false;
    if (!ok) return;
    try {
      var data = await API.removeAttendee(state.eventId, attendeeId);
      if (data.error) {
        if (root.PBFDialog) root.PBFDialog.toast(data.error, { type: 'error' });
      } else if (typeof EventUI.loadEventData === 'function') {
        await EventUI.loadEventData();
      }
    } catch (e) {
      if (root.PBFDialog) root.PBFDialog.toast('Failed to remove attendee.', { type: 'error' });
    }
  }

  function renderAttendeesRoster() {
    var container = el('attendees-container');
    if (!container || !state.eventData || !state.eventData.event) return;
    var eventData = state.eventData;
    var attendees = eventData.attendees || [];
    var waitlist = eventData.waitlist || [];
    var rosterBadge = el('roster-badge');
    var spectatorsBadge = el('spectators-badge');
    var maxParticipants = eventData.event.max_players;

    var confirmedParticipants = eventData.totalAttendees != null ? eventData.totalAttendees : attendees.length;
    var confirmedSpectators = eventData.totalSpectators != null ? eventData.totalSpectators : 0;
    var totalHeadcount = confirmedParticipants + confirmedSpectators;

    if (rosterBadge) {
      if (confirmedSpectators > 0) {
        rosterBadge.textContent = '👥 ' + totalHeadcount + ' ' + (totalHeadcount === 1 ? 'Attendee' : 'Attendees') + ' (' + confirmedParticipants + (maxParticipants ? '/' + maxParticipants : '') + ' ' + (confirmedParticipants === 1 ? 'Player' : 'Players') + ')';
      } else if (maxParticipants && maxParticipants > 0) {
        rosterBadge.textContent = '⚾ ' + confirmedParticipants + '/' + maxParticipants + ' Players';
      } else {
        rosterBadge.textContent = '⚾ ' + confirmedParticipants + ' ' + (confirmedParticipants === 1 ? 'Player' : 'Players');
      }
    }

    if (spectatorsBadge) {
      if (confirmedSpectators > 0) {
        spectatorsBadge.style.display = 'inline-flex';
        spectatorsBadge.textContent = '👏 ' + confirmedSpectators + ' Non-Playing ' + (confirmedSpectators === 1 ? 'Guest' : 'Guests');
      } else {
        spectatorsBadge.style.display = 'none';
        spectatorsBadge.textContent = '';
      }
    }

    var canMod = Boolean(API.currentUser && API.currentUser.canManageEvents);
    var canViewRoster = Boolean(eventData.canViewRoster || eventData.myRsvp || canMod);

    if (!canViewRoster) {
      var bpCount = eventData.bpCount != null
        ? eventData.bpCount
        : (eventData.bp_signups_count != null
          ? eventData.bp_signups_count
          : ((eventData.bp_signups && eventData.bp_signups.length) || 0));
      var summaryCountText = confirmedParticipants + ' ' + (confirmedParticipants === 1 ? 'player' : 'players') +
        (confirmedSpectators > 0 ? (' + ' + confirmedSpectators + ' ' + (confirmedSpectators === 1 ? 'guest' : 'guests')) : '') +
        (isBattingPracticeEnabled() ? (' · ' + bpCount + '/15 BP filled') : '');
      container.innerHTML =
        '<div class="roster-private-card pbf-privacy-strip">' +
          '<div class="pbf-privacy-strip-copy">' +
            '<span class="pbf-privacy-strip-icon" aria-hidden="true">🔒</span>' +
            '<div>' +
              '<div class="pbf-privacy-strip-title">' +
                API.escapeHtml(summaryCountText) + ' — ' + API.escapeHtml(API.t('event.roster_private_title', 'Attendee Roster is Private')) +
              '</div>' +
              '<p class="pbf-privacy-strip-desc">' +
                API.escapeHtml(API.t('event.roster_private_desc', 'RSVP or log in to view individual names, shared gear, and task assignments.')) +
              '</p>' +
            '</div>' +
          '</div>' +
          '<a href="#rsvp-section" class="btn btn-primary btn-sm" style="text-decoration: none; white-space: nowrap;">' +
            API.escapeHtml(API.t('event.roster_private_cta', 'RSVP to View')) +
          '</a>' +
        '</div>';
      return;
    }

    var rosterHtml;
    if (attendees.length === 0) {
      rosterHtml =
        '<p style="color: var(--text-muted); font-style: italic; padding: 12px 0;">' +
          API.escapeHtml(API.t('event.no_players_yet')) +
        '</p>';
    } else {
      var attendeeAbbr = API.abbreviateDisplayNames(attendees, 'name', 'user_id', 'Player');
      rosterHtml =
        '<ul class="roster-list">' +
          attendees.map(function (a, idx) {
            var displayName = a.show_full_name ? (a.name || 'Player') : (attendeeAbbr[idx] || API.formatDisplayName(a.name, 'Player'));
            var safeAvatar = API.safeAvatarUrl(a.avatar_url);
            var avatarImg = safeAvatar
              ? '<img src="' + API.escapeHtml(safeAvatar) + '" alt="' + API.escapeHtml(displayName) + '" class="roster-avatar" loading="lazy" decoding="async">'
              : '<span class="roster-avatar-placeholder">' + API.escapeHtml((displayName || 'P').charAt(0).toUpperCase()) + '</span>';
            var translatedDuties = a.duties_assigned
              ? a.duties_assigned.split(',').map(function (part) { return API.translatePhrase(part.trim()); }).join(', ')
              : '';

            var participantCount = a.players_count != null ? a.players_count : (1 + (a.additional_guests || 0));
            var spectatorCount = a.spectators_count || 0;

            var roleBadges = [];
            if (participantCount > 0) {
              roleBadges.push('<span class="badge badge-green" style="font-size: 0.7rem;">⚾ ' + participantCount + ' ' + (participantCount === 1 ? 'Player' : 'Players') + '</span>');
            }

            var bpList = (eventData && eventData.bp_signups) || [];
            var aBp = bpList.find(function (s) {
              return (a.user_id && s.user_id === a.user_id) ||
                (s.attendee_id && s.attendee_id === a.id) ||
                (s.player_name && a.name && s.player_name.trim().toLowerCase() === a.name.trim().toLowerCase());
            });
            if (aBp) {
              roleBadges.push('<span class="badge badge-orange" style="font-size: 0.7rem; font-weight: 700;">⚾ BP #' + aBp.slot_number + '</span>');
            }
            if (spectatorCount > 0) {
              if (participantCount === 0 && translatedDuties) {
                roleBadges.push('<span class="badge badge-volunteer" style="font-size: 0.7rem;">🙌 ' + (spectatorCount === 1 ? 'Volunteer (Non-Playing)' : (spectatorCount + ' Volunteers (Non-Playing)')) + '</span>');
              } else {
                roleBadges.push('<span class="badge badge-spectator" style="font-size: 0.7rem;">👏 ' + spectatorCount + ' Non-Playing ' + (spectatorCount === 1 ? 'Guest' : 'Guests') + '</span>');
              }
            } else if (participantCount === 0 && translatedDuties) {
              roleBadges.push('<span class="badge badge-volunteer" style="font-size: 0.7rem;">🙌 Volunteer (Non-Playing)</span>');
            }

            var isOrganizer = Boolean(API.currentUser && (API.currentUser.canManageEvents || API.currentUser.isAdmin));
            var wStatus = a.waiver_status || 'none';
            var waiverCheckinHtml = '';
            if (isOrganizer) {
              var badgeClass = 'badge-gray';
              var badgeLabel = API.t('event.waiver_badge_unsigned', '⏳ Unsigned');
              var nextAction = 'paper';
              var nextTitle = 'Click to record paper waiver on file';
              var isClickable = true;

              if (wStatus === 'digital') {
                badgeClass = 'badge-green';
                badgeLabel = API.t('event.waiver_badge_digital', '🔏 Digital');
                nextTitle = 'Signed digital waiver (ESIGN sealed)';
                isClickable = false;
              } else if (wStatus === 'paper') {
                badgeClass = 'badge-blue';
                badgeLabel = API.t('event.waiver_badge_paper', '📄 Paper');
                nextAction = 'none';
                nextTitle = 'Click to remove paper waiver';
              }

              var cursorStyle = isClickable ? 'cursor: pointer;' : 'cursor: default;';
              var actionAttr = isClickable
                ? 'data-action="toggle-paper-waiver" data-attendee-id="' + a.id + '" data-user-id="' + (a.user_id || '') + '" data-target-status="' + nextAction + '"'
                : '';

              waiverCheckinHtml = '<button type="button" class="badge ' + badgeClass + '" ' + actionAttr + ' title="' + nextTitle + '" style="font-size: 0.68rem; font-weight: 700; border: none; padding: 4px 8px; min-height: 26px; ' + cursorStyle + '">' + API.escapeHtml(badgeLabel) + '</button>';
            }

            var companionsVerifyHtml = '';
            var companionCount = participantCount + spectatorCount - 1;
            if (isOrganizer && companionCount > 0) {
              var compWarn = API.t('event.companions_verify_warning', '⚠️ +{count} companion(s) — verify at field', { count: companionCount });
              companionsVerifyHtml = '<div style="font-size: 0.74rem; color: var(--text-muted); margin-top: 2px;">' + API.escapeHtml(compWarn) + '</div>';
            }

            return (
              '<li class="roster-item" style="display: flex; gap: 12px; align-items: flex-start;">' +
                avatarImg +
                '<div style="flex: 1; min-width: 0;">' +
                  '<div style="display: flex; justify-content: space-between; align-items: flex-start; gap: 6px; flex-wrap: wrap;">' +
                    '<div class="roster-name">' +
                      API.escapeHtml(displayName) +
                      (a.is_guest ? '<span style="font-size: 0.75rem; color: var(--text-muted); font-weight: normal;"> ' + API.escapeHtml(API.t('event.guest_tag')) + '</span>' : '') +
                    '</div>' +
                    '<div style="display: flex; gap: 5px; align-items: center; flex-wrap: wrap;">' +
                      roleBadges.join('') +
                      waiverCheckinHtml +
                      (canMod ? '<button type="button" data-action="remove-attendee" data-attendee-id="' + a.id + '" title="Remove from roster" aria-label="Remove ' + API.escapeHtml(displayName) + ' from roster" style="background:none;border:none;cursor:pointer;font-size:0.85rem;color:var(--danger);min-width:28px;min-height:28px;display:inline-flex;align-items:center;justify-content:center;padding:0;">🗑️</button>' : '') +
                    '</div>' +
                  '</div>' +
                  companionsVerifyHtml +
                  (a.guest_names ? '<div style="font-size: 0.8rem; color: var(--text-muted); margin-top: 3px;">👥 <em>' + API.escapeHtml(API.t('event.guests_prefix', 'Group:')) + ' ' + API.escapeHtml(API.formatDisplayNameList(a.guest_names)) + '</em></div>' : '') +
                  (translatedDuties ? '<div style="font-size: 0.79rem; color: var(--primary); font-weight: 700; margin-top: 3px;">🛡️ Group Tasks: ' + API.escapeHtml(translatedDuties) + '</div>' : '') +
                  (a.gear_bringing ? '<div class="roster-gear">🎒 <em>' + API.escapeHtml(a.gear_bringing) + '</em></div>' : '') +
                  (a.bio ? '<div class="player-bio-text">"' + API.escapeHtml(a.bio) + '"</div>' : '') +
                '</div>' +
              '</li>'
            );
          }).join('') +
        '</ul>';
    }

    var waitlistHtml = '';
    if (waitlist.length > 0) {
      var waitlistAbbr = API.abbreviateDisplayNames(waitlist, 'name', 'user_id', 'Player');
      waitlistHtml =
        '<div style="margin-top: 26px; padding-top: 18px; border-top: 1.5px dashed var(--border);">' +
          '<div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 12px;">' +
            '<h4 style="margin: 0; font-size: 0.95rem; color: var(--text-muted); display: flex; align-items: center; gap: 6px;">' +
              '<span>⏳</span> <span>' + API.escapeHtml(API.t('event.waitlist_heading', 'Player Waitlist')) + '</span>' +
            '</h4>' +
            '<span class="badge badge-gray" style="font-size: 0.72rem;">' + waitlist.length + ' waiting</span>' +
          '</div>' +
          '<ul class="roster-list" style="opacity: 0.95;">' +
            waitlist.map(function (w, idx) {
              var wDisplayName = w.show_full_name ? (w.name || 'Player') : (waitlistAbbr[idx] || API.formatDisplayName(w.name, 'Player'));
              var safeAvatar = API.safeAvatarUrl(w.avatar_url);
              var avatarImg = safeAvatar
                ? '<img src="' + API.escapeHtml(safeAvatar) + '" alt="' + API.escapeHtml(wDisplayName) + '" class="roster-avatar" loading="lazy" decoding="async">'
                : '<span class="roster-avatar-placeholder" style="background: var(--bg-subtle); color: var(--text-muted);">' + API.escapeHtml((wDisplayName || 'W').charAt(0).toUpperCase()) + '</span>';
              var wParticipants = w.players_count != null ? w.players_count : (1 + (w.additional_guests || 0));
              var wSpectators = w.spectators_count || 0;
              return (
                '<li class="roster-item" style="display: flex; gap: 12px; align-items: center; padding: 8px 12px;">' +
                  avatarImg +
                  '<div style="flex: 1; min-width: 0;">' +
                    '<div style="display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 6px;">' +
                      '<div class="roster-name" style="font-size: 0.9rem;">' +
                        API.escapeHtml(wDisplayName) +
                        '<span class="badge badge-subtle" style="font-weight: 700; margin-left: 6px; font-size: 0.7rem; background: var(--bg-subtle); color: var(--secondary); border: 1px solid var(--border);">⚾ ' + wParticipants + ' ' + (wParticipants === 1 ? 'player' : 'players') + (wSpectators > 0 ? ', +' + wSpectators + ' spec.' : '') + '</span>' +
                        (w.is_guest ? '<span style="font-size: 0.72rem; color: var(--text-muted); font-weight: normal;"> ' + API.escapeHtml(API.t('event.guest_tag')) + '</span>' : '') +
                      '</div>' +
                      '<div style="display: flex; gap: 6px; align-items: center;">' +
                        '<span class="badge badge-orange" style="font-size: 0.68rem; font-weight: 700;">Waitlist #' + (idx + 1) + '</span>' +
                        (canMod ? '<button type="button" data-action="remove-attendee" data-attendee-id="' + w.id + '" title="Remove from waitlist" style="background:none;border:none;cursor:pointer;font-size:0.85rem;color:var(--danger);padding:0 2px;">🗑️</button>' : '') +
                      '</div>' +
                    '</div>' +
                    (w.guest_names ? '<div style="font-size: 0.76rem; color: var(--text-muted); margin-top: 2px;">👥 <em>' + API.escapeHtml(API.t('event.guests_prefix', 'Group:')) + ' ' + API.escapeHtml(API.formatDisplayNameList(w.guest_names)) + '</em></div>' : '') +
                  '</div>' +
                '</li>'
              );
            }).join('') +
          '</ul>' +
        '</div>';
    }

    container.innerHTML = rosterHtml + waitlistHtml;
    if (!container.dataset.cspBound) {
      container.dataset.cspBound = '1';
      container.addEventListener('click', async function (e) {
        var target = /** @type {HTMLElement|null} */ (e.target);
        if (!target || typeof target.closest !== 'function') return;
        var removeBtn = /** @type {HTMLElement|null} */ (target.closest('[data-action="remove-attendee"]'));
        if (removeBtn && (!container.contains || container.contains(removeBtn))) {
          removeRosterAttendee(parseInt(removeBtn.dataset.attendeeId || '0', 10));
          return;
        }

        var waiverBtn = /** @type {HTMLButtonElement|null} */ (target.closest('[data-action="toggle-paper-waiver"]'));
        if (waiverBtn && (!container.contains || container.contains(waiverBtn))) {
          var attendeeId = waiverBtn.dataset.attendeeId ? parseInt(waiverBtn.dataset.attendeeId, 10) : null;
          var userId = waiverBtn.dataset.userId ? parseInt(waiverBtn.dataset.userId, 10) : null;
          var targetStatus = waiverBtn.dataset.targetStatus || 'paper';

          waiverBtn.disabled = true;
          try {
            var res;
            if (userId) {
              res = await API.updateUserWaiverStatus(userId, targetStatus);
            } else if (attendeeId) {
              res = await API.updateAttendeeWaiverStatus(attendeeId, targetStatus);
            }
            if (res && res.error) {
              if (root.PBFDialog && typeof root.PBFDialog.toast === 'function') {
                root.PBFDialog.toast(res.error, { type: 'error' });
              } else {
                alert(res.error);
              }
              waiverBtn.disabled = false;
            } else if (typeof EventUI.loadEventData === 'function') {
              await EventUI.loadEventData(true);
            }
          } catch (err) {
            if (root.PBFDialog && typeof root.PBFDialog.toast === 'function') {
              root.PBFDialog.toast((err && err.message) || 'Failed to update waiver status', { type: 'error' });
            }
            waiverBtn.disabled = false;
          }
        }
      });
    }
  }

  function renderTasksChecklist(isInteractive) {
    var dutiesList = el('rsvp-duties-list');
    var eventData = state.eventData;
    if (!dutiesList || !eventData) return;

    var duties = eventData.duties || [];
    if (duties.length === 0) {
      dutiesList.innerHTML = '<div style="font-size: 0.85rem; color: var(--text-muted); font-style: italic;">No volunteer tasks listed for this game.</div>';
      return;
    }

    var myRsvp = eventData.myRsvp;
    var myAssignedDutyIds = (myRsvp && myRsvp.status === 'attending' && Array.isArray(myRsvp.duty_ids)) ? myRsvp.duty_ids : [];
    var isRainout = eventData.event && eventData.event.status === 'rainout';
    var isTasksLocked = Boolean(eventData.event && eventData.event.is_tasks_unlocked === false);
    var taskUnlockAt = eventData.event && eventData.event.task_unlock_at;

    var lockedBannerHtml = '';
    if (isTasksLocked) {
      var formattedUnlock = taskUnlockAt ? new Date(taskUnlockAt).toLocaleString('en-US', {
        timeZone: 'America/Los_Angeles',
        weekday: 'short',
        month: 'short',
        day: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
        timeZoneName: 'short'
      }) : 'closer to game day';
      lockedBannerHtml =
        '<div style="padding: 10px 14px; background: var(--bg-subtle); border: 1.5px dashed var(--border); border-radius: var(--radius-sm); margin-bottom: 12px; font-size: 0.82rem; color: var(--text-muted); display: flex; align-items: flex-start; gap: 8px;">' +
          '<span style="font-size: 1.1rem; line-height: 1;">🔒</span>' +
          '<div>' +
            '<strong style="color: var(--text-main); display: block; margin-bottom: 2px;">Tasks unlock on ' + API.escapeHtml(formattedUnlock) + '</strong>' +
            '<span>Under the 12-week Fair-Share Policy, volunteer and paid operations tasks unlock at 5:00 AM on Monday, 12 weeks before game day. You can RSVP as a player or spectator now; tasks can be claimed once unlocked.</span>' +
          '</div>' +
        '</div>';
    }

    var showHeroCreditOption = false;
    var memberHeroCredits = (myRsvp && typeof myRsvp.hero_credits === 'number') ? myRsvp.hero_credits : 0;

    var dutyRowsHtml = duties.map(function (d) {
      var assigned = d.assigned_players || [];
      var isMine = myAssignedDutyIds.indexOf(d.id) !== -1;
      var otherFilledCount = assigned.filter(function (p) { return !myRsvp || p.attendee_id !== myRsvp.id; }).length;
      var totalFilledCount = assigned.length;
      var isFullForMe = otherFilledCount >= d.slots_needed;
      var isCompletelyFull = totalFilledCount >= d.slots_needed;
      var assignedAbbr = API.abbreviateDisplayNames(assigned, 'name', 'user_id', 'Player');
      var volunteerNames = assigned.map(function (p, idx) {
        if (!p || !p.name) return '';
        var display = p.show_full_name ? p.name : (assignedAbbr[idx] || API.formatDisplayName(p.name, 'Player'));
        return API.escapeHtml(display);
      }).filter(Boolean).join(', ');
      var translatedTitle = API.translatePhrase(d.title);
      var translatedDesc = API.translatePhrase(d.description || '');

      var statusPillHtml;
      if (isRainout) {
        statusPillHtml = '<span class="badge badge-gray" style="font-size: 0.68rem;">🌧️ Excused</span>';
      } else if (isCompletelyFull) {
        statusPillHtml = '<span class="badge badge-green" style="font-size: 0.68rem;">✓ ' + (volunteerNames ? volunteerNames : API.escapeHtml(API.t('event.duty_covered', 'Covered'))) + '</span>';
      } else {
        var remaining = Math.max(0, d.slots_needed - totalFilledCount);
        statusPillHtml = '<span class="badge badge-orange" style="font-size: 0.68rem;">' + remaining + ' open</span>';
      }

      var badgePillHtml = '';
      if (isCertifiedShiftsEnabled() && d.is_paid) {
        if (d.duty_type === 'machine') {
          badgePillHtml = '<span class="badge badge-gray" style="font-size: 0.68rem; margin-right: 4px;">⚡ Machine Badge</span>';
        } else if (d.duty_type === 'field') {
          badgePillHtml = '<span class="badge badge-gray" style="font-size: 0.68rem; margin-right: 4px;">🚜 Dragging Badge</span>';
        }
      }

      if (isCertifiedShiftsEnabled() && d.is_urgent_cover && !isCompletelyFull) {
        badgePillHtml += '<span class="badge badge-green" style="font-size: 0.68rem; margin-right: 4px;">🛡️ Urgent Cover (+1 Hero Credit)</span>';
      }

      if (!isInteractive || isTasksLocked) {
        return (
          '<div class="rsvp-task-row is-readonly">' +
            '<div style="font-size: 0.86rem; flex: 1; min-width: 0;">' +
              '<div style="display: flex; justify-content: space-between; align-items: flex-start; gap: 6px; flex-wrap: wrap;">' +
                '<strong style="color: var(--text-main);">' + API.escapeHtml(translatedTitle) + '</strong>' +
                '<div style="display: flex; gap: 4px; align-items: center; flex-wrap: wrap;">' +
                  badgePillHtml +
                  statusPillHtml +
                '</div>' +
              '</div>' +
              (translatedDesc ? '<div style="font-size: 0.77rem; color: var(--text-muted); margin-top: 2px;">' + API.escapeHtml(translatedDesc) + '</div>' : '') +
            '</div>' +
          '</div>'
        );
      }

      var ineligibilityReason = d.ineligibility_reason;
      var canUseCredit = Boolean(d.can_use_hero_credit);
      if (canUseCredit) {
        showHeroCreditOption = true;
      }

      var isDisallowedByPolicy = false;
      if (d.is_paid && !d.is_eligible && !isMine) {
        isDisallowedByPolicy = true;
      }

      var disabled = (isFullForMe || isDisallowedByPolicy) && !isMine;
      var rowClasses = ['rsvp-task-row'];
      if (isMine) rowClasses.push('is-checked');
      if (disabled) rowClasses.push('is-disabled');

      return (
        '<label class="' + rowClasses.join(' ') + '">' +
          '<input' +
            ' type="checkbox"' +
            ' name="duty_id"' +
            ' value="' + d.id + '"' +
            (isMine ? ' checked' : '') +
            (disabled ? ' disabled' : '') +
          '>' +
          '<div style="font-size: 0.86rem; flex: 1; min-width: 0;">' +
            '<div style="display: flex; justify-content: space-between; align-items: flex-start; gap: 6px; flex-wrap: wrap;">' +
              '<strong style="color: ' + (disabled ? 'var(--text-muted)' : 'var(--text-main)') + ';">' + API.escapeHtml(translatedTitle) + '</strong>' +
              '<div style="display: flex; gap: 4px; align-items: center; flex-wrap: wrap;">' +
                badgePillHtml +
                statusPillHtml +
              '</div>' +
            '</div>' +
            (translatedDesc ? '<div style="font-size: 0.77rem; color: var(--text-muted); margin-top: 2px;">' + API.escapeHtml(translatedDesc) + '</div>' : '') +
            ((!isCompletelyFull && volunteerNames) ? '<div style="font-size: 0.74rem; color: var(--secondary); font-weight: 600; margin-top: 2px;">✓ ' + volunteerNames + '</div>' : '') +
            ((isDisallowedByPolicy && ineligibilityReason) ? '<div style="font-size: 0.74rem; color: var(--danger); font-weight: 600; margin-top: 3px;">⚠️ ' + API.escapeHtml(ineligibilityReason) + '</div>' : '') +
          '</div>' +
        '</label>'
      );
    }).join('');

    var heroCreditBoxHtml = '';
    if (showHeroCreditOption && !isTasksLocked) {
      heroCreditBoxHtml =
        '<div style="padding: 10px 14px; background: var(--bg-subtle); border: 1px solid var(--border); border-radius: var(--radius-sm); margin-top: 12px; font-size: 0.82rem;">' +
          '<label style="display: flex; align-items: center; gap: 8px; font-weight: 600; color: var(--secondary); cursor: pointer; margin-bottom: 0;">' +
            '<input type="checkbox" id="redeem-hero-credit-checkbox" name="redeem_hero_credit" value="1">' +
            '<span>🛡️ Redeem 1 Backup Hero Credit (You have ' + memberHeroCredits + ' available)</span>' +
          '</label>' +
          '<p style="font-size: 0.75rem; color: var(--text-muted); margin: 4px 0 0 24px;">' +
            'Redeeming a Backup Hero Credit grants early Tier 1 access to this shift even if you have reached your rolling 3-month fair-share cap.' +
          '</p>' +
        '</div>';
    }

    dutiesList.innerHTML = lockedBannerHtml + dutyRowsHtml + heroCreditBoxHtml;
  }


  EventUI.removeRosterAttendee = removeRosterAttendee;
  EventUI.renderAttendeesRoster = renderAttendeesRoster;
  EventUI.renderTasksChecklist = renderTasksChecklist;
})();
