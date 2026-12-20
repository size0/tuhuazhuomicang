param([Parameter(Mandatory)][string]$Destination)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$destinationPath = [System.IO.Path]::GetFullPath($Destination)
if (Test-Path -LiteralPath $destinationPath) { throw 'Choose a new staging directory.' }

$folders = @{
    'coop-server' = @('server.mjs', 'collection-ranking.mjs', 'package.json', 'package-lock.json')
    'wechat-minigame/src' = @('rounds.js', 'logic.js', 'daily.js', 'coop.js', 'published-map-format.js')
    'wechat-minigame/assets' = @('levels.js', 'reviewed-levels.js', 'daily-layout.js', 'tutorial-classroom.js')
}
foreach ($folder in $folders.Keys) {
    $target = New-Item -ItemType Directory -Path (Join-Path $destinationPath $folder) -Force
    foreach ($file in $folders[$folder]) {
        Copy-Item -LiteralPath (Join-Path (Join-Path $root $folder) $file) -Destination $target.FullName
    }
}
Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'Dockerfile') -Destination $destinationPath
Write-Output $destinationPath
