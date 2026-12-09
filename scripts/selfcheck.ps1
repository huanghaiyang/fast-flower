# 一次性启动 Vite → 跑浏览器内自检 → 打印结果 → 关掉 Vite
# 用法: pwsh -File scripts/selfcheck.ps1 [-Full] [-Port 5183]
param(
  [switch]$Full,
  [int]$Port = 5183
)

$root = Split-Path -Parent $PSScriptRoot
Set-Location $root
$domFile = Join-Path $root '.shots\selfcheck-dom.txt'
New-Item -ItemType Directory -Force -Path (Split-Path $domFile) | Out-Null

$vite = Start-Process -FilePath "node" -ArgumentList "node_modules\vite\bin\vite.js", "--port", $Port, "--strictPort" `
  -PassThru -WindowStyle Hidden -RedirectStandardOutput (Join-Path $root '.vite.out.log') -RedirectStandardError (Join-Path $root '.vite.err.log')

$ok = $false
for ($i = 0; $i -lt 60; $i++) {
  Start-Sleep -Milliseconds 400
  $code = & curl.exe -s -o NUL -w "%{http_code}" --max-time 3 "http://127.0.0.1:$Port/"
  if ($code -eq '200') { $ok = $true; break }
}
if (-not $ok) { Write-Output 'dev server 未启动'; Stop-Process -Id $vite.Id -Force -ErrorAction SilentlyContinue; exit 1 }

$q = if ($Full) { 'full' } else { '1' }
$chrome = 'C:\Program Files (x86)\Google\Chrome\Application\chrome.exe'
$profile = Join-Path $root '.chrome-profile-selfcheck'

try {
  # 用 cmd 重定向: PowerShell 的 > 会把 chrome 的 stdout 吃掉
  $cmd = '"{0}" --headless=new --use-angle=swiftshader --enable-unsafe-swiftshader --disable-dev-shm-usage --hide-scrollbars --user-data-dir="{1}" --window-size=1400,900 --virtual-time-budget=45000 --dump-dom "http://127.0.0.1:{2}/?fresh=1&selftest={3}" > "{4}" 2>nul' -f $chrome, $profile, $Port, $q, $domFile
  cmd /c $cmd | Out-Null

  $dom = Get-Content $domFile -Raw
  $m = [regex]::Match($dom, '(?s)<pre id="selftest-out"[^>]*>(.*?)</pre>')
  if ($m.Success) {
    $text = $m.Groups[1].Value -replace '&lt;', '<' -replace '&gt;', '>' -replace '&amp;', '&'
    Write-Output $text
    if ($text -match 'SELFTEST:FAIL') { exit 1 } else { exit 0 }
  } else {
    Write-Output '自检未产出结果 (页面可能未在预算内完成)'
    exit 1
  }
} finally {
  Stop-Process -Id $vite.Id -Force -ErrorAction SilentlyContinue
}