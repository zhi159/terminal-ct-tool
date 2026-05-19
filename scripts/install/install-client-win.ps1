# Terminal CT - Windows Client Quick Install
# Version: 0.1.0
#
# Usage:
#   irm https://raw.githubusercontent.com/zhi159/terminal-ct-tool/main/scripts/install/install-client-win.ps1 | iex
#
# Or with parameters:
#   $params = @{ ServerUrl = "ws://server:3000/ws/agent"; Token = "your-token" }
#   irm https://raw.githubusercontent.com/zhi159/terminal-ct-tool/main/scripts/install/install-client-win.ps1 | iex -BindingConfig $params
#
# Or download and run manually:
#   powershell -ExecutionPolicy Bypass -File install-client-win.ps1
#

param(
    [string]$ServerUrl = "",
    [string]$Token = "",
    [string]$MachineName = ""
)

# =============================================================================
# Configuration
# =============================================================================
$GITHUB_RELEASE_URL = "https://github.com/zhi159/terminal-ct-tool/releases"
$VERSION = "0.1.0"

# =============================================================================
# Functions
# =============================================================================
function Log-Info {
    Write-Host "[INFO] $args" -ForegroundColor Green
}

function Log-Warn {
    Write-Host "[WARN] $args" -ForegroundColor Yellow
}

function Log-Error {
    Write-Host "[ERROR] $args" -ForegroundColor Red
}

function Log-Step {
    Write-Host "[STEP] $args" -ForegroundColor Blue
}

function Test-Command {
    param([string]$Command)
    try {
        Get-Command $Command -ErrorAction Stop | Out-Null
        return $true
    } catch {
        return $false
    }
}

# =============================================================================
# Main
# =============================================================================
Write-Host ""
Write-Host "==============================================" -ForegroundColor Cyan
Write-Host "  Terminal CT Client Installer"
Write-Host "  Version: ${VERSION}"
Write-Host "==============================================" -ForegroundColor Cyan
Write-Host ""

# Check prerequisites
Log-Step "Checking prerequisites..."

if (-not (Test-Command Invoke-WebRequest)) {
    Log-Error "PowerShell's Invoke-WebRequest is not available."
    exit 1
}

Log-Info "Prerequisites OK"

# Detect architecture
$ARCH = $env:PROCESSOR_ARCHITECTURE
if ($ARCH -eq "AMD64") {
    $ARCH_NAME = "win32-x64"
    $PACKAGE_NAME = "terminal-ct-win.zip"
} elseif ($ARCH -eq "ARM64") {
    $ARCH_NAME = "win32-arm64"
    $PACKAGE_NAME = "terminal-ct-win-arm64.zip"
} else {
    Log-Error "Unsupported architecture: $ARCH"
    Log-Error "Supported: AMD64 (x64), ARM64"
    exit 1
}
Log-Info "Detected architecture: $ARCH ($ARCH_NAME)"

# Installation directory
$INSTALL_DIR = if ($env:LOCALAPPDATA) {
    "$env:LOCALAPPDATA\Terminal CT"
} else {
    "$HOME\Terminal CT"
}

Log-Step "Installing to: $INSTALL_DIR"

# Create installation directory
if (-not (Test-Path $INSTALL_DIR)) {
    try {
        New-Item -ItemType Directory -Path $INSTALL_DIR -Force | Out-Null
    } catch {
        Log-Error "Failed to create directory: $INSTALL_DIR"
        Log-Error $_.Exception.Message
        exit 1
    }
}

# Download package
$DOWNLOAD_URL = "${GITHUB_RELEASE_URL}/download/v${VERSION}/${PACKAGE_NAME}"
$DOWNLOAD_PATH = "$env:TEMP\terminal-ct-install-$([guid]::NewGuid().ToString('N')).zip"

Log-Step "Downloading client package..."
Log-Info "URL: ${DOWNLOAD_URL}"

try {
    Invoke-WebRequest -Uri $DOWNLOAD_URL -OutFile $DOWNLOAD_PATH -UseBasicParsing -TimeoutSec 120
} catch {
    Log-Error "Download failed: $_"
    Log-Error "Please check:"
    Log-Error "  1. Version ${VERSION} exists"
    Log-Error "  2. Package ${PACKAGE_NAME} is available"
    Log-Error "  3. Network connectivity"
    exit 1
}

# Extract
Log-Step "Extracting package..."

$EXTRACT_TEMP_DIR = "$env:TEMP\terminal-ct-extract-$([guid]::NewGuid().ToString('N'))"

try {
    Expand-Archive -Path $DOWNLOAD_PATH -DestinationPath $EXTRACT_TEMP_DIR -Force

    # Find and copy contents
    $extractedDir = Get-ChildItem -Path $EXTRACT_TEMP_DIR -Directory | Select-Object -First 1

    if ($extractedDir) {
        Copy-Item -Path (Join-Path $extractedDir.FullName "*") -Destination $INSTALL_DIR -Recurse -Force
    } else {
        Copy-Item -Path "$EXTRACT_TEMP_DIR\*" -Destination $INSTALL_DIR -Recurse -Force
    }

    Remove-Item -Path $DOWNLOAD_PATH -Force -ErrorAction SilentlyContinue
    Remove-Item -Path $EXTRACT_TEMP_DIR -Recurse -Force -ErrorAction SilentlyContinue

} catch {
    Log-Error "Extraction failed: $_"
    Log-Error "Please check if you have write permissions to: $INSTALL_DIR"
    exit 1
}

# Verify installation
Log-Step "Verifying installation..."

$EXE_PATH = Join-Path $INSTALL_DIR "Terminal CT.exe"
if (-not (Test-Path $EXE_PATH)) {
    $EXE_PATH = Get-ChildItem -Path $INSTALL_DIR -Filter "*.exe" -Recurse -ErrorAction SilentlyContinue | Select-Object -First 1 | ForEach-Object { $_.FullName }
}

if (-not $EXE_PATH) {
    Log-Error "Installation verification failed: Terminal CT.exe not found"
    exit 1
}

Log-Info "Found executable: $EXE_PATH"

# Initialize config
Log-Step "Configuring client..."

$CONFIG_DIR = "$env:USERPROFILE\.terminal-ct\client"
if (-not (Test-Path $CONFIG_DIR)) {
    New-Item -ItemType Directory -Path $CONFIG_DIR -Force | Out-Null
}

$CONFIG_FILE = "$CONFIG_DIR\config.json"
if (-not (Test-Path $CONFIG_FILE)) {
    # Use provided values or defaults
    if ([string]::IsNullOrEmpty($ServerUrl)) {
        $ServerUrl = "ws://your-server:3000/ws/agent"
    }
    if ([string]::IsNullOrEmpty($Token)) {
        $Token = "your-agent-token"
    }
    if ([string]::IsNullOrEmpty($MachineName)) {
        $MachineName = $env:COMPUTERNAME
    }

    $config = @{
        server = @{ url = $ServerUrl }
        identity = @{
            bootstrapSecret = $Token
        }
        machine = @{
            displayName = $MachineName
        }
        ui = @{
            enabled = $true
            host = "127.0.0.1"
            port = 3080
        }
    }

    $config | ConvertTo-Json -Depth 10 | Set-Content -Path $CONFIG_FILE -Encoding UTF8

    Log-Info "Config created:"
    Log-Info "  Server URL: $ServerUrl"
    Log-Info "  Agent Token: $Token"
    Log-Info "  Machine Name: $MachineName"
    Log-Info "  Config: $CONFIG_FILE"
} else {
    Log-Info "Config already exists: $CONFIG_FILE"
}

Write-Host ""
Write-Host "==============================================" -ForegroundColor Cyan
Write-Host "  Installation Complete!"
Write-Host "==============================================" -ForegroundColor Cyan
Write-Host ""
Write-Host "Next steps:"
Write-Host "  1. Run: $INSTALL_DIR\Terminal CT.exe"
Write-Host "  2. Access: http://127.0.0.1:3080/"
Write-Host ""
Write-Host "The client will appear in the system tray when running."
Write-Host ""
Write-Host "Config location: $CONFIG_FILE"
Write-Host ""
