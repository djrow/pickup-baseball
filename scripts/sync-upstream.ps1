# Copyright 2026 Pickup Baseball Foundation
#
# Licensed under the Apache License, Version 2.0 (the "License");
# you may not use this file except in compliance with the License.
# You may obtain a copy of the License at
#
#     http://www.apache.org/licenses/LICENSE-2.0
#
# Unless required by applicable law or agreed to in writing, software
# distributed under the License is distributed on an "AS IS" BASIS,
# WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
# See the License for the specific language governing permissions and
# limitations under the License.

<#
.SYNOPSIS
  Fetch and merge upstream (open-clubhouse), then run ship.ps1 to bump, verify, and deploy.

.DESCRIPTION
  Single-command downstream update workflow:
    1. Verify working tree is clean and current branch is `main` (unless -AllowWrongBranch)
    2. Fetch `upstream` (`open-clubhouse`)
    3. Check for incoming commits on `upstream/main` (exits early if already up to date, unless -ForceShip)
    4. Merge `upstream/main` into the current branch (stops with instructions on conflict)
    5. Run `scripts/ship.ps1` to bump version, verify, commit/tag, push to `origin`, and deploy

.EXAMPLE
  .\scripts\sync-upstream.ps1
  .\scripts\sync-upstream.ps1 -Message "Sync dense sidebar fix from upstream" -Yes
  .\scripts\sync-upstream.ps1 -NoWait -Yes
  .\scripts\sync-upstream.ps1 -DryRun
#>
[CmdletBinding()]
param(
  [string]$UpstreamRemote = 'upstream',
  [string]$UpstreamBranch = 'main',
  [string]$DefaultBranch = 'trunk',
  [string]$Message = '',
  [switch]$ForceShip,
  [switch]$ForceBump,
  [switch]$SkipTest,
  [switch]$SkipDeploy,
  [switch]$LocalDeploy,
  [switch]$DeployCron,
  [switch]$NoWait,
  [switch]$AllowWrongBranch,
  [switch]$Yes,
  [switch]$DryRun
)

$ErrorActionPreference = 'Stop'

function Fail($msg) {
  Write-Host "`n[ERROR] $msg" -ForegroundColor Red
  exit 1
}

function Step($msg) {
  Write-Host "`n==> $msg" -ForegroundColor Cyan
}

# 1. Verify git repo & branch
$repoRoot = (git rev-parse --show-toplevel 2>$null)
if ($LASTEXITCODE -ne 0 -or -not $repoRoot) {
  Fail "Not inside a git repository."
}
Set-Location $repoRoot

$branch = (git rev-parse --abbrev-ref HEAD).Trim()
if (-not $AllowWrongBranch -and $branch -ne $DefaultBranch) {
  Fail "Current branch is '$branch' (expected '$DefaultBranch'). Switch to '$DefaultBranch' or pass -AllowWrongBranch."
}

$dirty = (git status --porcelain)
if ($dirty) {
  Fail "Working tree has uncommitted changes. Commit or stash them before syncing upstream."
}

# 2. Verify upstream remote exists
$remoteUrl = (git remote get-url $UpstreamRemote 2>$null)
if ($LASTEXITCODE -ne 0 -or -not $remoteUrl) {
  Fail "Remote '$UpstreamRemote' is not configured. Add it with: git remote add upstream https://github.com/djrow/open-clubhouse.git"
}

# 3. Fetch upstream
$upstreamRef = "$UpstreamRemote/$UpstreamBranch"
Step "Fetching $UpstreamRemote ($remoteUrl)..."
git fetch $UpstreamRemote
if ($LASTEXITCODE -ne 0) {
  Fail "git fetch $UpstreamRemote failed."
}

# 4. Check incoming commits
$incomingCount = [int](git rev-list --count "HEAD..$upstreamRef")
if ($incomingCount -eq 0 -and -not $ForceShip) {
  Write-Host "`nAlready up to date with $upstreamRef. Nothing to merge or ship." -ForegroundColor Green
  exit 0
}

if ($incomingCount -gt 0) {
  Write-Host "`nIncoming commits from ${upstreamRef} ($incomingCount):" -ForegroundColor Yellow
  git --no-pager log --oneline "HEAD..$upstreamRef"

  # 5. Merge upstream/main
  Step "Merging $upstreamRef into $branch..."
  if ($DryRun) {
    Write-Host "[DryRun] Would run: git merge $upstreamRef --no-edit" -ForegroundColor DarkGray
  } else {
    git merge $upstreamRef --no-edit
    if ($LASTEXITCODE -ne 0) {
      $resolverPath = Join-Path $PSScriptRoot 'resolve-version-conflicts.js'
      if (Test-Path $resolverPath) {
        Write-Host "Checking whether merge conflicts are version-bump only..." -ForegroundColor Yellow
        node $resolverPath
        if ($LASTEXITCODE -eq 0) {
          git commit --no-edit
          if ($LASTEXITCODE -ne 0) {
            Fail "Failed to commit auto-resolved version-bump merge."
          }
        } else {
          Fail "Real (non-version) merge conflict while merging $upstreamRef. Resolve remaining conflicts, commit the merge, then run .\scripts\ship.ps1 (or run 'git merge --abort' to cancel)."
        }
      } else {
        Fail "Merge conflict while merging $upstreamRef. Resolve conflicts, commit the merge, then run .\scripts\ship.ps1 (or run 'git merge --abort' to cancel)."
      }
    }
  }
}

# 6. Run ship.ps1
Step "Running scripts/ship.ps1..."
$shipPath = Join-Path $PSScriptRoot 'ship.ps1'
if (-not (Test-Path $shipPath)) {
  Fail "Could not find $shipPath"
}

$shipArgs = @{}
if ($Message) {
  $shipArgs['Message'] = $Message
} elseif ($Yes) {
  $shipArgs['Message'] = "Sync $upstreamRef"
}
if ($ForceBump) { $shipArgs['ForceBump'] = $true }
if ($SkipTest) { $shipArgs['SkipTest'] = $true }
if ($SkipDeploy) { $shipArgs['SkipDeploy'] = $true }
if ($LocalDeploy) { $shipArgs['LocalDeploy'] = $true }
if ($DeployCron) { $shipArgs['DeployCron'] = $true }
if ($NoWait) { $shipArgs['NoWait'] = $true }
if ($AllowWrongBranch) { $shipArgs['AllowWrongBranch'] = $true }
if ($Yes) { $shipArgs['Yes'] = $true }
if ($DryRun) { $shipArgs['DryRun'] = $true }

& $shipPath @shipArgs
exit $LASTEXITCODE
