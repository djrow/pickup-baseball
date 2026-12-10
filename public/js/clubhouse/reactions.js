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
 * @fileoverview Pickup Baseball Clubhouse — Reaction Emoji Catalog, Popover & Stream Delegation.
 * Vanilla ES6 (no bundler, no optional chaining/nullish coalescing).
 */

(function () {
  'use strict';
  var root = typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this);
  if (!root) return;
  var Store = root.ClubhouseStore = root.ClubhouseStore || /** @type {any} */ ({ state: {} });
  /** @type {any} */
  var UI = Store._ui = Store._ui || {};
  var uiState = UI.uiState = UI.uiState || {};

  var el = UI.el;
  var escapeHtml = UI.escapeHtml;
  var DEFAULT_EMOJIS = ['👍', '⚾', '🔥', '😂', '❤️', '🙌'];
  var EMOJI_CATALOG = [
    {
      id: 'baseball',
      label: 'Baseball',
      icon: '⚾',
      emojis: [
        { e: '⚾', k: 'baseball ball' },
        { e: '🥎', k: 'softball' },
        { e: '🏟️', k: 'stadium field' },
        { e: '🧢', k: 'cap hat' },
        { e: '🧤', k: 'glove mitt' },
        { e: '🏆', k: 'trophy win' },
        { e: '🥇', k: 'gold medal first' },
        { e: '🎯', k: 'target bullseye' },
        { e: '💪', k: 'strong muscle' },
        { e: '🏃', k: 'run sprint' },
        { e: '🔥', k: 'fire hot lit' },
        { e: '⚡', k: 'lightning fast zap' },
        { e: '☀️', k: 'sun sunny' },
        { e: '🌧️', k: 'rain rainout weather' },
        { e: '🌭', k: 'hotdog snack' },
        { e: '🍺', k: 'beer cold' }
      ]
    },
    {
      id: 'reactions',
      label: 'Reactions',
      icon: '👍',
      emojis: [
        { e: '👍', k: 'thumbs up yes like' },
        { e: '👎', k: 'thumbs down no' },
        { e: '🙌', k: 'hands celebrate hooray' },
        { e: '👏', k: 'clap applause' },
        { e: '🤝', k: 'handshake deal' },
        { e: '🙏', k: 'pray thanks please' },
        { e: '👌', k: 'ok nice' },
        { e: '✌️', k: 'peace victory' },
        { e: '🤞', k: 'crossed fingers luck' },
        { e: '🫡', k: 'salute respect' },
        { e: '🫶', k: 'heart hands love' },
        { e: '💯', k: '100 hundred perfect' },
        { e: '✅', k: 'check done yes' },
        { e: '❌', k: 'cross no cancel' },
        { e: '👀', k: 'eyes look watching' },
        { e: '🎉', k: 'party congrats' }
      ]
    },
    {
      id: 'faces',
      label: 'Faces',
      icon: '😂',
      emojis: [
        { e: '😂', k: 'laugh tears lol' },
        { e: '🤣', k: 'rofl rolling laugh' },
        { e: '😄', k: 'smile happy' },
        { e: '😁', k: 'grin beam' },
        { e: '😊', k: 'blush warm' },
        { e: '😎', k: 'cool sunglasses' },
        { e: '🥳', k: 'party celebrate' },
        { e: '🤩', k: 'star struck amazed' },
        { e: '😮', k: 'wow surprised' },
        { e: '🤯', k: 'mind blown shocked' },
        { e: '😅', k: 'sweat whew' },
        { e: '😬', k: 'grimace awkward' },
        { e: '😢', k: 'sad cry' },
        { e: '😤', k: 'huff determined' },
        { e: '🤔', k: 'thinking hmm' },
        { e: '😴', k: 'sleepy tired' }
      ]
    },
    {
      id: 'vibes',
      label: 'Hearts & Vibes',
      icon: '❤️',
      emojis: [
        { e: '❤️', k: 'red heart love' },
        { e: '🧡', k: 'orange heart giants' },
        { e: '💛', k: 'yellow heart gold' },
        { e: '💚', k: 'green heart oakland' },
        { e: '💙', k: 'blue heart' },
        { e: '💜', k: 'purple heart' },
        { e: '⭐', k: 'star' },
        { e: '✨', k: 'sparkles shine' },
        { e: '🚀', k: 'rocket launch' },
        { e: '🎵', k: 'music walkup song' },
        { e: '📣', k: 'megaphone announce' },
        { e: '🍻', k: 'cheers drinks' },
        { e: '🍕', k: 'pizza food' },
        { e: '🌮', k: 'taco food' },
        { e: '🍿', k: 'popcorn watch' },
        { e: '🐶', k: 'dog rally' }
      ]
    }
  ];
  var rxPopoverTriggerEl = null;
  var rxGlobalListenersBound = false;
  var renderMessageStream = function (o) { return UI.renderMessageStream(o); };
  var handlePeerActionError = function (e, m) { return UI.handlePeerActionError(e, m); };
  var openThreadDrawer = function (id) { return UI.openThreadDrawer(id); };
  var loadThreadReplies = function (id) { return UI.loadThreadReplies(id); };
  var attachMentionAutocomplete = function (i) { return UI.attachMentionAutocomplete(i); };
  var closeMentionMenu = function () { return UI.closeMentionMenu(); };
  var promoteAttachmentToGallery = function (id, t) { return UI.promoteAttachmentToGallery(id, t); };

  function getAllCatalogEmojis() {
    /** @type {Record<string, { e: string, k: string }>} */
    var byEmoji = {};
    for (var c = 0; c < EMOJI_CATALOG.length; c++) {
      var catList = EMOJI_CATALOG[c].emojis || [];
      for (var i = 0; i < catList.length; i++) {
        if (!byEmoji[catList[i].e]) {
          byEmoji[catList[i].e] = catList[i];
        }
      }
    }
    /** @type {Array<{ e: string, k: string }>} */
    var ordered = [];
    /** @type {Record<string, boolean>} */
    var seen = {};
    for (var d = 0; d < DEFAULT_EMOJIS.length; d++) {
      var defEm = DEFAULT_EMOJIS[d];
      if (!seen[defEm]) {
        seen[defEm] = true;
        ordered.push(byEmoji[defEm] || { e: defEm, k: defEm });
      }
    }
    for (var c2 = 0; c2 < EMOJI_CATALOG.length; c2++) {
      var list2 = EMOJI_CATALOG[c2].emojis || [];
      for (var j = 0; j < list2.length; j++) {
        if (!seen[list2[j].e]) {
          seen[list2[j].e] = true;
          ordered.push(list2[j]);
        }
      }
    }
    return ordered;
  }

  function getMessageMyReactionsMap(msgId) {
    /** @type {Record<string, boolean>} */
    var mine = {};
    var myUid = Store.state && Store.state.user ? Number(Store.state.user.id) : 0;
    if (!myUid) return mine;
    var chId = Number(uiState.activeChannelId);
    var msgs = (Store.state && Store.state.messagesByChannel && Store.state.messagesByChannel[chId]) || [];
    for (var i = 0; i < msgs.length; i++) {
      if (Number(msgs[i].id) === Number(msgId)) {
        var rxList = Array.isArray(msgs[i].reactions) ? msgs[i].reactions : [];
        for (var j = 0; j < rxList.length; j++) {
          if (rxList[j] && rxList[j].emoji && Number(rxList[j].user_id) === myUid) {
            mine[rxList[j].emoji] = true;
          }
        }
        break;
      }
    }
    return mine;
  }

  function resetReactionToggleStates() {
    if (typeof document === 'undefined') return;
    var openToggles = document.querySelectorAll('.ch-rx-toggle.open, .ch-rx-toggle[aria-expanded="true"]');
    for (var i = 0; i < openToggles.length; i++) {
      openToggles[i].classList.remove('open');
      openToggles[i].setAttribute('aria-expanded', 'false');
    }
    var openCards = document.querySelectorAll('.ch-msg-card.rx-open');
    for (var c = 0; c < openCards.length; c++) {
      openCards[c].classList.remove('rx-open');
    }
  }

  function closeReactionDrawer(restoreFocus) {
    uiState.rxDrawerMsgId = null;
    var pop = el('ch-rx-popover');
    if (pop) {
      pop.classList.remove('open');
      pop.classList.add('hidden');
    }
    resetReactionToggleStates();
    var prevTrigger = rxPopoverTriggerEl;
    rxPopoverTriggerEl = null;
    if (restoreFocus && prevTrigger && typeof document !== 'undefined' && document.body && document.body.contains(prevTrigger)) {
      try { prevTrigger.focus(); } catch (e) { /* ignore */ }
    }
  }

  function renderReactionPopoverContent() {
    var tabsEl = el('ch-rx-tabs');
    var gridEl = el('ch-rx-grid');
    if (!tabsEl || !gridEl) return;

    var activeCat = uiState.rxCategory || 'all';
    var q = String(uiState.rxSearch || '').trim().toLowerCase();

    var tabsHtml = '<button type="button" class="ch-rx-tab' + (activeCat === 'all' ? ' active' : '') + '" data-rx-cat="all" role="tab" aria-selected="' + (activeCat === 'all' ? 'true' : 'false') + '">All</button>';
    for (var c = 0; c < EMOJI_CATALOG.length; c++) {
      var cat = EMOJI_CATALOG[c];
      var isSel = activeCat === cat.id;
      tabsHtml += '<button type="button" class="ch-rx-tab' + (isSel ? ' active' : '') + '" data-rx-cat="' + escapeHtml(cat.id) + '" role="tab" aria-selected="' + (isSel ? 'true' : 'false') + '" title="' + escapeHtml(cat.label) + '">' + escapeHtml(cat.icon + ' ' + cat.label) + '</button>';
    }
    tabsEl.innerHTML = tabsHtml;

    var sourceItems = [];
    if (q || activeCat === 'all') {
      sourceItems = getAllCatalogEmojis();
    } else {
      for (var c2 = 0; c2 < EMOJI_CATALOG.length; c2++) {
        if (EMOJI_CATALOG[c2].id === activeCat) {
          sourceItems = EMOJI_CATALOG[c2].emojis || [];
          break;
        }
      }
    }

    var filtered = [];
    for (var i = 0; i < sourceItems.length; i++) {
      var item = sourceItems[i];
      if (!q || item.e.indexOf(q) !== -1 || item.k.toLowerCase().indexOf(q) !== -1) {
        filtered.push(item);
      }
    }

    if (filtered.length === 0) {
      gridEl.innerHTML = '<div class="ch-rx-empty">No matching emoji</div>';
      return;
    }

    var mineMap = getMessageMyReactionsMap(uiState.rxDrawerMsgId);
    var gridHtml = '';
    for (var j = 0; j < filtered.length; j++) {
      var em = filtered[j];
      var isMine = Boolean(mineMap[em.e]);
      gridHtml += '<button type="button" class="ch-rx-choice' + (isMine ? ' active' : '') + '" data-rx-pick="' + escapeHtml(em.e) + '" aria-pressed="' + (isMine ? 'true' : 'false') + '" title="' + escapeHtml(em.k) + '" aria-label="React with ' + escapeHtml(em.e) + '">' + escapeHtml(em.e) + '</button>';
    }
    gridEl.innerHTML = gridHtml;
  }

  function positionReactionPopover(pop, triggerBtn) {
    if (!pop || !triggerBtn || typeof triggerBtn.getBoundingClientRect !== 'function') return;
    var rect = triggerBtn.getBoundingClientRect();
    var popW = pop.offsetWidth || 304;
    var popH = pop.offsetHeight || 280;
    var vw = typeof window !== 'undefined' && window.innerWidth ? window.innerWidth : 1024;
    var vh = typeof window !== 'undefined' && window.innerHeight ? window.innerHeight : 768;
    var isRtl = typeof document !== 'undefined' && document.documentElement && document.documentElement.getAttribute('dir') === 'rtl';

    var left = isRtl ? rect.left : (rect.right - popW);
    left = Math.max(8, Math.min(left, Math.max(8, vw - popW - 8)));

    var top = rect.bottom + 6;
    if (top + popH > vh - 8) {
      top = rect.top - popH - 6;
    }
    top = Math.max(8, Math.min(top, Math.max(8, vh - popH - 8)));

    pop.style.left = Math.round(left) + 'px';
    pop.style.top = Math.round(top) + 'px';
  }

  function ensureReactionPopover() {
    if (typeof document === 'undefined' || !document.body) return null;
    var existing = document.getElementById('ch-rx-popover');
    if (existing) return existing;

    var pop = document.createElement('div');
    pop.id = 'ch-rx-popover';
    pop.className = 'ch-rx-popover hidden';
    pop.setAttribute('role', 'dialog');
    pop.setAttribute('aria-label', 'Choose a reaction');
    pop.innerHTML = '' +
      '<div class="ch-rx-popover-head">' +
      '<input type="search" id="ch-rx-search" class="ch-rx-search" placeholder="Search emoji..." aria-label="Search emoji" autocomplete="off" />' +
      '<button type="button" id="ch-rx-close" class="ch-icon-btn ch-rx-close" aria-label="Close emoji drawer">✕</button>' +
      '</div>' +
      '<div id="ch-rx-tabs" class="ch-rx-tabs" role="tablist" aria-label="Emoji categories"></div>' +
      '<div id="ch-rx-grid" class="ch-rx-grid" role="group" aria-label="Emoji reactions"></div>';
    document.body.appendChild(pop);

    pop.addEventListener('click', function (ev) {
      var targetEl = /** @type {Element | null} */ (ev.target);
      var btn = targetEl && typeof targetEl.closest === 'function' ? targetEl.closest('button') : null;
      if (!btn || !pop.contains(btn)) return;

      if (btn.id === 'ch-rx-close') {
        closeReactionDrawer(true);
      } else if (btn.hasAttribute('data-rx-cat')) {
        uiState.rxCategory = btn.getAttribute('data-rx-cat') || 'all';
        renderReactionPopoverContent();
      } else if (btn.hasAttribute('data-rx-pick')) {
        var emoji = btn.getAttribute('data-rx-pick') || '';
        var mId = Number(uiState.rxDrawerMsgId);
        closeReactionDrawer(false);
        if (mId && emoji) {
          Store.toggleReaction(mId, emoji).then(function () {
            renderMessageStream({ preserveScroll: true });
          }).catch(function (err) {
            handlePeerActionError(err, 'Failed to toggle reaction.');
          });
        }
      }
    });

    var searchEl = el('ch-rx-search');
    if (searchEl) {
      searchEl.addEventListener('input', function () {
        uiState.rxSearch = this.value;
        renderReactionPopoverContent();
      });
    }

    if (!rxGlobalListenersBound) {
      rxGlobalListenersBound = true;
      document.addEventListener('click', function (ev) {
        if (!uiState.rxDrawerMsgId) return;
        var popNode = el('ch-rx-popover');
        var tNode = /** @type {Node | null} */ (ev.target);
        var tEl = /** @type {Element | null} */ (ev.target);
        if (popNode && tNode && popNode.contains(tNode)) return;
        if (tEl && typeof tEl.closest === 'function' && tEl.closest('[data-rx-toggle]')) return;
        closeReactionDrawer(false);
      });
      document.addEventListener('keydown', function (ev) {
        if (ev.key === 'Escape' && uiState.rxDrawerMsgId) {
          closeReactionDrawer(true);
        }
      });
      if (typeof window !== 'undefined') {
        window.addEventListener('resize', function () {
          if (uiState.rxDrawerMsgId) {
            closeReactionDrawer(false);
          }
        });
      }
    }

    return pop;
  }

  function openReactionDrawer(msgId, triggerBtn) {
    if (String(uiState.rxDrawerMsgId || '') === String(msgId)) {
      closeReactionDrawer(true);
      return;
    }
    resetReactionToggleStates();
    uiState.rxDrawerMsgId = String(msgId);
    uiState.rxCategory = 'all';
    uiState.rxSearch = '';
    rxPopoverTriggerEl = /** @type {HTMLElement | null} */ (triggerBtn || null);

    if (triggerBtn) {
      triggerBtn.setAttribute('aria-expanded', 'true');
      triggerBtn.classList.add('open');
      var triggerCard = typeof triggerBtn.closest === 'function' ? triggerBtn.closest('.ch-msg-card') : null;
      if (triggerCard) {
        triggerCard.classList.add('rx-open');
      }
    }
    if (typeof document !== 'undefined') {
      var actionOpenCards = document.querySelectorAll('.ch-msg-card.actions-open');
      for (var ao = 0; ao < actionOpenCards.length; ao++) {
        actionOpenCards[ao].classList.remove('actions-open');
      }
    }

    var pop = ensureReactionPopover();
    if (!pop) return;
    var searchEl = el('ch-rx-search');
    if (searchEl) searchEl.value = '';
    renderReactionPopoverContent();
    pop.classList.remove('hidden');
    pop.classList.remove('open');
    positionReactionPopover(pop, triggerBtn);
    pop.getBoundingClientRect();
    pop.classList.add('open');
    if (searchEl && typeof searchEl.focus === 'function') {
      try { searchEl.focus({ preventScroll: true }); } catch (e) { /* ignore */ }
    }
  }

  function clearOpenMessageActionBars(streamEl, exceptCard) {
    if (!streamEl) return;
    var openCards = streamEl.querySelectorAll('.ch-msg-card.actions-open');
    for (var i = 0; i < openCards.length; i++) {
      if (exceptCard && openCards[i] === exceptCard) continue;
      openCards[i].classList.remove('actions-open');
    }
  }

  function bindMessageStreamDelegation(streamEl) {
    if (!streamEl || streamEl._delegatedClickBound) return;
    streamEl._delegatedClickBound = true;
    streamEl.addEventListener('scroll', function () {
      if (uiState.rxDrawerMsgId) {
        closeReactionDrawer(false);
      }
    });
    streamEl.addEventListener('click', function (e) {
      var rawTarget = /** @type {Element | null} */ (e.target);
      var target = rawTarget && typeof rawTarget.closest === 'function' ? rawTarget.closest('button') : null;
      if (!target || !streamEl.contains(target)) {
        var isTouch = typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(hover: none), (pointer: coarse)').matches;
        if (isTouch && rawTarget && typeof rawTarget.closest === 'function') {
          if (rawTarget.closest('a, input, textarea, select, video, audio, summary')) return;
          var tappedCard = rawTarget.closest('.ch-msg-card');
          if (tappedCard && streamEl.contains(tappedCard) && tappedCard.querySelector('.ch-msg-actions')) {
            var willOpen = !tappedCard.classList.contains('actions-open');
            clearOpenMessageActionBars(streamEl, willOpen ? tappedCard : null);
            if (willOpen) {
              tappedCard.classList.add('actions-open');
            } else {
              tappedCard.classList.remove('actions-open');
            }
          } else {
            clearOpenMessageActionBars(streamEl, null);
          }
        }
        return;
      }

      if (!target.hasAttribute('data-rx-toggle') && typeof target.closest === 'function' && target.closest('.ch-msg-actions')) {
        clearOpenMessageActionBars(streamEl, null);
      }

      if (target.hasAttribute('data-rx-toggle')) {
        openReactionDrawer(target.getAttribute('data-rx-toggle'), /** @type {HTMLElement} */ (target));
      } else if (target.hasAttribute('data-rx-msg')) {
        var mId = Number(target.getAttribute('data-rx-msg'));
        var emoji = target.getAttribute('data-rx-emoji') || '';
        Store.toggleReaction(mId, emoji).then(function () {
          renderMessageStream({ preserveScroll: true });
        }).catch(function (err) {
          handlePeerActionError(err, 'Failed to toggle reaction.');
        });
      } else if (target.hasAttribute('data-thread-msg')) {
        openThreadDrawer(Number(target.getAttribute('data-thread-msg')));
      } else if (target.hasAttribute('data-edit-msg')) {
        var editId = Number(target.getAttribute('data-edit-msg'));
        var allMsgs = Store.state.messagesByChannel[Number(uiState.activeChannelId)] || [];
        var targetMsg = null;
        for (var k = 0; k < allMsgs.length; k++) {
          if (Number(allMsgs[k].id) === editId) {
            targetMsg = allMsgs[k];
            break;
          }
        }
        var currentText = targetMsg ? (targetMsg.decrypted_content || targetMsg.content || '') : '';
        if (typeof window !== 'undefined' && window.PBFDialog) {
          var editPromise = window.PBFDialog.prompt('Edit message:', currentText, { title: '✏️ Edit Message', multiline: true });
          var editInput = document.querySelector('.pbf-dialog-backdrop .pbf-dialog-input');
          if (editInput) {
            attachMentionAutocomplete(/** @type {HTMLTextAreaElement} */ (editInput));
          }
          editPromise.then(function (nextText) {
            closeMentionMenu();
            if (nextText !== null && nextText.trim() && nextText.trim() !== currentText) {
              Store.editMessage(editId, nextText.trim(), Number(uiState.activeChannelId)).then(function () {
                renderMessageStream(null);
              }).catch(function (err) {
                handlePeerActionError(err, 'Failed to edit message.');
              });
            }
          });
        }
      } else if (target.hasAttribute('data-delete-msg')) {
        Store.deleteMessage(Number(target.getAttribute('data-delete-msg'))).then(function () {
          renderMessageStream(null);
        });
      } else if (target.hasAttribute('data-promote-id')) {
        promoteAttachmentToGallery(
          target.getAttribute('data-promote-id'),
          target.getAttribute('data-promote-name') || 'Clubhouse Highlight'
        );
      } else if (target.hasAttribute('data-hide-msg')) {
        var hideId = Number(target.getAttribute('data-hide-msg'));
        UI.openReasonModal({
          title: '🙈 Hide Message',
          desc: 'The message content will be replaced with a moderator notice showing your stated reason.',
          submitLabel: 'Hide Message',
          onConfirm: function (reason) {
            return Store.hideMessage(hideId, reason).then(function () {
              renderMessageStream(null);
            });
          }
        }, target);
      } else if (target.hasAttribute('data-unhide-msg')) {
        Store.unhideMessage(Number(target.getAttribute('data-unhide-msg'))).then(function () {
          renderMessageStream(null);
        });
      } else if (target.hasAttribute('data-report-msg')) {
        var repId = Number(target.getAttribute('data-report-msg'));
        var authorName = target.getAttribute('data-report-author') || 'player';
        UI.openReasonModal({
          title: '🚩 Report Message',
          desc: 'Report this message by ' + authorName + ' to Clubhouse Moderators. Please state a clear reason.',
          submitLabel: 'Submit Report',
          onConfirm: function (reason) {
            return Store.submitReport({
              target_type: 'message',
              target_message_id: repId,
              reason: reason
            });
          }
        }, target);
      } else if (target.hasAttribute('data-mod-mute-uid')) {
        var muteUid = Number(target.getAttribute('data-mod-mute-uid'));
        var uname = target.getAttribute('data-mod-mute-name') || 'Player';
        UI.openReasonModal({
          title: '🔇 Blanket-Mute ' + uname,
          desc: 'Mutes ' + uname + ' across all Clubhouse chat and voice rooms. They can still RSVP and attend Sunday games.',
          submitLabel: 'Mute User',
          onConfirm: function (reason) {
            return Store.setUserGlobalMute(muteUid, true, reason).then(function () {
              if (uiState.activeThreadRoot) loadThreadReplies(uiState.activeThreadRoot.id);
              if (typeof UI.loadModerationPanel === 'function') UI.loadModerationPanel();
            });
          }
        }, target);
      } else if (target.hasAttribute('data-reveal-muted-msg')) {
        uiState.revealedMutedMsgIds[Number(target.getAttribute('data-reveal-muted-msg'))] = true;
        renderMessageStream(null);
      } else if (target.hasAttribute('data-unmute-user')) {
        Store.unmuteUserPersonal(Number(target.getAttribute('data-unmute-user'))).then(function () {
          renderMessageStream(null);
          if (typeof UI.renderMembersDirectory === 'function') UI.renderMembersDirectory();
        });
      } else if (target.hasAttribute('data-reveal-blocked-msg')) {
        uiState.revealedBlockedMsgIds[Number(target.getAttribute('data-reveal-blocked-msg'))] = true;
        renderMessageStream(null);
      } else if (target.hasAttribute('data-unblock-peer')) {
        if (typeof UI.confirmAndTogglePeerBlock === 'function') {
          UI.confirmAndTogglePeerBlock(
            Number(target.getAttribute('data-unblock-peer')),
            target.getAttribute('data-unblock-peer-name') || 'Member'
          );
        }
      } else if (target.hasAttribute('data-peer-block-uid')) {
        if (typeof UI.confirmAndTogglePeerBlock === 'function') {
          UI.confirmAndTogglePeerBlock(
            Number(target.getAttribute('data-peer-block-uid')),
            target.getAttribute('data-peer-block-name') || 'Member'
          );
        }
      }
    });
  }


  UI.getAllCatalogEmojis = getAllCatalogEmojis;
  UI.getMessageMyReactionsMap = getMessageMyReactionsMap;
  UI.resetReactionToggleStates = resetReactionToggleStates;
  UI.closeReactionDrawer = closeReactionDrawer;
  UI.openReactionDrawer = openReactionDrawer;
  UI.clearOpenMessageActionBars = clearOpenMessageActionBars;
  UI.bindMessageStreamDelegation = bindMessageStreamDelegation;
})();
