param([switch]$Update)

$ErrorActionPreference = 'Stop'
$pictureEnv = 'cloud1-d0grtbb8icb8aa9ba'
$pictureOrigin = 'https://cloud1-d0grtbb8icb8aa9ba-1536624519.ap-shanghai.app.tcloudbase.com'
$pictureCredentialDirectory = Join-Path $env:LOCALAPPDATA 'PictureHideAndSeek'
$pictureCredential = Join-Path $pictureCredentialDirectory 'cloud-admin.credential.xml'
$pictureStage = Join-Path ([IO.Path]::GetTempPath()) ('picture-admin-' + [guid]::NewGuid().ToString('N'))
$pictureSource = Join-Path $pictureStage 'picture-admin'
New-Item -ItemType Directory -Path $pictureStage, $pictureSource -ErrorAction Stop | Out-Null
try {
    if (-not (Test-Path -LiteralPath $pictureCredential)) {
        if ($Update) { throw '部署更新所需的本机管理员凭据不存在。' }
        New-Item -ItemType Directory -Path $pictureCredentialDirectory -Force | Out-Null
        $picturePassword = ConvertTo-SecureString ([Convert]::ToHexString([Security.Cryptography.RandomNumberGenerator]::GetBytes(24)).ToLowerInvariant()) -AsPlainText -Force
        [pscredential]::new('admin', $picturePassword) | Export-Clixml -LiteralPath $pictureCredential
    }
    $pictureAdmin = Import-Clixml -LiteralPath $pictureCredential
    $pictureAuth = 'Basic ' + [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes('admin:' + $pictureAdmin.GetNetworkCredential().Password))
    $pictureDigest = [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData([Text.Encoding]::UTF8.GetBytes($pictureAuth))).ToLowerInvariant()
    $pictureKey = [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData([Text.Encoding]::UTF8.GetBytes('assets:' + $pictureAuth))).ToLowerInvariant()
    $pictureAdminDir = Join-Path $pictureSource 'map-admin'
    $pictureAssetsDir = Join-Path $pictureSource 'wechat-minigame/assets'
    $pictureGeometryDir = Join-Path $pictureSource 'game'
    New-Item -ItemType Directory -Path $pictureAdminDir, $pictureAssetsDir, $pictureGeometryDir | Out-Null
    $pictureRepo = Split-Path (Split-Path $PSScriptRoot)
    $pictureAppId = (Get-Content -LiteralPath (Join-Path $pictureRepo 'wechat-minigame/project.config.json') -Raw | ConvertFrom-Json).appid
    foreach ($pictureFile in @('server.mjs', 'store.mjs', 'validation.mjs', 'analytics-rules.mjs', 'public')) {
        Copy-Item -LiteralPath (Join-Path $pictureRepo "map-admin/$pictureFile") -Destination $pictureAdminDir -Recurse
    }
    foreach ($pictureFile in @('levels.js', 'reviewed-levels.js', 'daily-layout.js')) {
        Copy-Item -LiteralPath (Join-Path $pictureRepo "wechat-minigame/assets/$pictureFile") -Destination $pictureAssetsDir
    }
    Copy-Item -LiteralPath (Join-Path $pictureRepo 'game/geometry.js') -Destination $pictureGeometryDir
    '{"type":"module"}' | Set-Content -LiteralPath (Join-Path $pictureGeometryDir 'package.json') -Encoding utf8
    $pictureCloudDir = Join-Path $pictureAdminDir 'cloud'
    New-Item -ItemType Directory -Path $pictureCloudDir | Out-Null
    foreach ($pictureFile in @('index.cjs', 'collections.mjs', 'analytics.mjs', 'maps.mjs', 'uploads.mjs', 'game-maps.mjs')) {
        Copy-Item -LiteralPath (Join-Path $PSScriptRoot $pictureFile) -Destination $pictureCloudDir
    }
    Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'package.json') -Destination $pictureSource
    "module.exports = require('./map-admin/cloud/index.cjs');" | Set-Content -LiteralPath (Join-Path $pictureSource 'index.js') -Encoding utf8
    $picturePngModule = Join-Path $pictureRepo 'map-admin/node_modules/pngjs'
    if (-not (Test-Path -LiteralPath (Join-Path $picturePngModule 'package.json'))) {
        throw '缺少后台依赖，请先在 map-admin 运行 npm ci。'
    }
    $pictureStagedModules = Join-Path $pictureSource 'node_modules'
    New-Item -ItemType Directory -Path $pictureStagedModules | Out-Null
    Copy-Item -LiteralPath $picturePngModule -Destination $pictureStagedModules -Recurse
    $pictureServerModule = ([uri](Join-Path $pictureAdminDir 'server.mjs')).AbsoluteUri
    $pictureMapsModule = ([uri](Join-Path $pictureCloudDir 'maps.mjs')).AbsoluteUri
    & node --input-type=module -e 'await import(process.argv[1]); await import(process.argv[2]);' $pictureServerModule $pictureMapsModule
    if ($LASTEXITCODE -ne 0) { throw '部署包的本地模块加载检查失败。' }
    @{
        envId = $pictureEnv
        functionRoot = '.'
        functions = @(@{
            name = 'picture-admin'
            handler = 'index.main'
            runtime = 'Nodejs20.19'
            timeout = 45
            memorySize = 512
            envVariables = @{
                PICTURE_ADMIN_ORIGIN = $pictureOrigin
                PICTURE_ADMIN_DIGEST = $pictureDigest
                PICTURE_ADMIN_ASSET_KEY = $pictureKey
                PICTURE_ADMIN_BUCKET_ROOT = 'cloud://cloud1-d0grtbb8icb8aa9ba.636c-cloud1-d0grtbb8icb8aa9ba-1536624519/'
                PICTURE_CLOUD_ENV = $pictureEnv
                PICTURE_GAME_APPID = $pictureAppId
            }
        })
    } | ConvertTo-Json -Depth 8 | Set-Content -LiteralPath (Join-Path $pictureStage 'cloudbaserc.json') -Encoding utf8
    $pictureArgs = @('--offline', '--yes', '--ignore-scripts', '--registry=https://registry.npmjs.org', '--package=@cloudbase/cli@3.9.4',
        '--', 'tcb', 'fn', 'deploy', 'picture-admin', '--dir', $pictureSource, '--cwd', $pictureStage,
        '--runtime', 'Nodejs20.19', '--install-dependency', 'true', '-r', 'ap-shanghai', '-e', $pictureEnv, '--json')
    if ($Update) { $pictureArgs += '--force' }
    & npm exec @pictureArgs
    if ($LASTEXITCODE -ne 0) { throw "云函数部署退出码 $LASTEXITCODE。" }
} finally {
    $pictureResolvedStage = (Resolve-Path -LiteralPath $pictureStage).Path
    $pictureTempRoot = (Resolve-Path -LiteralPath ([IO.Path]::GetTempPath())).Path
    if ((Split-Path $pictureResolvedStage) -eq $pictureTempRoot -and (Split-Path $pictureResolvedStage -Leaf) -match '^picture-admin-[a-f0-9]{32}$') {
        Remove-Item -LiteralPath $pictureResolvedStage -Recurse -Force
    }
}
