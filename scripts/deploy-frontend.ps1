<#
.SYNOPSIS
    一键部署 utiny-kie 前端到 Trae 托管平台。

.DESCRIPTION
    固化"拉取最新代码 -> build -> 准备源目录 -> 调 trae-deploy CLI 创建部署 -> 等待完成"
    这条链路，避免手工操作导致"部署旧快照"的问题。

    前置条件：
      - .env.production 已配置 VITE_OCR_PROVIDER=remote 与 VITE_OCR_ENDPOINT
      - pnpm / node 在 PATH 中
      - Trae 部署 CLI 已授权（首次使用若提示登录，按指引完成）

.PARAMETER SkipPull
    跳过 git pull（本地有未提交改动、不想拉远程时用）。

.EXAMPLE
    powershell -ExecutionPolicy Bypass -File .\scripts\deploy-frontend.ps1
    powershell -ExecutionPolicy Bypass -File .\scripts\deploy-frontend.ps1 -SkipPull
#>

[CmdletBinding()]
param(
    [switch]$SkipPull
)

$ErrorActionPreference = 'Stop'

# --- 固定配置（与当前站点绑定；换站点时改这里） ---
$SiteId        = '37ovkxitbm9hlupnu02'
$SiteUrl       = 'https://37ovkxitbm9hlupnu02.traesite.cn'
$AppTags       = '123,289'
$Title         = 'utiny-kie 前端一键部署'
$Description   = '通过 scripts/deploy-frontend.ps1 自动部署：拉最新代码 -> build -> 上传。endpoint 指向 Railway 后端。'

$TraeCli       = 'C:\Users\Fz\.trae-cn\plugins\trae-remote-official\deployment\0.0.43\skills\deployment\bin\win32-x64\trae-deploy.exe'
$PrepareScript = 'C:\Users\Fz\.trae-cn\plugins\trae-remote-official\deployment\0.0.43\skills\deployment\scripts\prepare-static-function.mjs'

$ProjectRoot   = Split-Path -Parent $PSScriptRoot

function Step($msg) { Write-Host "`n=== $msg ===" -ForegroundColor Cyan }
function Ok($msg)   { Write-Host "  [OK] $msg" -ForegroundColor Green }
function Die($msg)  { Write-Host "  [FAIL] $msg" -ForegroundColor Red; exit 1 }

# --- 0. 前置检查 ---
Step "0/6 前置检查"
if (-not (Test-Path $TraeCli))       { Die "Trae 部署 CLI 不存在: $TraeCli" }
if (-not (Test-Path (Join-Path $ProjectRoot '.env.production'))) {
    Die ".env.production 不存在。请先创建，至少包含 VITE_OCR_PROVIDER=remote 与 VITE_OCR_ENDPOINT"
}
if (-not (Get-Command pnpm.cmd -ErrorAction SilentlyContinue)) { Die "pnpm.cmd 不在 PATH 中" }
Ok "CLI / .env.production / pnpm 都就绪"

# --- 1. 拉最新代码 ---
Step "1/6 拉取最新代码"
if ($SkipPull) {
    Write-Host "  跳过 git pull（-SkipPull）"
} else {
    Push-Location $ProjectRoot
    try {
        git pull origin main
        if ($LASTEXITCODE -ne 0) { Die "git pull 失败" }
    } finally { Pop-Location }
    Ok "已同步 origin/main"
}

# --- 2. build ---
Step "2/6 pnpm build"
Push-Location $ProjectRoot
try {
    pnpm.cmd build
    if ($LASTEXITCODE -ne 0) { Die "pnpm build 失败（vue-tsc 或 vite 报错）" }
} finally { Pop-Location }
Ok "dist/ 已生成"

# --- 3. 准备临时源目录 ---
Step "3/6 准备临时源目录"
$sourceDir = Join-Path ([System.IO.Path]::GetTempPath()) ("trae-deploy-" + [guid]::NewGuid().ToString("N"))
$publicDir = Join-Path $sourceDir 'public'
New-Item -ItemType Directory -Path $publicDir | Out-Null
Copy-Item -Path (Join-Path $ProjectRoot 'dist\*') -Destination $publicDir -Recurse
Ok "源目录: $sourceDir"

# --- 4. 大文件路由（静态 >50MB 时自动转 function-web） ---
Step "4/6 处理静态产物（必要时路由到 function-web）"
$prepareOutput = node $PrepareScript --source-dir $sourceDir | Out-String
$prepareOutput = $prepareOutput.Trim()
Write-Host "  $prepareOutput"

# 解析 prepare-static-function.mjs 的 JSON 输出
try {
    $parsed = $prepareOutput | ConvertFrom-Json
    if (-not $parsed.ok) { Die "prepare-static-function 失败: $prepareOutput" }
    $deploySourceDir    = $parsed.data.source_dir
    $executionConfig    = $parsed.data.execution_config
    $deployType          = $parsed.data.deploy_type
} catch {
    Die "无法解析 prepare 输出: $_"
}
Ok "deploy_type=$deployType, file_count=$($parsed.data.file_count), size=$([math]::Round($parsed.data.total_size_bytes/1MB,2))MB"

# --- 5. 创建部署 ---
Step "5/6 创建 deployment"
# 直接拼成完整命令行字符串，避免 PowerShell 数组展开把整段当单个参数传
$cmdLine = ' "' + $TraeCli + '" deployments create ' +
    "--site-id $SiteId " +
    "--title `"$Title`" " +
    "--description `"$Description`" " +
    "--type $deployType " +
    "--source-dir `"$deploySourceDir`" " +
    "--execution-config `"$executionConfig`" " +
    "--app-tags $AppTags"
& cmd.exe /d /s /c $cmdLine
if ($LASTEXITCODE -ne 0) { Die "deployments create 失败" }

# 提取 deployment_id（CLI 输出的最后一行是 JSON）
# 上面 cmd 已经把 JSON 打到 stdout 了，这里从输出里抓
# （简单做法：再跑一次 deployments list 拿最新一条的 ID）
Step "提取 deployment_id"
$listOutput = & cmd.exe /d /s /c "`"$TraeCli`" deployments list --site-id $SiteId" | Out-String
try {
    $listParsed = $listOutput | ConvertFrom-Json
    $latest = $listParsed.data.items | Select-Object -First 1
    $deploymentId = $latest.deployment_id
} catch {
    Die "无法从 deployments list 解析最新 deployment_id"
}
if (-not $deploymentId) { Die "找不到最新 deployment_id" }
Ok "deployment_id = $deploymentId"

# --- 6. 等待完成（deployments wait 默认 60s 超时；循环等到终态） ---
Step "6/6 等待部署完成（可能 1~3 分钟）"
$maxAttempts = 6   # 6 * 60s = 最多 6 分钟
$terminal = $false
for ($i = 1; $i -le $maxAttempts; $i++) {
    Write-Host "  wait 尝试 $i/$maxAttempts ..."
    $waitOutput = & cmd.exe /d /s /c "`"$TraeCli`" deployments wait --deployment-id $deploymentId" | Out-String
    try {
        $waitParsed = $waitOutput | ConvertFrom-Json
        $reason = $waitParsed.data.wait_reason
        $status = $waitParsed.data.deployment.status
        Write-Host "  wait_reason=$reason  status=$status"
        if ($reason -eq 'terminal') {
            $terminal = $true
            if ($status -ne 9) {
                Die "部署到达终态但 status=$status（非成功）。请查看控制台日志"
            }
            break
        }
        # timeout：还在 active，继续等
    } catch {
        Die "无法解析 wait 输出: $_"
    }
}
if (-not $terminal) {
    Die "等待 $($maxAttempts*60)s 后仍未到终态。手动到控制台看状态"
}
Ok "部署成功（status=9）"

# --- 清理临时目录 ---
Remove-Item -Recurse -Force $sourceDir -ErrorAction SilentlyContinue
Remove-Item -Recurse -Force $deploySourceDir -ErrorAction SilentlyContinue

Write-Host "`n==========================================" -ForegroundColor Cyan
Write-Host " 部署完成" -ForegroundColor Green
Write-Host " 站点: $SiteUrl" -ForegroundColor Green
Write-Host " Deployment ID: $deploymentId" -ForegroundColor Green
Write-Host "==========================================`n" -ForegroundColor Cyan
Write-Host "提示: 浏览器请用 Ctrl+F5 强刷，避免旧 JS 缓存。" -ForegroundColor Yellow
