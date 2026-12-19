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
 * Shared ambient facade declarations for zero-build browser scripts in `public/js/`.
 *
 * `tsconfig.client.json` uses `"moduleDetection": "force"` so each script is
 * isolated without top-level symbol collisions while sharing these global
 * facades and `window.*` contracts.
 */

declare const module: {
  exports: any;
};

declare const require: {
  (id: string): any;
  resolve(id: string): string;
  cache?: Record<string, any>;
};

interface PBFUser {
  id: number;
  name: string;
  email?: string;
  role?: string;
  isAdmin?: boolean;
  is_admin?: boolean | number;
  isOrganizer?: boolean;
  canManageEvents?: boolean;
  isModerator?: boolean;
  is_moderator?: boolean | number;
  isMuted?: boolean;
  is_muted?: boolean | number;
  clubhouseOptedIn?: boolean;
  clubhouse_opted_in?: boolean | number;
  rosterVisibility?: boolean;
  roster_visibility?: boolean | number;
  profileSharing?: boolean;
  profile_sharing?: boolean | number;
  notifyRsvpConfirm?: boolean;
  notify_rsvp_confirm?: boolean | number;
  notifyRainouts?: boolean;
  notify_rainouts?: boolean | number;
  notifyEventReminders?: boolean;
  notify_event_reminders?: boolean | number;
  notifyCommunityUpdates?: boolean;
  notify_community_updates?: boolean | number;
  avatarUrl?: string;
  bio?: string;
  badges?: string[];
  waiverSigned?: boolean;
  waiverStatus?: string;
  [key: string]: any;
}

interface PBFEvent {
  id: number;
  title: string;
  location?: string;
  description?: string;
  event_date: string;
  max_players?: number | null;
  status?: string;
  is_rainout?: boolean | number;
  invite_only?: boolean | number;
  [key: string]: any;
}

interface PBFApiRequestOptions {
  noStore?: boolean;
  throwOnError?: boolean;
  errorMsg?: string;
  headers?: Record<string, string>;
  invalidateKeys?: string[];
  invalidateOnSuccess?: boolean;
  [key: string]: any;
}

interface PBFDialogAlertOptions {
  title?: string;
  confirmLabel?: string;
  okLabel?: string;
  danger?: boolean;
  [key: string]: any;
}

interface PBFDialogFormField {
  name: string;
  label?: string;
  type?: string;
  placeholder?: string;
  value?: string | number;
  checked?: boolean;
  required?: boolean;
  options?: Array<{ value: string; label: string }>;
  [key: string]: any;
}

interface PBFDialogFormOptions extends PBFDialogAlertOptions {
  cancelLabel?: string;
  checkboxLabel?: string;
  defaultChecked?: boolean;
  defaultValue?: string;
  placeholder?: string;
  fields?: PBFDialogFormField[];
}

interface PBFDialogFacade {
  toast(message: string, typeOrOptions?: string | Record<string, any>): void;
  alert(message: string, options?: PBFDialogAlertOptions): Promise<void>;
  confirm(message: string, options?: PBFDialogFormOptions): Promise<boolean>;
  confirmWithCheckbox(
    message: string,
    checkboxLabelOrOptions?: string | PBFDialogFormOptions,
    options?: PBFDialogFormOptions
  ): Promise<{ confirmed: boolean; checked: boolean }>;
  prompt(message: string, defaultValueOrOptions?: string | PBFDialogFormOptions, options?: PBFDialogFormOptions): Promise<string | null>;
  form(
    titleOrMessage: string,
    fieldsOrOptions: PBFDialogFormField[] | PBFDialogFormOptions,
    options?: PBFDialogFormOptions
  ): Promise<Record<string, any> | null>;
  trapFocus?(containerEl: Element, opts?: Record<string, any>): { release(): void; update(): void };
}

interface PBFAdminUIFacade {
  state: Record<string, any>;
  cloneList(arr: any[]): any[];
  isAdminCertifiedShiftsEnabled(): boolean;
  applyAdminFeatureFlags(): void;
  applyRoleUI(user: PBFUser | null): void;
  showAlert(msg: string, isError?: boolean): void;
  initAdmin(): Promise<void>;
  loadDefaultDuties(): Promise<void>;
  setDefaultDateTime(): void;
  readEditableTaskRows(containerId: string): any[];
  renderEditableTaskRows(containerId: string, list: any[], removeKind: string, emptyHtml: string): void;
  renderTaskBuilder(): void;
  renderDefaultTemplateList(): void;
  removeTaskBuilderRow(index: number): void;
  removeTemplateRow(index: number): void;
  setupTaskBuilder(): void;
  setupDefaultTemplateEditor(): void;
  saveDefaultsToBackend(dutiesToSave: any[]): Promise<void>;
  setupQuickSundayButton(): void;
  loadCandidateMembers(): Promise<void>;
  renderCandidateMembers(members: any[]): void;
  updateSelectedMembersCount(): void;
  setupCreateForm(): void;
  setupAdminEventSearch(): void;
  renderAdminEventCardHtml(ev: any): string;
  renderAdminEventsList(query?: string): void;
  loadAdminEvents(): Promise<void>;
  toggleAdminWeatherPanel(eventId: number): Promise<void>;
  toggleQuickTurnout(eventId: number): void;
  saveAdminQuickTurnout(e: Event, eventId: number): Promise<void>;
  toggleEditEventPanel(eventId: number): void;
  saveEditedEvent(eventId: number): Promise<void>;
  toggleTaskManager(eventId: number): Promise<void>;
  renderTaskManagerContent(eventId: number): Promise<void>;
  addDutyToEvent(eventId: number): Promise<void>;
  editDutyInline(eventId: number, dutyId: number, encodedTitle: string, encodedDesc: string, slots: number, grantsCoordinator: boolean, requiredBadge: string): Promise<void>;
  deleteDutyInline(eventId: number, dutyId: number): Promise<void>;
  sendReminders(eventId: number): Promise<void>;
  deleteEvent(eventId: number): Promise<void>;
  setupAdminBackupButton?(): void;
  setupAdminSetupHealthCard?(): Promise<void>;
  setupAdminUserManagement?(user: PBFUser): Promise<void>;
  setupAdminSecurity?(): Promise<void>;
  setupCommunityHighlightsAdmin?(): void;
  setupMediaCarouselsAdmin?(): Promise<void>;
  updateAdminPostEventDropdown?(events: any[]): void;
  [key: string]: any;
}

interface ClubhouseUIFacade {
  uiState: Record<string, any>;
  loadUpcomingEventCard(): void;
  renderUpcomingEventCard(data: any): void;
  renderMembersDirectory(): void;
  confirmAndTogglePeerBlock(targetUserId: number | string, targetUserName?: string): Promise<boolean>;
  openOrCreateDmWithUser(targetUserId: number | string, targetUserName?: string): Promise<any>;
  handleJoinVoiceLounge(channelId: number | string): Promise<any>;
  renderVoiceVideoTiles(): void;
  isClubhouseTurnConfigured(): boolean;
  syncPrivacyRelayToggleUi(): void;
  [key: string]: any;
}

interface PBFAPIError extends Error {
  status?: number;
  data?: any;
  code?: string;
  requestId?: string;
}

interface PBFApiFacade {
  CLIENT_VERSION: string;
  APP_VERSION?: string;
  currentUser?: PBFUser | null;
  SUPPORTED_LANGUAGES: Array<{ code: string; label: string; dir?: string; [key: string]: any }>;
  COLOR_THEMES: Array<{ id: string; label: string; [key: string]: any }>;
  i18nCache: Record<string, Record<string, string>>;
  getLang(): string;
  getLangMeta(code?: string): Record<string, any>;
  t(key: string, fallbackOrVars?: string | Record<string, any>, maybeVars?: Record<string, any>): string;
  translatePhrase(text: string): string;
  translateEventTitle(ev: PBFEvent | Record<string, any>): string;
  loadLangDict(lang: string): Promise<Record<string, string>>;
  setLang(lang: string): Promise<void>;
  applyTranslations(root?: Document | Element): void;
  initI18n(): Promise<void>;
  loadSurfaceDict?(surface: string): Promise<any>;
  activeSurfaces?: string[];
  getThemeMode(): string;
  getEffectiveTheme(): string;
  getTheme(): string;
  getColorTheme(): string;
  updateThemeColorMeta(): void;
  applyColorTheme(colorThemeId: string): void;
  setColorTheme(themeId: string): void;
  applyTheme(theme: string): void;
  setThemeMode(mode: string): void;
  _dispatchThemeChange(): void;
  toggleTheme(): void;
  initTheme(): void;
  updateThemePickersUi(rootEl?: Element | Document): void;
  populateThemePicker(containerEl: Element): void;
  updateFooterThemeUi(): void;
  renderFooter(): void;
  initFooterThemePicker(): void;
  checkResponseVersion(res: Response): void;
  checkForUpdates(): Promise<void>;
  initAppUpdater(): void;
  setUpdateAvailableUi(btn: HTMLElement | null, statusEl: HTMLElement | null, newVersion: string): void;
  triggerAppUpdate(btn: HTMLElement | null, statusEl: HTMLElement | null, waitingWorker?: ServiceWorker | null): Promise<void>;
  getCachedUser(): PBFUser | null;
  setCachedUser(user: PBFUser | null): void;
  clearClubhouseIndexedDb(): Promise<void>;
  clearDataCaches(skipIndexedDb?: boolean): Promise<void>;
  recordDiagnostic(entry: Record<string, any>): void;
  clearDiagnostics(): void;
  formatDiagnosticsText?(extraDiagnostic?: any): string;
  request(method: string, url: string, body?: any, opts?: PBFApiRequestOptions): Promise<any>;
  getPublicConfig(forceRefresh?: boolean): Promise<Record<string, any>>;
  isFeatureEnabled(flagKey: string, configOverride?: Record<string, any> | null): boolean;
  getMe(): Promise<PBFUser | null>;
  regenerateCalendarToken(): Promise<any>;
  logout(): Promise<void>;
  exportMyData(): Promise<any>;
  deleteMyAccount(payload: Record<string, any>): Promise<any>;
  requestVisitorErasure(email: string): Promise<any>;
  confirmVisitorErasure(payload: Record<string, any>): Promise<any>;
  getPosts(): Promise<any>;
  createPost(payload: Record<string, any>): Promise<any>;
  deletePost(id: number | string): Promise<any>;
  getMedia(params?: Record<string, any>): Promise<any>;
  submitMedia(payload: Record<string, any>): Promise<any>;
  approveMedia(id: number | string): Promise<any>;
  updateMedia(id: number | string, payload: Record<string, any>): Promise<any>;
  deleteMedia(id: number | string, token?: string): Promise<any>;
  getEvents(filter?: string): Promise<any>;
  getEvent(id: number | string | null, token?: string, invite?: string): Promise<any>;
  getEventInvite(id: number | string | null): Promise<any>;
  toggleEventInvite(id: number | string | null, enabled: boolean): Promise<any>;
  rotateEventInvite(id: number | string | null): Promise<any>;
  postRsvp(id: number | string | null, payload: Record<string, any>): Promise<any>;
  requestRsvpEditLink(id: number | string | null, email: string): Promise<any>;
  postComment(id: number | string | null, payload: Record<string, any>): Promise<any>;
  deleteComment(eventId: number | string | null, commentId: number | string): Promise<any>;
  removeAttendee(eventId: number | string | null, attendeeId: number | string): Promise<any>;
  callRainout(id: number | string | null, payload?: Record<string, any>): Promise<any>;
  reopenEvent(id: number | string | null, payload?: Record<string, any>): Promise<any>;
  sendRainoutEmail(id: number | string | null, payload?: Record<string, any>): Promise<any>;
  sendReminders(id: number | string | null): Promise<any>;
  getBpOrder(eventId: number | string | null, token?: string): Promise<any>;
  postBpSignup(eventId: number | string | null, payload: Record<string, any>): Promise<any>;
  updateBpSignup(eventId: number | string | null, signupId: number | string, payload: Record<string, any>): Promise<any>;
  deleteBpSignup(eventId: number | string | null, signupId: number | string, payload?: Record<string, any>): Promise<any>;
  clearBpOrder(eventId: number | string | null): Promise<any>;
  sendLoginCode(email: string, name?: string, sharedDevice?: boolean): Promise<any>;
  verifyLoginCode(email: string, code: string, sharedDevice?: boolean): Promise<any>;
  getActiveSessions(): Promise<any>;
  logoutOtherDevices(): Promise<any>;
  updateProfile(name: string, bio?: string, extra?: Record<string, any>): Promise<any>;
  getConsent(): Promise<any>;
  updateConsent(payload: Record<string, any>): Promise<any>;
  setClubhouseOptIn(optedIn: boolean): Promise<any>;
  uploadAvatar(file: File | Blob): Promise<any>;
  deleteAvatar(): Promise<any>;
  getDefaultDuties(): Promise<any>;
  saveDefaultDuties(duties: any[]): Promise<any>;
  createEvent(payload: Record<string, any>): Promise<any>;
  updateEvent(id: number | string, payload: Record<string, any>): Promise<any>;
  deleteEvent(id: number | string): Promise<any>;
  addDuty(eventId: number | string, payload: Record<string, any>): Promise<any>;
  updateDuty(eventId: number | string, dutyId: number | string, payload: Record<string, any>): Promise<any>;
  deleteDuty(eventId: number | string, dutyId: number | string): Promise<any>;
  getAttendeeCandidates(): Promise<any>;
  getUsers(): Promise<any>;
  createUser(payload: Record<string, any>): Promise<any>;
  createAdminUser(payload: Record<string, any>): Promise<any>;
  updateUserWalkupSong(userId: number | string, walkupSong: string): Promise<any>;
  searchWalkupMusic(query: string): Promise<any>;
  getWalkupMusicPreview(params: { deezerId?: string; q?: string }): Promise<any>;
  searchWalkupYoutube(query: string, durationSec?: number): Promise<any>;
  updateUserRole(userId: number | string, role: string): Promise<any>;
  updateUserBadges(userId: number | string, badges: any): Promise<any>;
  updateUserModerator(userId: number | string, isModerator: boolean): Promise<any>;
  muteUserModeration(userId: number | string, muted: boolean, reason?: string): Promise<any>;
  getWaiverStatus(): Promise<any>;
  signWaiver(payload: Record<string, any>): Promise<any>;
  updateUserWaiverStatus(userId: number | string, waiverStatus: string): Promise<any>;
  updateAttendeeWaiverStatus(attendeeId: number | string, waiverStatus: string): Promise<any>;
  deleteUser(userId: number | string, ban?: boolean, reason?: string): Promise<any>;
  getQuarantinedWaivers(): Promise<any>;
  purgeQuarantinedWaivers(): Promise<any>;
  getBannedEmails(): Promise<any>;
  banEmail(email: string, reason?: string): Promise<any>;
  unbanEmail(id: number | string): Promise<any>;
  getSuppressions(): Promise<any>;
  clearSuppression(email: string): Promise<any>;
  getSettings(): Promise<any>;
  updateSettings(settings: Record<string, any>): Promise<any>;
  testAppscript(url: string): Promise<any>;
  renderEditGameFieldsHtml(prefix: string, ev?: PBFEvent | Record<string, any>): string;
  bindEditGameCapToggle(prefix: string): void;
  readEditGameFields(prefix: string): Record<string, any>;
  formatDate(isoString: string): string;
  formatDateTime(isoString: string): string;
  isoToPacificLocalInput(isoString: string): string;
  localToPacificIso(dateString: string, timeString?: string): string;
  getNextSundayNoonPacificIso(): string;
  getGoogleCalendarUrl(ev: PBFEvent | Record<string, any>): string;
  downloadEventsIcs(events: Array<PBFEvent | Record<string, any>>, filename?: string): void;
  renderSubscribePanel(panelEl: Element | null, options?: Record<string, any>): void;
  renderNav(user?: PBFUser | null): void;
  initNavDropdown(): void;
  formatDisplayName(rawName: string, fallback?: string): string;
  formatDisplayNameList(rawList: string | string[]): string;
  abbreviateDisplayNames(records: Array<Record<string, any>>, nameProp?: string, idProp?: string, fallback?: string): any[];
  isMemberRole(role: any): boolean;
  escapeHtml(str: any): string;
  parseMediaType(url: string, explicitType?: string): string;
  getYouTubeId(url: string): string | null;
  getYouTubeStartSeconds(url: string): number;
  getYouTubeEmbedUrl(url: string): string | null;
  mountYouTubeClipPlayer(
    container: HTMLElement | null,
    options: {
      videoId: string;
      startSec?: number;
      durationSec?: number;
      height?: number;
      title?: string;
      onPlaying?: () => void;
      onEnded?: () => void;
      onError?: (code: number) => void;
    }
  ): {
    seekTo(nextStartSec: number, nextDurationSec?: number): void;
    pause?(): void;
    loadVideo?(
      nextVideoId: string,
      nextStartSec: number,
      nextDurationSec?: number,
      callbacks?: {
        onPlaying?: () => void;
        onEnded?: () => void;
        onError?: (code: number) => void;
      }
    ): void;
    destroy(): void;
  } | null;
  getGoogleDriveId(url: string): string | null;
  getGoogleDriveEmbedUrl(url: string): string | null;
  safeUrl(rawUrl: string): string;
  safeAvatarUrl(rawUrl: string): string;
  icon(name: string, size?: number): string;
  renderCookieNotice(): void;
  updateOfflineUi?(): void;
  _eventUi?: Record<string, any>;
  _adminUi?: PBFAdminUIFacade;
  _appUi?: Record<string, any>;
  _galleryUi?: Record<string, any>;
  _profileUi?: Record<string, any>;
}

interface WeatherServiceFacade {
  HEURISTIC_CONFIG: Record<string, any>;
  extractCoordinates(text: string): { latitude: number; longitude: number; name?: string; [key: string]: any } | null;
  getCoordsForLocation(location: string): { latitude?: number; longitude?: number; lat?: number; lon?: number; name?: string; [key: string]: any };
  resolveCoordsForLocation(location: string): Promise<{ latitude?: number; longitude?: number; lat?: number; lon?: number; name?: string; [key: string]: any }>;
  getWeatherCodeInfo(code: number): { emoji: string; condition?: string; label?: string; isRain?: boolean; [key: string]: any };
  getPacificDateParts(dateInput?: Date | string | number): Record<string, any>;
  getPacificTodayDateKey(): string;
  fetchForecast(lat: number, lon: number, onFreshData?: ((data: any) => void) | null): Promise<any>;
  normalizeForecastPayload(data: any): any;
  prefetchDefault(): void;
  calculateFieldDrainage(hourlyData: any, targetIso: string): Record<string, any>;
  buildDailyForecast(dailyData: any): any[];
  renderDailyRainTrackHtml(days: any[]): string;
  renderFiveDayLinePlotHtml(forecastResult: any, opts?: Record<string, any>): string;
  getForecastForGame(isoDate: string, location?: string, onUpdate?: ((fc: Record<string, any>) => void) | null): Promise<Record<string, any>>;
  renderLoadingWidget(containerId: string): void;
  renderAssistantWidget(containerEl: Element | string | null, isoDateOrForecast?: string | Record<string, any> | null, locationOrOptions?: string | Record<string, any>, options?: Record<string, any>): Promise<void> | void;
  populateCardWeatherBadges(): void;
  formatUpdatedAgo(timestampMs: number): string;
  renderUpdatedStampHtml(timestampMs: number, surfaceId?: string, priority?: number): string;
  syncUpdatedStampVisibility(): Element | null;
}

interface ClubhouseCryptoFacade {
  clearMemoryKeys(): void;
  setPinOwner(userId: number): void;
  stripJpegMetadata(buffer: ArrayBuffer): any;
  arrayBufferToBase64(buffer: ArrayBuffer | Uint8Array): string;
  base64ToUint8Array(base64: string): Uint8Array;
  generateIdentityKeyPair(): Promise<Record<string, any>>;
  deriveVaultKeyFromPassphrase(passphrase: string, saltBase64: string): Promise<CryptoKey>;
  encryptVault(vaultObj: any, passphrase: string): Promise<Record<string, any>>;
  decryptVault(vaultPayload: Record<string, any> | string, passphrase: string, saltBase64?: string, ivBase64?: string): Promise<any>;
  generateChannelKey(): Promise<CryptoKey>;
  deriveEcdhSharedKey(privateKey: CryptoKey, publicKeyJwk: JsonWebKey): Promise<CryptoKey>;
  wrapChannelKey(channelKey: CryptoKey, wrappingKey: CryptoKey): Promise<any>;
  unwrapChannelKey(wrappedBase64: string, wrappingKey: CryptoKey, wrapIv?: string, extractable?: boolean): Promise<CryptoKey>;
  encryptPayload(key: CryptoKey, plaintext: string): Promise<any>;
  decryptPayload(key: CryptoKey, ciphertext: string, iv?: string): Promise<string>;
  encryptBinaryBuffer(key: CryptoKey, buffer: ArrayBuffer): Promise<any>;
  decryptBinaryBuffer(key: CryptoKey, buffer: ArrayBuffer, iv?: string): Promise<ArrayBuffer>;
  enrollIdentityWithPassphrase(passphrase: string, usePrivacyRelay?: boolean): Promise<Record<string, any>>;
  restoreIdentityFromServerVault(vaultRecordOrPassphrase: Record<string, any> | string, passphrase?: string): Promise<Record<string, any>>;
  hasLocalIdentityKeys(): Promise<boolean>;
  getStoredIdentityKeys(): Promise<Record<string, any> | null>;
  toNonExtractableAesKey(rawOrJwk: any): Promise<CryptoKey>;
  computeKeyFingerprint(publicKeyJwk: JsonWebKey): Promise<string>;
  computeSafetyNumber(userIdA: number | JsonWebKey, jwkA: JsonWebKey, userIdB?: number, jwkB?: JsonWebKey): Promise<string>;
  getPeerVerificationState(peerUserId: number, currentFingerprint: string): Promise<Record<string, any>>;
  markPeerFingerprintVerified(peerUserId: number, fingerprint: string): Promise<Record<string, any>>;
  clearPeerVerificationPin?(peerUserId: number): Promise<void>;
  decryptExportBundle?(bundle: Record<string, any>, opts?: Record<string, any>): Promise<any>;
  idbGet(key: string): Promise<any>;
  idbPut(key: string, value: any): Promise<void>;
  idbDelete?(key: string): Promise<void>;
  idbDeleteByPrefix?(prefix: string): Promise<void>;
}

interface ClubhouseStoreFacade {
  DB_NAME: string;
  DB_VERSION: number;
  VISIBLE_ACTIVE_SYNC_MS: number;
  VISIBLE_IDLE_SYNC_MS: number;
  HIDDEN_SYNC_MS: number;
  SYNC_ACTIVE_MS: number;
  SYNC_IDLE_MS: number;
  SYNC_DEEP_IDLE_MS: number;
  SYNC_VOICE_HIDDEN_MS: number;
  ACTIVE_CHAT_WINDOW_MS: number;
  DEEP_IDLE_WINDOW_MS: number;
  CHUNK_SIZE_BYTES: number;
  state: Record<string, any>;
  subscribe(listener: (eventName: string, payload?: any, state?: any) => void): () => void;
  emit(eventType: string, detail?: any): void;
  notify(eventType: string, detail?: any): void;
  apiRequest(method: string, url: string, body?: any, opts?: Record<string, any>): Promise<any>;
  createStoreHttpError(res: any, fallbackMsg?: string): PBFAPIError;
  normalizeIdList(list: any): number[];
  idListsEqual(a: any[], b: any[]): boolean;
  findChannelById(channelId: number | string): any;
  findMessageChannelId(messageId: number | string): number | null;
  upsertMessageInState(msg: any): void;
  closeStoreDbHandle(): void;
  broadcastClearSignal(): void;
  openStoreDb(): Promise<any>;
  saveChannelsToIdb(channels: any[]): Promise<void>;
  clearCryptoIdb(): Promise<void>;
  clearStoreIdb(storeNames?: string[]): Promise<void>;
  deleteChannelFromIdb(channelId: number | string): Promise<void>;
  getMetaFromIdb(key: string): Promise<any>;
  setMetaInIdb(key: string, value: any): Promise<void>;
  saveMessagesToIdb(messages: any[]): Promise<void>;
  loadCachedChannelsFromIdb(): Promise<any[]>;
  evictErasedUserMessagesFromIdb(erasedUserId: number | string): Promise<void>;
  clearLocalSessionData(): Promise<void>;
  loadPublicGuestChannels(): Promise<any[]>;
  bootstrap(): Promise<any>;
  fetchChannelMessages(channelId: number | string, opts?: Record<string, any>): Promise<any>;
  markChannelRead(channelId: number | string, lastMessageId?: number): Promise<any>;
  sendMessage(channelId: number | string, bodyOrOpts?: any, opts?: Record<string, any>): Promise<any>;
  createChannel(payload: Record<string, any>): Promise<any>;
  updateChannel(channelId: number | string, payload: Record<string, any>): Promise<any>;
  deleteChannel(channelId: number | string): Promise<any>;
  hideDmChannel(channelId: number | string): Promise<any>;
  unhideDmChannel(channelId: number | string): Promise<any>;
  setClubhouseOptIn(optedIn: boolean): Promise<any>;
  editMessage(messageId: number | string, body: string, channelId?: number | string): Promise<any>;
  deleteMessage(messageId: number | string): Promise<any>;
  hideMessage(messageId: number | string, reason?: string): Promise<any>;
  unhideMessage(messageId: number | string): Promise<any>;
  toggleReaction(messageId: number | string, emoji: string): Promise<any>;
  submitReport(payload: Record<string, any>): Promise<any>;
  fetchModerationReports(status?: string): Promise<any>;
  resolveReport(reportId: number | string, action?: string, resolutionNote?: string): Promise<any>;
  fetchModerationUsers(): Promise<any>;
  fetchModerationWalkupRoster(): Promise<any>;
  setUserGlobalMute(userId: number | string, muted: boolean, reason?: string): Promise<any>;
  setUserModerator(userId: number | string, isModerator: boolean): Promise<any>;
  muteUserPersonal(userId: number | string, reason?: string): Promise<any>;
  unmuteUserPersonal(userId: number | string): Promise<any>;
  isUserMutedByMe(userId: number | string): boolean;
  fetchBlockedPeers(): Promise<any>;
  blockPeer(userId: number | string): Promise<any>;
  unblockPeer(userId: number | string): Promise<any>;
  isPeerBlockedByMe(userId: number | string): boolean;
  maybeOptimizeChatImage(file: any, rawBuf: ArrayBuffer): Promise<{ buffer: ArrayBuffer; mimeType: string; fileName: string }>;
  uploadAttachment(channelId: number | string, file: File | Blob, opts?: any): Promise<any>;
  uploadChunksToGDrive(uploadUrl: string, arrayBuffer: ArrayBuffer, mimeType: string, progressCb: (pct: number, msg: string) => void): Promise<any>;
  getDmE2eeStatus(channelId: number | string): Promise<Record<string, any>> | Record<string, any>;
  ensureChannelE2eeKey(channelId: number | string, options?: Record<string, any>): Promise<any>;
  ensureDmChannelKey(channelId: number | string, options?: Record<string, any>): Promise<any>;
  getActiveChannelEpoch(channelId: number | string): number;
  createE2eeError(code: string, msg: string, extra?: Record<string, any>): any;
  parseJwkSafe(raw: any): any;
  getChannelParticipantIds(ch: any): number[];
  memberSetsEqual(aList: any[], bList: any[]): boolean;
  fetchAndUnwrapChannelShare(channelId: number | string, requestedEpoch: number, idKeys: any, exactEpoch?: boolean): Promise<any>;
  publishRotatedChannelKey(chNum: number, epoch: number, participantIds: number[], idKeys: any, forceRotate?: boolean): Promise<any>;
  verifyCachedDmPeersTofu(chObj: any): Promise<void>;
  getChannelVerificationInfo(channelId: number | string): Promise<any>;
  verifyPeerIdentityKey(peerUserId: number | string, fingerprint: string): Promise<any>;
  isServerSystemNotice(msg: any): boolean;
  maybeDecryptMessage(msg: any): Promise<any>;
  decryptMessageList(messages: any[]): Promise<any[]>;
  decryptAttachmentToBlobUrl(attachment: Record<string, any>, channelId?: number | string): Promise<string | null>;
  redecryptChannelMessages(channelId?: number | string): Promise<any>;
  clearCachedDmKeys(): void;
  invalidateChannelVerifiedEpoch(channelId: number | string): void;
  evictChannelDmKeyCache(channelId: number | string): void;
  revokeAttachmentBlobUrl(attachmentId: number | string): void;
  isDmChannel(channel: Record<string, any> | null | undefined): boolean;
  isPrivateBoardChannel(channel: Record<string, any> | null | undefined): boolean;
  requiresE2eeChannel(channel: Record<string, any> | null | undefined): boolean;
  pollDeltaSync(): Promise<any>;
  applySyncEventToState(ev: any): any;
  evictErasedUserState(erasedUid: number | string, payload?: any): Promise<void>;
  markChatActivity(): void;
  isChatRecentlyActive(): boolean;
  getSteppedSyncDelay(): number;
  scheduleNextSyncTick(): void;
  onUserActivity(): void;
  startAdaptiveSyncLoop(): void;
  stopAdaptiveSyncLoop(): void;
  _ui?: ClubhouseUIFacade;
  [key: string]: any;
}

interface ClubhouseRTCFacade {
  state: Record<string, any>;
  onRtcEvent(listener: (eventName: string, payload?: any, rtcState?: any) => void): () => void;
  setTurnConfigured(configured: boolean): boolean;
  isTurnConfigured(): boolean;
  setIceServers(servers: any[]): any[];
  loadIceServers(): Promise<{ turnConfigured: boolean; iceServers: any[] }>;
  getIceConfiguration(privacyRelayMode?: boolean): RTCConfiguration;
  joinVoiceChannel(channelId: number | string, currentUserId?: number): Promise<any>;
  updateVoiceState(patch: Record<string, any>): Promise<any>;
  toggleScreenShare(): Promise<any>;
  leaveVoiceChannel(): Promise<void>;
  handleIncomingSignals(signals: any[]): Promise<void>;
  broadcastTypingIndicator(channelId: number, userName?: string): void;
}

interface ArtStudioFacade {
  setUser(user: PBFUser | null): void;
  getIsAdmin(): boolean;
  getIsChalkboardFrozen(): boolean;
  initPixelDiamond(): void;
  initEquipmentTrunk(): void;
  initDugoutChalkboard(): void;
}

declare const API: PBFApiFacade;
declare const PBFDialog: PBFDialogFacade;
declare const WeatherService: WeatherServiceFacade;
declare const ClubhouseCrypto: ClubhouseCryptoFacade;
declare const ClubhouseStore: ClubhouseStoreFacade;
declare const ClubhouseRTC: ClubhouseRTCFacade;
declare const ArtStudio: ArtStudioFacade;

interface Window {
  API: PBFApiFacade;
  PBFDialog: PBFDialogFacade;
  WeatherService: WeatherServiceFacade;
  ClubhouseCrypto: ClubhouseCryptoFacade;
  ClubhouseStore: ClubhouseStoreFacade;
  ClubhouseRTC: ClubhouseRTCFacade;
  ArtStudio: ArtStudioFacade;
  deferredPwaPrompt?: any;
}
