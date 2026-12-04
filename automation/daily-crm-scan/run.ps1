# Daily CRM scan: weekdays at 5pm (Task Scheduler "FPGod Daily CRM Scan").
# Starts the FPGod server if it is not running, then runs a headless Claude Code
# session with prompt.md. Email is read only: the session is only allowed the two
# Microsoft 365 read tools, curl/node for the local CRM API, and writes inside
# server/data/daily-scan. Summary: server/data/daily-scan/YYYY-MM-DD.md
$ErrorActionPreference = 'Stop'
$repo   = 'C:\FPGod-Program'
$outDir = Join-Path $repo 'server\data\daily-scan'
$today  = Get-Date -Format 'yyyy-MM-dd'
New-Item -ItemType Directory -Force -Path $outDir | Out-Null
$log = Join-Path $outDir "run-$today.log"
function Say($m) { "$(Get-Date -Format 'HH:mm:ss') $m" | Out-File -FilePath $log -Append -Encoding utf8 }

# 1. The Claude CLI ships inside the VS Code extension; take the newest version.
$claude = Get-ChildItem "$env:USERPROFILE\.vscode\extensions" -Directory -Filter 'anthropic.claude-code-*' |
  Sort-Object LastWriteTime -Descending |
  ForEach-Object { Join-Path $_.FullName 'resources\native-binary\claude.exe' } |
  Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $claude) { Say 'Claude CLI not found in the VS Code extensions folder.'; exit 1 }
Say "Using $claude"

# 2. Make sure the CRM API is up on port 4000.
function ServerUp { try { Invoke-WebRequest -UseBasicParsing -TimeoutSec 5 'http://localhost:4000/api/crm/contacts' | Out-Null; $true } catch { $false } }
if (-not (ServerUp)) {
  Say 'Server not running; starting it.'
  Start-Process -FilePath 'node' -ArgumentList 'src/index.js' -WorkingDirectory (Join-Path $repo 'server') -WindowStyle Hidden
  for ($i = 0; $i -lt 30 -and -not (ServerUp); $i++) { Start-Sleep -Seconds 2 }
  if (-not (ServerUp)) { Say 'Server did not start; giving up.'; exit 1 }
}

# 3. Run the scan.
$prompt = Get-Content (Join-Path $PSScriptRoot 'prompt.md') -Raw
$allowed = @(
  'mcp__claude_ai_Microsoft_365__outlook_email_search',
  'mcp__claude_ai_Microsoft_365__read_resource',
  'Bash(curl *)', 'Bash(node *)', 'Bash(date *)',
  'Read', 'Glob', 'Grep',
  'Edit(//c/FPGod-Program/server/data/daily-scan/**)'
) -join ','
Set-Location $repo
Say 'Starting scan.'
# Claude prints warnings on stderr; under 'Stop' PowerShell 5.1 treats those as fatal.
$ErrorActionPreference = 'Continue'
$prompt | & $claude -p --allowedTools $allowed --output-format text 2>&1 |
  Out-File -FilePath $log -Append -Encoding utf8
Say "Finished (exit $LASTEXITCODE)."

# 4. Pop the summary open so Tristan sees it.
$summary = Join-Path $outDir "$today.md"
if (Test-Path $summary) { Start-Process notepad.exe $summary }
