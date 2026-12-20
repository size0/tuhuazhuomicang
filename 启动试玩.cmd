@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo 请打开 http://127.0.0.1:4173
echo 如已有试玩服务运行，直接打开网址即可。
node tools/serve.mjs
pause
