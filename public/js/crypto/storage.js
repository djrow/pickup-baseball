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
 * @fileoverview Clubhouse Crypto — Base64/Random, JPEG EXIF Stripper & IndexedDB Key/Pin Stores.
 * Vanilla ES6 (no bundler, no optional chaining/nullish coalescing).
 */

(function (/** @type {any} */ root) {
  'use strict';
  var CRYPTO_DB_NAME = 'pickup_clubhouse_crypto';
  var CRYPTO_DB_VERSION = 1;
  var KEY_STORE_NAME = 'keystore';
  var PIN_DB_NAME = 'pickup_clubhouse_pins';
  var PIN_DB_VERSION = 1;
  var PIN_STORE_NAME = 'pins';
  var memoryKeyStore = {};
  var memoryPinStore = {};

  function getRandomBytes(length) {
    if (!root.crypto || typeof root.crypto.getRandomValues !== 'function') {
      throw new Error('Cryptographically secure randomness is unavailable in this environment.');
    }
    var arr = new Uint8Array(length);
    root.crypto.getRandomValues(arr);
    return arr;
  }

  function arrayBufferToBase64(buffer) {
    var bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
    var chunkSize = 0x8000;
    var binary = '';
    for (var i = 0; i < bytes.length; i += chunkSize) {
      binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunkSize));
    }
    return btoa(binary);
  }

  function base64ToUint8Array(b64) {
    var binStr = atob(String(b64 || ''));
    var bytes = new Uint8Array(binStr.length);
    for (var i = 0; i < binStr.length; i++) {
      bytes[i] = binStr.charCodeAt(i);
    }
    return bytes;
  }

  /**
   * Client-side JPEG EXIF / GPS / Comment segment stripper.
   * Removes APP1..APP15 (0xFFE1..0xFFEF) and COM (0xFFFE) segments before upload.
   */
  function stripJpegMetadata(buffer) {
    var bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
    if (bytes.length < 4 || bytes[0] !== 0xFF || bytes[1] !== 0xD8) {
      return buffer;
    }
    var chunks = [bytes.slice(0, 2)];
    var pos = 2;
    while (pos + 2 <= bytes.length) {
      if (bytes[pos] !== 0xFF) {
        chunks.push(bytes.slice(pos));
        break;
      }
      var mPos = pos + 1;
      while (mPos < bytes.length && bytes[mPos] === 0xFF) mPos++;
      if (mPos >= bytes.length) break;
      var marker = bytes[mPos];
      if (marker === 0xDA || marker === 0xD9) {
        chunks.push(bytes.slice(pos));
        break;
      }
      if (marker === 0x00 || marker === 0x01 || (marker >= 0xD0 && marker <= 0xD7)) {
        chunks.push(bytes.slice(pos, mPos + 1));
        pos = mPos + 1;
        continue;
      }
      if (mPos + 2 >= bytes.length) {
        chunks.push(bytes.slice(pos));
        break;
      }
      var segLen = (bytes[mPos + 1] << 8) | bytes[mPos + 2];
      if (segLen < 2 || mPos + 1 + segLen > bytes.length) {
        chunks.push(bytes.slice(pos));
        break;
      }
      var isExifOrComment = (marker >= 0xE1 && marker <= 0xEF) || marker === 0xFE;
      if (!isExifOrComment) {
        chunks.push(bytes.slice(pos, mPos + 1 + segLen));
      }
      pos = mPos + 1 + segLen;
    }
    var totalLen = 0;
    for (var i = 0; i < chunks.length; i++) {
      totalLen += chunks[i].length;
    }
    var out = new Uint8Array(totalLen);
    var offset = 0;
    for (var j = 0; j < chunks.length; j++) {
      out.set(chunks[j], offset);
      offset += chunks[j].length;
    }
    return out.buffer;
  }

  /**
   * Open IndexedDB keystore (falls back to in-memory map in headless/private environments).
   */
  var cachedKeyDbPromise = null;
  var openKeyDbInstance = null;

  function closeKeyDbHandle() {
    if (openKeyDbInstance) {
      try { openKeyDbInstance.close(); } catch (e) { /* best-effort IDB handle close */ }
      openKeyDbInstance = null;
    }
    cachedKeyDbPromise = null;
  }

  if (typeof window !== 'undefined' && typeof BroadcastChannel !== 'undefined') {
    try {
      /** @type {any} */
      var keyClearChannel = new BroadcastChannel('pickup_clubhouse_clear');
      if (typeof keyClearChannel.unref === 'function') {
        keyClearChannel.unref();
      }
      keyClearChannel.addEventListener('message', function (/** @type {any} */ ev) {
        if (ev && ev.data && ev.data.type === 'clear') {
          memoryKeyStore = {};
          closeKeyDbHandle();
        }
      });
    } catch (e) { /* BroadcastChannel unavailable */ }
  }

  function openKeyDb() {
    if (cachedKeyDbPromise) return cachedKeyDbPromise;
    cachedKeyDbPromise = new Promise(function (resolve) {
      if (!root.indexedDB) {
        resolve(null);
        return;
      }
      try {
        var req = root.indexedDB.open(CRYPTO_DB_NAME, CRYPTO_DB_VERSION);
        req.onupgradeneeded = function (/** @type {any} */ ev) {
          var db = ev.target.result;
          if (!db.objectStoreNames.contains(KEY_STORE_NAME)) {
            db.createObjectStore(KEY_STORE_NAME);
          }
        };
        req.onsuccess = function (/** @type {any} */ ev) {
          var db = ev.target.result;
          openKeyDbInstance = db;
          db.onversionchange = function () {
            try { db.close(); } catch (e) { /* best-effort close on versionchange */ }
            if (openKeyDbInstance === db) openKeyDbInstance = null;
            cachedKeyDbPromise = null;
          };
          db.onclose = function () {
            if (openKeyDbInstance === db) openKeyDbInstance = null;
            cachedKeyDbPromise = null;
          };
          resolve(db);
        };
        req.onerror = function () {
          cachedKeyDbPromise = null;
          resolve(null);
        };
        req.onblocked = function () {
          cachedKeyDbPromise = null;
          resolve(null);
        };
      } catch (e) {
        cachedKeyDbPromise = null;
        resolve(null);
      }
    });
    return cachedKeyDbPromise;
  }

  function idbGet(key) {
    return openKeyDb().then(function (db) {
      if (!db) {
        return memoryKeyStore[key] !== undefined ? memoryKeyStore[key] : null;
      }
      return new Promise(function (resolve) {
        try {
          var tx = db.transaction([KEY_STORE_NAME], 'readonly');
          var store = tx.objectStore(KEY_STORE_NAME);
          var req = store.get(key);
          req.onsuccess = function () {
            resolve(req.result !== undefined ? req.result : null);
          };
          req.onerror = function () {
            resolve(memoryKeyStore[key] !== undefined ? memoryKeyStore[key] : null);
          };
        } catch (e) {
          resolve(memoryKeyStore[key] !== undefined ? memoryKeyStore[key] : null);
        }
      });
    });
  }

  function idbPut(key, value) {
    memoryKeyStore[key] = value;
    return openKeyDb().then(function (db) {
      if (!db) return true;
      return new Promise(function (resolve) {
        try {
          var tx = db.transaction([KEY_STORE_NAME], 'readwrite');
          var store = tx.objectStore(KEY_STORE_NAME);
          var req = store.put(value, key);
          req.onsuccess = function () { resolve(true); };
          req.onerror = function () { resolve(false); };
        } catch (e) {
          resolve(false);
        }
      });
    });
  }

  function idbDelete(key) {
    delete memoryKeyStore[key];
    return openKeyDb().then(function (db) {
      if (!db) return true;
      return new Promise(function (resolve) {
        try {
          var tx = db.transaction([KEY_STORE_NAME], 'readwrite');
          var store = tx.objectStore(KEY_STORE_NAME);
          var req = store.delete(key);
          req.onsuccess = function () { resolve(true); };
          req.onerror = function () { resolve(false); };
        } catch (e) {
          resolve(false);
        }
      });
    });
  }

  function idbDeleteByPrefix(prefix) {
    var pfx = String(prefix || '');
    if (!pfx) return Promise.resolve(true);
    var memKeys = Object.keys(memoryKeyStore);
    for (var i = 0; i < memKeys.length; i++) {
      if (memKeys[i].indexOf(pfx) === 0) {
        delete memoryKeyStore[memKeys[i]];
      }
    }
    return openKeyDb().then(function (db) {
      if (!db) return true;
      return new Promise(function (resolve) {
        try {
          var tx = db.transaction([KEY_STORE_NAME], 'readwrite');
          tx.oncomplete = function () { resolve(true); };
          tx.onerror = function () { resolve(false); };
          tx.onabort = function () { resolve(false); };
          var store = tx.objectStore(KEY_STORE_NAME);
          var req = store.openCursor();
          req.onsuccess = function (ev) {
            var cursor = ev.target.result;
            if (!cursor) return;
            if (cursor.key !== undefined && String(cursor.key).indexOf(pfx) === 0) {
              cursor.delete();
            }
            cursor.continue();
          };
          req.onerror = function () { resolve(false); };
        } catch (e) {
          resolve(false);
        }
      });
    });
  }

  var cachedPinDbPromise = null;

  function openPinDb() {
    if (cachedPinDbPromise) return cachedPinDbPromise;
    cachedPinDbPromise = new Promise(function (resolve) {
      if (!root.indexedDB) {
        resolve(null);
        return;
      }
      try {
        var req = root.indexedDB.open(PIN_DB_NAME, PIN_DB_VERSION);
        req.onupgradeneeded = function (/** @type {any} */ ev) {
          var db = ev.target.result;
          if (!db.objectStoreNames.contains(PIN_STORE_NAME)) {
            db.createObjectStore(PIN_STORE_NAME);
          }
        };
        req.onsuccess = function (/** @type {any} */ ev) {
          var db = ev.target.result;
          db.onversionchange = function () {
            try { db.close(); } catch (e) { /* best-effort close on versionchange */ }
            cachedPinDbPromise = null;
          };
          db.onclose = function () {
            cachedPinDbPromise = null;
          };
          resolve(db);
        };
        req.onerror = function () {
          cachedPinDbPromise = null;
          resolve(null);
        };
        req.onblocked = function () {
          cachedPinDbPromise = null;
          resolve(null);
        };
      } catch (e) {
        cachedPinDbPromise = null;
        resolve(null);
      }
    });
    return cachedPinDbPromise;
  }

  function pinDbGet(key) {
    return openPinDb().then(function (db) {
      if (!db) {
        return memoryPinStore[key] !== undefined ? memoryPinStore[key] : null;
      }
      return new Promise(function (resolve) {
        try {
          var tx = db.transaction([PIN_STORE_NAME], 'readonly');
          var store = tx.objectStore(PIN_STORE_NAME);
          var req = store.get(key);
          req.onsuccess = function () {
            resolve(req.result !== undefined ? req.result : null);
          };
          req.onerror = function () {
            resolve(memoryPinStore[key] !== undefined ? memoryPinStore[key] : null);
          };
        } catch (e) {
          resolve(memoryPinStore[key] !== undefined ? memoryPinStore[key] : null);
        }
      });
    });
  }

  function pinDbPut(key, value) {
    memoryPinStore[key] = value;
    return openPinDb().then(function (db) {
      if (!db) return true;
      return new Promise(function (resolve) {
        try {
          var tx = db.transaction([PIN_STORE_NAME], 'readwrite');
          var store = tx.objectStore(PIN_STORE_NAME);
          var req = store.put(value, key);
          req.onsuccess = function () { resolve(true); };
          req.onerror = function () { resolve(false); };
        } catch (e) {
          resolve(false);
        }
      });
    });
  }

  function pinDbDelete(key) {
    delete memoryPinStore[key];
    return openPinDb().then(function (db) {
      if (!db) return true;
      return new Promise(function (resolve) {
        try {
          var tx = db.transaction([PIN_STORE_NAME], 'readwrite');
          var store = tx.objectStore(PIN_STORE_NAME);
          var req = store.delete(key);
          req.onsuccess = function () { resolve(true); };
          req.onerror = function () { resolve(false); };
        } catch (e) {
          resolve(false);
        }
      });
    });
  }

  /**
   * Generate ECDH P-256 and ECDSA P-256 identity keypairs.
   * Stores non-extractable private keys in IndexedDB while returning JWK exports for vault backup.
   */

  var storageApi = {
    getRandomBytes: getRandomBytes,
    arrayBufferToBase64: arrayBufferToBase64,
    base64ToUint8Array: base64ToUint8Array,
    stripJpegMetadata: stripJpegMetadata,
    closeKeyDbHandle: closeKeyDbHandle,
    idbGet: idbGet,
    idbPut: idbPut,
    idbDelete: idbDelete,
    idbDeleteByPrefix: idbDeleteByPrefix,
    pinDbGet: pinDbGet,
    pinDbPut: pinDbPut,
    pinDbDelete: pinDbDelete,
    clearMemoryStores: function () {
      memoryKeyStore = {};
      if (typeof indexedDB !== 'undefined') {
        memoryPinStore = {};
      }
    }
  };
  root._ClubhouseCryptoStorage = storageApi;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = storageApi;
  }
})(typeof window !== 'undefined' ? window : globalThis);
