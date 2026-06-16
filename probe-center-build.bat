@echo off
echo Building probe-center...
set CGO_ENABLED=0
go build -o probe-center.exe .
if %errorlevel% neq 0 (
    echo Build failed.
    pause
    exit /b 1
)
echo Build success: probe-center.exe
pause
