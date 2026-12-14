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
 * @fileoverview Domain API Wrappers, Pacific Formatters, Calendar Sync & Media Sanitizers for Pickup Baseball Foundation.
 * Vanilla ES6 (no bundler, no optional chaining/nullish coalescing).
 *
 * @global API
 */

(function () {
  'use strict';

  var root = typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this);
  if (!root) return;

  var API = root.API = root.API || {};

  // ==========================================
  // Domain API Wrappers
  // ==========================================

  API.getPosts = function () {
    return this.request('GET', '/api/posts', null, {
      noStore: true, throwOnError: true, errorMsg: 'Failed to load community highlights.'
    });
  };

  API.createPost = function (payload) {
    return this.request('POST', '/api/posts', payload || {}, {
      throwOnError: true, errorMsg: 'Failed to publish post.'
    });
  };

  API.deletePost = function (id) {
    return this.request('DELETE', '/api/posts/' + encodeURIComponent(id), null, {
      throwOnError: true, errorMsg: 'Failed to delete post.'
    });
  };

  API.getMedia = function (params) {
    var p = params || {};
    var q = new URLSearchParams();
    if (p.type) q.set('type', p.type);
    if (p.album) q.set('album', p.album);
    if (p.order) q.set('order', p.order);
    if (p.status) q.set('status', p.status);
    var qs = q.toString() ? '?' + q.toString() : '';
    return this.request('GET', '/api/media' + qs, null, {
      noStore: true, throwOnError: true, errorMsg: 'Failed to load community gallery.'
    });
  };

  API.submitMedia = function (payload) {
    return this.request('POST', '/api/media', payload || {}, {
      throwOnError: true, errorMsg: 'Failed to submit media.'
    });
  };

  API.approveMedia = function (id) {
    return this.request('PUT', '/api/media/' + encodeURIComponent(id) + '/approve', null, {
      throwOnError: true, errorMsg: 'Failed to approve media item.'
    });
  };

  API.updateMedia = function (id, payload) {
    return this.request('PUT', '/api/media/' + encodeURIComponent(id), payload || {}, {
      throwOnError: true, errorMsg: 'Failed to update media item.'
    });
  };

  API.deleteMedia = function (id, token) {
    var headers = {};
    if (token) headers['X-Delete-Token'] = token;
    var qs = token ? '?token=' + encodeURIComponent(token) : '';
    return this.request('DELETE', '/api/media/' + encodeURIComponent(id) + qs, null, {
      headers: headers,
      throwOnError: true,
      errorMsg: 'Failed to delete media item.'
    });
  };

  API.getEvents = function (filter) {
    var filterVal = filter !== undefined ? filter : 'upcoming';
    return this.request('GET', '/api/events?filter=' + encodeURIComponent(filterVal), null, {
      noStore: true, throwOnError: true, errorMsg: 'Failed to sync schedule with cloud.'
    }).then(function (data) {
      if (data && data.user !== undefined) {
        API.currentUser = data.user || null;
        if (typeof API.setCachedUser === 'function') {
          API.setCachedUser(API.currentUser);
        }
      }
      return data;
    });
  };

  API.getEvent = function (id, token, invite) {
    var safeId = encodeURIComponent(id);
    var tokenVal = token || '';
    var inviteVal = invite || '';
    var queryParts = [];
    if (tokenVal) queryParts.push('token=' + encodeURIComponent(tokenVal));
    if (inviteVal) queryParts.push('invite=' + encodeURIComponent(inviteVal));
    var url = '/api/events/' + safeId + (queryParts.length > 0 ? '?' + queryParts.join('&') : '');
    return this.request('GET', url, null, { noStore: true }).then(function (data) {
      if (data && data.user !== undefined) {
        API.currentUser = data.user || null;
        if (typeof API.setCachedUser === 'function') {
          API.setCachedUser(API.currentUser);
        }
      }
      return data;
    });
  };

  API.getEventInvite = function (id) {
    return this.request('GET', '/api/events/' + encodeURIComponent(id) + '/invite', null, {
      noStore: true, throwOnError: true, errorMsg: 'Failed to fetch invite link.'
    });
  };

  API.toggleEventInvite = function (id, enabled) {
    return this.request('POST', '/api/events/' + encodeURIComponent(id) + '/invite/toggle', {
      enabled: Boolean(enabled)
    }, {
      throwOnError: true, errorMsg: 'Failed to update invite link status.'
    });
  };

  API.rotateEventInvite = function (id) {
    return this.request('POST', '/api/events/' + encodeURIComponent(id) + '/invite/rotate', {}, {
      throwOnError: true, errorMsg: 'Failed to rotate invite link.'
    });
  };

  API.postRsvp = function (id, payload) {
    return this.request('POST', '/api/events/' + encodeURIComponent(id) + '/rsvp', payload, {
      invalidateKeys: ['pickup_cached_event_' + id, 'pickup_cached_events_upcoming', 'pickup_cached_events_all']
    });
  };

  API.requestRsvpEditLink = function (id, email) {
    return this.request('POST', '/api/events/' + encodeURIComponent(id) + '/rsvp/edit-link', {
      email: email
    });
  };

  API.postComment = function (id, payload) {
    return this.request('POST', '/api/events/' + encodeURIComponent(id) + '/comments', payload, {
      invalidateKeys: ['pickup_cached_event_' + id]
    });
  };

  API.deleteComment = function (eventId, commentId) {
    return this.request('DELETE', '/api/events/' + encodeURIComponent(eventId) + '/comments/' + encodeURIComponent(commentId), null, {
      invalidateKeys: ['pickup_cached_event_' + eventId]
    });
  };

  API.removeAttendee = function (eventId, attendeeId) {
    return this.request('DELETE', '/api/events/' + encodeURIComponent(eventId) + '/attendees/' + encodeURIComponent(attendeeId), null, {
      invalidateKeys: ['pickup_cached_event_' + eventId, 'pickup_cached_events_upcoming', 'pickup_cached_events_all']
    });
  };

  API.callRainout = function (id, payload) {
    return this.request('POST', '/api/events/' + encodeURIComponent(id) + '/rainout', payload || {}, {
      invalidateKeys: ['pickup_cached_event_' + id, 'pickup_cached_events_upcoming', 'pickup_cached_events_all']
    });
  };

  API.reopenEvent = function (id, payload) {
    return this.request('POST', '/api/events/' + encodeURIComponent(id) + '/reopen', payload || {}, {
      invalidateKeys: ['pickup_cached_event_' + id, 'pickup_cached_events_upcoming', 'pickup_cached_events_all']
    });
  };

  API.sendRainoutEmail = function (id, payload) {
    return this.request('POST', '/api/events/' + encodeURIComponent(id) + '/send-rainout-email', payload || {});
  };

  API.sendReminders = function (id) {
    return this.request('POST', '/api/events/' + encodeURIComponent(id) + '/send-reminders');
  };

  API.getBpOrder = function (eventId, token) {
    var tokenVal = token || '';
    var url = '/api/events/' + encodeURIComponent(eventId) + '/bp-order' + (tokenVal ? '?token=' + encodeURIComponent(tokenVal) : '');
    return this.request('GET', url);
  };

  API.postBpSignup = function (eventId, payload) {
    return this.request('POST', '/api/events/' + encodeURIComponent(eventId) + '/bp-order', payload, {
      invalidateKeys: ['pickup_cached_event_' + eventId]
    });
  };

  API.updateBpSignup = function (eventId, signupId, payload) {
    return this.request('PUT', '/api/events/' + encodeURIComponent(eventId) + '/bp-order/' + encodeURIComponent(signupId), payload, {
      invalidateKeys: ['pickup_cached_event_' + eventId]
    });
  };

  API.deleteBpSignup = function (eventId, signupId, payload) {
    return this.request('DELETE', '/api/events/' + encodeURIComponent(eventId) + '/bp-order/' + encodeURIComponent(signupId), payload || {}, {
      invalidateKeys: ['pickup_cached_event_' + eventId]
    });
  };

  API.clearBpOrder = function (eventId) {
    return this.request('POST', '/api/events/' + encodeURIComponent(eventId) + '/bp-order/clear', {}, {
      invalidateKeys: ['pickup_cached_event_' + eventId]
    });
  };

  API.sendLoginCode = function (email, name, sharedDevice) {
    return this.request('POST', '/api/auth/send-code', {
      email: email,
      name: name !== undefined ? name : '',
      shared_device: Boolean(sharedDevice)
    });
  };

  API.verifyLoginCode = function (email, code, sharedDevice) {
    var payload = { email: email, code: code };
    if (sharedDevice !== undefined) {
      payload.shared_device = Boolean(sharedDevice);
    }
    return this.request('POST', '/api/auth/verify-code', payload);
  };

  API.getActiveSessions = function () {
    return this.request('GET', '/api/auth/sessions', null, { noStore: true });
  };

  API.logoutOtherDevices = function () {
    return this.request('POST', '/api/auth/logout-other-devices', {});
  };

  API.exportMyData = function () {
    return this.request('GET', '/api/auth/export', null, { noStore: true });
  };

  API.updateProfile = function updateProfile(name, bio, extra) {
    var payload = { name: name, bio: bio };
    if (extra && typeof extra === 'object') {
      Object.keys(extra).forEach(function (k) {
        if (extra[k] !== undefined) {
          payload[k] = extra[k];
        }
      });
    }
    return this.request('PUT', '/api/auth/profile', payload);
  };

  API.getConsent = function () {
    return this.request('GET', '/api/auth/consent', null, { noStore: true });
  };

  API.updateConsent = function (payload) {
    return this.request('PUT', '/api/auth/consent', payload || {});
  };

  API.setClubhouseOptIn = function (optedIn) {
    return this.request('PUT', '/api/auth/clubhouse-opt-in', { opted_in: Boolean(optedIn) });
  };

  API.uploadAvatar = function (file) {
    var formData = new FormData();
    formData.append('avatar', file);
    return this.request('POST', '/api/auth/avatar', formData);
  };

  API.deleteAvatar = function () {
    return this.request('DELETE', '/api/auth/avatar');
  };

  API.getDefaultDuties = function () {
    return this.request('GET', '/api/events/default-duties');
  };

  API.saveDefaultDuties = function (duties) {
    return this.request('PUT', '/api/events/default-duties', { duties: duties });
  };

  API.createEvent = function (payload) {
    return this.request('POST', '/api/events', payload, {
      invalidateKeys: ['pickup_cached_events_upcoming', 'pickup_cached_events_all']
    });
  };

  API.updateEvent = function (id, payload) {
    return this.request('PUT', '/api/events/' + encodeURIComponent(id), payload, {
      invalidateOnSuccess: true,
      invalidateKeys: [
        'pickup_cached_event_' + id,
        'pickup_cached_events_upcoming',
        'pickup_cached_events_past',
        'pickup_cached_events_all'
      ]
    });
  };

  API.deleteEvent = function (id) {
    return this.request('DELETE', '/api/events/' + encodeURIComponent(id), null, {
      invalidateOnSuccess: true,
      invalidateKeys: [
        'pickup_cached_event_' + id,
        'pickup_cached_events_upcoming',
        'pickup_cached_events_past',
        'pickup_cached_events_all'
      ]
    });
  };

  API.addDuty = function (eventId, payload) {
    return this.request('POST', '/api/events/' + encodeURIComponent(eventId) + '/duties', payload, {
      invalidateKeys: ['pickup_cached_event_' + eventId]
    });
  };

  API.updateDuty = function (eventId, dutyId, payload) {
    return this.request('PUT', '/api/events/' + encodeURIComponent(eventId) + '/duties/' + encodeURIComponent(dutyId), payload, {
      invalidateKeys: ['pickup_cached_event_' + eventId]
    });
  };

  API.deleteDuty = function (eventId, dutyId) {
    return this.request('DELETE', '/api/events/' + encodeURIComponent(eventId) + '/duties/' + encodeURIComponent(dutyId), null, {
      invalidateKeys: ['pickup_cached_event_' + eventId]
    });
  };

  API.getAttendeeCandidates = function () {
    return this.request('GET', '/api/events/attendee-candidates');
  };

  API.getUsers = function () {
    return this.request('GET', '/api/auth/users');
  };

  API.createUser = function (payload) {
    return this.request('POST', '/api/auth/users', payload || {});
  };

  API.updateUserWalkupSong = function (userId, walkupSong) {
    return this.request('PUT', '/api/auth/users/' + encodeURIComponent(userId) + '/walkup-song', {
      walkup_song: walkupSong || ''
    });
  };

  API.searchWalkupMusic = function (query) {
    return this.request('GET', '/api/auth/music-search?q=' + encodeURIComponent(query || ''), null, { noStore: true });
  };

  API.getWalkupMusicPreview = function (params) {
    var qs = [];
    if (params && params.deezerId) qs.push('deezerId=' + encodeURIComponent(params.deezerId));
    if (params && params.q) qs.push('q=' + encodeURIComponent(params.q));
    return this.request('GET', '/api/auth/music-preview?' + qs.join('&'), null, { noStore: true });
  };

  API.searchWalkupYoutube = function (query, durationSec) {
    var url = '/api/auth/youtube-search?q=' + encodeURIComponent(query || '');
    if (durationSec) url += '&duration=' + encodeURIComponent(String(durationSec));
    return this.request('GET', url, null, { noStore: true });
  };

  API.updateUserRole = function (userId, role) {
    return this.request('PUT', '/api/auth/users/' + encodeURIComponent(userId) + '/role', { role: role });
  };

  API.createAdminUser = function (payload) {
    return this.createUser(payload);
  };

  API.updateUserBadges = function (userId, badges) {
    return this.request('PUT', '/api/auth/users/' + encodeURIComponent(userId) + '/badges', badges);
  };

  API.updateUserModerator = function (userId, isModerator) {
    return this.request('PUT', '/api/auth/users/' + encodeURIComponent(userId) + '/moderator', { is_moderator: Boolean(isModerator) });
  };

  API.muteUserModeration = function (userId, muted, reason) {
    return this.request('PUT', '/api/moderation/users/' + encodeURIComponent(userId) + '/mute', {
      muted: Boolean(muted),
      reason: reason || ''
    });
  };

  API.getWaiverStatus = function () {
    return this.request('GET', '/api/waiver/status', null, { noStore: true });
  };

  API.signWaiver = function (payload) {
    return this.request('POST', '/api/waiver/sign', payload || {});
  };

  API.updateUserWaiverStatus = function (userId, waiverStatus) {
    return this.request('PUT', '/api/waiver/checkin/users/' + encodeURIComponent(userId), { waiver_status: waiverStatus });
  };

  API.updateAttendeeWaiverStatus = function (attendeeId, waiverStatus) {
    return this.request('PUT', '/api/waiver/checkin/attendees/' + encodeURIComponent(attendeeId), { waiver_status: waiverStatus });
  };

  API.deleteUser = function (userId, ban, reason) {
    var banVal = ban !== undefined ? ban : false;
    var reasonVal = reason !== undefined ? reason : '';
    return this.request('DELETE', '/api/auth/users/' + encodeURIComponent(userId) + '?ban=' + (banVal ? 'true' : 'false') + '&reason=' + encodeURIComponent(reasonVal));
  };

  API.deleteMyAccount = function (payload) {
    return this.request('DELETE', '/api/auth/me', payload || {});
  };

  API.requestVisitorErasure = function (email) {
    return this.request('POST', '/api/auth/erasure/request', { email: email });
  };

  API.confirmVisitorErasure = function (payload) {
    return this.request('POST', '/api/auth/erasure/confirm', payload || {});
  };

  API.getQuarantinedWaivers = function () {
    return this.request('GET', '/api/waiver/admin/quarantined', null, { noStore: true });
  };

  API.purgeQuarantinedWaivers = function () {
    return this.request('POST', '/api/waiver/admin/quarantined/purge', {});
  };

  API.getBannedEmails = function () {
    return this.request('GET', '/api/auth/banned-emails');
  };

  API.banEmail = function (email, reason) {
    var reasonVal = reason !== undefined ? reason : '';
    return this.request('POST', '/api/auth/banned-emails', { email: email, reason: reasonVal });
  };

  API.unbanEmail = function (id) {
    return this.request('DELETE', '/api/auth/banned-emails/' + encodeURIComponent(id));
  };

  API.getSuppressions = function () {
    return this.request('GET', '/api/admin/suppressions');
  };

  API.clearSuppression = function (email) {
    return this.request('DELETE', '/api/admin/suppressions/' + encodeURIComponent(email));
  };

  API.getSettings = function () {
    return this.request('GET', '/api/settings');
  };

  API.updateSettings = function (settings) {
    return this.request('PUT', '/api/settings', settings);
  };

  API.testAppscript = function (url) {
    return this.request('POST', '/api/settings/test-appscript', { url: url });
  };

  // ==========================================
  // Pacific Date/Time Formatters
  // ==========================================

  API.formatDate = function (isoString) {
    if (!isoString) return '';
    var d = new Date(isoString);
    var locale = (typeof this.getLangMeta === 'function' && this.getLangMeta().locale) ? this.getLangMeta().locale : 'en-US';
    return d.toLocaleDateString(locale, {
      weekday: 'short',
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      timeZone: 'America/Los_Angeles'
    });
  };

  API.formatDateTime = function (isoString) {
    if (!isoString) return '';
    var d = new Date(isoString);
    var locale = (typeof this.getLangMeta === 'function' && this.getLangMeta().locale) ? this.getLangMeta().locale : 'en-US';
    return d.toLocaleString(locale, {
      weekday: 'long',
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
      timeZone: 'America/Los_Angeles',
      timeZoneName: 'short'
    });
  };

  API.isoToPacificLocalInput = function (isoString) {
    if (!isoString) return '';
    var d = new Date(isoString);
    if (isNaN(d.getTime())) return '';
    var parts = new Intl.DateTimeFormat('en-US', /** @type {any} */ ({
      timeZone: 'America/Los_Angeles',
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit'
    })).formatToParts(d);
    var get = function (t) {
      var found = parts.find(function (p) { return p.type === t; });
      return (found && found.value) ? found.value : '00';
    };
    return get('year') + '-' + get('month') + '-' + get('day') + 'T' + get('hour') + ':' + get('minute');
  };

  API.localToPacificIso = function (dateString, timeString) {
    if (!dateString) return '';
    var defaultTime = timeString !== undefined ? timeString : '12:00';
    var splitDate = dateString.includes('T') ? dateString.split('T') : [dateString, defaultTime];
    var datePart = splitDate[0];
    var timePart = splitDate[1];
    var dateNums = datePart.split('-').map(Number);
    var year = dateNums[0];
    var month = dateNums[1];
    var day = dateNums[2];
    var timeNums = (timePart || '12:00').split(':').map(Number);
    var hour = timeNums[0];
    var min = timeNums[1];
    var d = new Date(Date.UTC(year, month - 1, day, hour + 7, min || 0));
    var parts = new Intl.DateTimeFormat('en-US', /** @type {any} */ ({
      timeZone: 'America/Los_Angeles',
      hourCycle: 'h23',
      year: 'numeric', month: 'numeric', day: 'numeric',
      hour: 'numeric', minute: 'numeric'
    })).formatToParts(d);
    var hourPart = parts.find(function (p) { return p.type === 'hour'; });
    var pHour = Number(hourPart ? hourPart.value : hour);
    var diffHours = hour - pHour;
    d = new Date(d.getTime() + diffHours * 3600000);
    return d.toISOString();
  };

  API.getNextSundayNoonPacificIso = function () {
    var now = new Date();
    var laFormatter = new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/Los_Angeles',
      year: 'numeric', month: '2-digit', day: '2-digit', weekday: 'short'
    });
    var weekdayPart = laFormatter.formatToParts(now).find(function (p) { return p.type === 'weekday'; });
    var dayName = weekdayPart ? weekdayPart.value : '';
    var daysMap = { 'Sun': 0, 'Mon': 1, 'Tue': 2, 'Wed': 3, 'Thu': 4, 'Fri': 5, 'Sat': 6 };
    var currentDay = (daysMap[dayName] !== undefined) ? daysMap[dayName] : now.getDay();
    var daysUntilSunday = 7 - currentDay;
    if (daysUntilSunday === 7) {
      var currentHour = Number(new Intl.DateTimeFormat('en-US', /** @type {any} */ ({ timeZone: 'America/Los_Angeles', hourCycle: 'h23', hour: 'numeric' })).format(now));
      if (currentHour < 12) daysUntilSunday = 0;
    }
    var targetDate = new Date(now.getTime() + daysUntilSunday * 86400000);
    var parts = new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/Los_Angeles',
      year: 'numeric', month: '2-digit', day: '2-digit'
    }).formatToParts(targetDate);
    var yPart = parts.find(function (p) { return p.type === 'year'; });
    var mPart = parts.find(function (p) { return p.type === 'month'; });
    var dPart = parts.find(function (p) { return p.type === 'day'; });
    var yyyy = yPart ? yPart.value : '2026';
    var mm = mPart ? mPart.value : '01';
    var dd = dPart ? dPart.value : '01';
    return this.localToPacificIso(yyyy + '-' + mm + '-' + dd, '12:00');
  };

})();
