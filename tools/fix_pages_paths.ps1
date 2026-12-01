<#
  fix_pages_paths.ps1 -- rewrite server-only asset paths into Pages-safe relative
  paths after tools\sync.bat copies files out of pychat\web.

  Why this exists: pychat serves browser.html from "/" and its assets from
  "/static/". GitHub Pages serves this repo root and has no /static/ folder, so a
  synced copy that keeps "/static/app.js" 404s and the asset browser renders an
  empty grid. sync.bat runs this after every copy, so a re-sync cannot bring the
  bug back.

  Usage: powershell -NoProfile -ExecutionPolicy Bypass -File tools\fix_pages_paths.ps1 -Root <repo>
#>
param(
  [Parameter(Mandatory = $true)]
  [string]$Root
)

$ErrorActionPreference = "Stop"

# Explicit per-file replacements (not a blanket "/static/" strip) so a path that
# needs "../" can never be rewritten into a wrong relative location.
# Pairs are hashtables, not 2-item arrays: @(@('a','b')) is unrolled by PowerShell
# into a flat array, which turns $pair[0] into a single character and makes
# String.Replace() rewrite every occurrence of that letter (s -> r, / -> t, ...).
$rules = @(
  @{
    File  = "browser.html"
    Pairs = @(
      @{ From = '/static/styles.css'; To = 'styles.css' },
      @{ From = '/static/app.js'; To = 'app.js' },
      @{ From = 'href="/"'; To = 'href="index.html"' }
    )
  },
  @{
    File  = "browser_static.html"
    Pairs = @(
      @{ From = 'src="/browser.html'; To = 'src="browser.html' }
    )
  },
  @{
    File  = "chat\story_creator.html"
    Pairs = @(
      @{ From = '/static/story_creator.js'; To = 'story_creator.js' },
      # "/" is the Flask root; from chat/ the site index is one level up.
      @{ From = 'href="/"'; To = 'href="../index.html"' }
    )
  },
  @{
    File  = "chat\persona_maker.html"
    Pairs = @(
      @{ From = 'href="/setup"'; To = 'href="charxi_online.html"' },
      # Pages has no folder index lookup, so the explicit ../index.html is required.
      @{ From = 'href="index.html"'; To = 'href="../index.html"' }
    )
  }
)

$utf8NoBom = New-Object System.Text.UTF8Encoding($false)
$changed = 0

foreach ($rule in $rules) {
  $file = Join-Path $Root $rule.File
  if (-not (Test-Path -LiteralPath $file)) {
    Write-Host ("[SKIP   ] {0} (not in this repo)" -f $rule.File)
    continue
  }

  $text = Get-Content -LiteralPath $file -Raw
  if ($null -eq $text) { $text = "" }
  $original = $text

  foreach ($pair in @($rule.Pairs)) {
    $from = [string]$pair.From
    $to = [string]$pair.To
    if ($from.Length -lt 2) { throw "refusing to rewrite '$from' in $($rule.File): pattern too short" }
    $text = $text.Replace($from, $to)
  }

  if ($text -ne $original) {
    [System.IO.File]::WriteAllText($file, $text, $utf8NoBom)
    Write-Host ("[PATCHED] {0} (absolute -> relative asset path)" -f $rule.File)
    $changed++
  } else {
    Write-Host ("[OK     ] {0}" -f $rule.File)
  }
}

Write-Host ("Pages path rewrite: {0} file(s) updated." -f $changed)
exit 0
