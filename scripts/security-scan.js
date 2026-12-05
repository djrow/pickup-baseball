#!/usr/bin/env node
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
 * Periodic & Pre-Deploy Security Scan for Pickup Baseball Foundation
 *
 * Usage:
 *   node scripts/security-scan.js                  # Local static + secret + audit scan
 *   node scripts/security-scan.js --quiet          # Suppress header & PASS lines; show WARN/FAIL + summary
 *   node scripts/security-scan.js --failures-only  # Suppress header, PASS & WARN lines; show FAIL + summary
 *   node scripts/security-scan.js --live           # Also probe https://www.pickupbaseballfoundation.org
 *   node scripts/security-scan.js --live=https://example.org
 *   node scripts/security-scan.js --skip-audit     # Skip npm audit network check
 */

const {
  configureScanOptions,
  resetResults,
  getResults,
  walkFiles
} = require('./security-scan/shared.js');
const {
  checkHtmlAndCspHeaders,
  checkClientJsSafety,
  checkSqlQueries,
  checkSecurityPolicyFiles,
  checkSecretAndFileHygiene,
  checkNpmAudit,
  checkPwaAssetSync,
  checkI18nKeyParity,
  checkLicenseCompliance
} = require('./security-scan/static-checks.js');
const {
  PUBLIC_OR_TOKEN_ROUTE_MANIFEST,
  PUBLIC_OR_TOKEN_ROUTES,
  checkRouteAuthGuards,
  doesGuardSatisfyTier,
  inferRequiredRoleTier,
  introspectHonoAppRoutes,
  scanAstRoutes
} = require('./security-scan/route-guards.js');
const { checkLiveProduction } = require('./security-scan/live-probes.js');

const args = process.argv.slice(2);
const liveArg = args.find((a) => a === '--live' || a.startsWith('--live='));
const skipAudit = args.includes('--skip-audit');
const failuresOnly = args.includes('--failures-only');
const quiet = args.includes('--quiet') || failuresOnly;
const liveOrigin = liveArg && liveArg.includes('=')
  ? liveArg.split('=').slice(1).join('=').replace(/\/+$/, '')
  : (liveArg ? 'https://www.pickupbaseballfoundation.org' : '');

configureScanOptions({ quiet, failuresOnly, skipAudit });

async function main() {
  resetResults();
  if (!quiet) {
    console.log('🛡️  Pickup Baseball Foundation — Security Scan\n');
  }

  checkHtmlAndCspHeaders();
  checkClientJsSafety();
  checkSqlQueries();
  checkRouteAuthGuards();
  checkSecurityPolicyFiles();
  checkSecretAndFileHygiene();
  checkNpmAudit();
  checkPwaAssetSync();
  checkI18nKeyParity();
  checkLicenseCompliance();

  if (liveOrigin) {
    if (!quiet) {
      console.log(`\n🌐 Running live production probes against ${liveOrigin}...\n`);
    }
    await checkLiveProduction(liveOrigin);
  }

  const results = getResults();
  const failures = results.filter((r) => r.status === 'FAIL');
  const warnings = results.filter((r) => r.status === 'WARN');
  console.log(`${quiet ? '' : '\n'}Summary: ${results.length - failures.length - warnings.length} passed, ${warnings.length} warnings, ${failures.length} failed.`);
  if (failures.length > 0) {
    process.exitCode = 1;
  }
}

if (require.main === module) {
  main();
}

module.exports = {
  PUBLIC_OR_TOKEN_ROUTE_MANIFEST,
  PUBLIC_OR_TOKEN_ROUTES,
  checkLicenseCompliance,
  checkNpmAudit,
  checkPwaAssetSync,
  checkRouteAuthGuards,
  doesGuardSatisfyTier,
  inferRequiredRoleTier,
  introspectHonoAppRoutes,
  scanAstRoutes,
  walkFiles
};
