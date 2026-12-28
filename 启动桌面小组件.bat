@echo off
chcp 65001 >nul
cd /d "%~dp0"
if exist "desktop\dist\win-unpacked\外卖查询助手.exe" (
  start "" "desktop\dist\win-unpacked\外卖查询助手.exe"
  exit /b 0
)
for %%F in ("desktop\dist\waimai-assistant-desktop-*-portable.exe" "desktop\dist\外卖查询助手-桌面小组件-*-portable.exe") do (
  start "" "%%~fF"
  exit /b 0
)
if exist "desktop\node_modules\.bin\electron.cmd" (
  start "" /B cmd /c "cd /d "%~dp0desktop" && npx --no-install electron ."
  exit /b 0
)
echo 请先在 desktop 目录运行 npm install 安装桌面组件依赖。
pause
