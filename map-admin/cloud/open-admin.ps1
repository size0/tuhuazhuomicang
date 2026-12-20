$ErrorActionPreference = 'Stop'
$pictureCredential = Join-Path $env:LOCALAPPDATA 'PictureHideAndSeek/cloud-admin.credential.xml'
if (-not (Test-Path -LiteralPath $pictureCredential)) { throw '这台电脑当前用户没有保存后台凭据。' }
$pictureAdmin = Import-Clixml -LiteralPath $pictureCredential
Set-Clipboard -Value $pictureAdmin.GetNetworkCredential().Password
Start-Process 'https://cloud1-d0grtbb8icb8aa9ba-1536624519.ap-shanghai.app.tcloudbase.com/picture-admin/'
Write-Output '后台账号为 admin，密码已复制。登录后可清空剪贴板。'
