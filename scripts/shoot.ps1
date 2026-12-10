# 一次性启动 Vite → 批量截图 → 关掉 Vite (避免留下僵尸 dev server)
# 用法: pwsh -File scripts/shoot.ps1 -Tag f1 -Elev 28 -Azim 20 -Presets rose,peony
param(
  [string]$Tag = 'shot',
  [int]$Elev = 26,
  [int]$Azim = 18,
  [string]$Presets = '',
  [int]$Crop = 640,
  [int]$Port = 5183,
  [string]$Win = '1600,1000',
  [string]$Extra = ''
)

$root = Split-Path -Parent $PSScriptRoot
Set-Location $root
$shots = Join-Path $root '.shots'
New-Item -ItemType Directory -Force -Path $shots | Out-Null

# 端口必须干净: 否则新 vite 起不来, chrome 会连到上一次残留的 dev server 上,
# 表现是"截图永远不返回"或"截出纯黑帧", 而且很容易误判成渲染代码有问题。
$busy = (netstat -ano | Select-String "LISTENING" | Select-String ":$Port\s")
if ($busy) { Write-Output "端口 $Port 已被占用, 请换 -Port 或先清掉残留 dev server"; exit 2 }

$list = if ($Presets) { $Presets -split ',' | Where-Object { $_ } } else {
  @('rose', 'peony', 'cherry', 'lily', 'tulip', 'sunflower', 'chrysanthemum', 'lotus', 'camellia', 'dahlia')
}

$vite = Start-Process -FilePath "node" -ArgumentList "node_modules\vite\bin\vite.js", "--port", $Port, "--strictPort" `
  -PassThru -WindowStyle Hidden -RedirectStandardOutput (Join-Path $root '.vite.out.log') -RedirectStandardError (Join-Path $root '.vite.err.log')

$ok = $false
# 冷启动时 vite 预构建依赖可能要 20s 以上, 等够 60s
for ($i = 0; $i -lt 150; $i++) {
  Start-Sleep -Milliseconds 400
  $code = & curl.exe -s -o NUL -w "%{http_code}" --max-time 3 "http://127.0.0.1:$Port/"
  if ($code -eq '200') { $ok = $true; break }
}
if (-not $ok) { Write-Output 'dev server 未启动'; Stop-Process -Id $vite.Id -Force -ErrorAction SilentlyContinue; exit 1 }

$chrome = 'C:\Program Files (x86)\Google\Chrome\Application\chrome.exe'
Add-Type -AssemblyName System.Drawing

try {
  foreach ($p in $list) {
    $png = Join-Path $shots "$Tag-$p.png"
    $profile = Join-Path $root ".chrome-profile-$Tag-$p"
    # freeze=6: swiftShader 软件光栅化一帧要几十秒, 帧数必须压到最低;
# aa=0 关掉 MSAA, 否则软件光栅化会在多重采样上再翻几倍开销
$url = "http://127.0.0.1:$Port/?fresh=1&freeze=26&aa=0&preset=$p&frame=head&elev=$Elev&azim=$Azim$Extra"
    & $chrome --headless=new --use-angle=swiftshader --enable-unsafe-swiftshader `
      --disable-dev-shm-usage --hide-scrollbars --user-data-dir="$profile" `
      --window-size=$Win --virtual-time-budget=9000 --screenshot="$png" "$url" 2>&1 | Out-Null

    if (Test-Path $png) {
      $src = [System.Drawing.Image]::FromFile($png)
      $x = 348 + [int]((($src.Width - 348) - $Crop) / 2)
      $y = 120
      $h = [Math]::Min($Crop, $src.Height - $y)
      $rect = New-Object System.Drawing.Rectangle($x, $y, $Crop, $h)
      $bmp = New-Object System.Drawing.Bitmap($Crop, $h)
      $g = [System.Drawing.Graphics]::FromImage($bmp)
      $g.DrawImage($src, (New-Object System.Drawing.Rectangle(0, 0, $Crop, $h)), $rect, [System.Drawing.GraphicsUnit]::Pixel)
      $bmp.Save((Join-Path $shots "$Tag-$p-crop.png"))
      $g.Dispose(); $bmp.Dispose(); $src.Dispose()
      Write-Output "$p ok"
    } else {
      Write-Output "$p failed"
    }
  }
} finally {
  Stop-Process -Id $vite.Id -Force -ErrorAction SilentlyContinue
}