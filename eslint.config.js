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

const js = require('@eslint/js');
const globals = require('globals');

const CLIENT_ES6_RESTRICTIONS = [
  'error',
  {
    selector: 'ChainExpression',
    message: 'Optional chaining (?.) is disallowed in public/js and sw.js (AGENTS.md invariant #2).'
  },
  {
    selector: 'LogicalExpression[operator="??"]',
    message: 'Nullish coalescing (??) is disallowed in public/js and sw.js (AGENTS.md invariant #2).'
  }
];

const SHARED_SECURITY_RULES = {
  'no-empty': 'error',
  'no-eval': 'error',
  'no-implied-eval': 'error',
  'no-new-func': 'error',
  'no-undef': 'error',
  'no-unused-vars': [
    'error',
    {
      vars: 'all',
      args: 'after-used',
      argsIgnorePattern: '^_',
      varsIgnorePattern: '^_',
      destructuredArrayIgnorePattern: '^_',
      ignoreRestSiblings: true,
      caughtErrors: 'none'
    }
  ]
};

module.exports = [
  {
    ignores: [
      'node_modules/**',
      '.wrangler/**',
      '_worker.bundle/**',
      'data/**',
      '.eslintcache'
    ]
  },

  // Base recommended rules
  js.configs.recommended,

  // Backend ESM (Cloudflare Workers / Pages Functions + Hono app + workers/ directory)
  {
    files: ['src/app/**/*.js', 'functions/**/*.js', 'workers/**/*.js'],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'module',
      globals: {
        ...globals.worker,
        ...globals.nodeBuiltin
      }
    },
    rules: {
      ...SHARED_SECURITY_RULES
    }
  },

  // Node.js CJS (host server, CLI scripts, tests, root config)
  {
    files: ['eslint.config.js', 'src/*.js', 'scripts/**/*.js', 'tests/**/*.js'],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'commonjs',
      globals: {
        ...globals.node
      }
    },
    rules: {
      ...SHARED_SECURITY_RULES
    }
  },

  // Service Worker
  {
    files: ['public/sw.js'],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'script',
      globals: {
        ...globals.serviceworker
      }
    },
    rules: {
      ...SHARED_SECURITY_RULES,
      'no-restricted-syntax': CLIENT_ES6_RESTRICTIONS
    }
  },

  // Client browser scripts (all files under public/js)
  {
    files: ['public/js/*.js', 'public/js/**/*.js'],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'script',
      globals: {
        ...globals.browser,
        PBFDialog: 'readonly',
        WeatherService: 'readonly',
        ClubhouseStore: 'readonly',
        ClubhouseCrypto: 'readonly',
        ClubhouseRTC: 'readonly',
        ArtStudio: 'readonly',
        module: 'readonly',
        require: 'readonly'
      }
    },
    rules: {
      ...SHARED_SECURITY_RULES,
      'no-restricted-syntax': CLIENT_ES6_RESTRICTIONS,
      'no-implicit-globals': ['error', { lexicalBindings: true }]
    }
  },
  // `api.js` declares top-level `const API = ...`; expose `API` only to other client scripts
  {
    files: ['public/js/*.js', 'public/js/**/*.js'],
    ignores: ['public/js/api.js'],
    languageOptions: {
      globals: {
        API: 'readonly'
      }
    }
  }
];
