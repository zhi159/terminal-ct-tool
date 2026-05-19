# Terminal CT - Windows Client Quick Install
# Version: 0.1.0
#
# Usage:
#   irm <GITHUB_RAW_SCRIPT_URL>/install-client-win.ps1 | iex
#
# Or with parameters:
#   $params = @{ ServerUrl = "ws://server:3000/ws/agent"; Token = "your-token" }
#   irm <GITHUB_RAW_SCRIPT_URL>/install-client-win.ps1 | iex -BindingConfig $params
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
# Configuration - Update these before release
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

# =============================================================================
# Main
# =============================================================================
Write-Host ""
Write-Host "=============================================="
Write-Host "  Terminal CT Client Installer"
Write-Host "  Version: ${VERSION}"
Write-Host "=============================================="
Write-Host ""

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
Log-Info "Installing to: $INSTALL_DIR"

# Create installation directory
if (-not (Test-Path $INSTALL_DIR)) {
    New-Item -ItemType Directory -Path $INSTALL_DIR -Force | Out-Null
}

# Download package
$DOWNLOAD_URL = "${GITHUB_RELEASE_URL}/download/v${VERSION}/${PACKAGE_NAME}"
$DOWNLOAD_PATH = "$env:TEMP\$PACKAGE_NAME"

Log-Info "Downloading ${PACKAGE_NAME}..."
Log-Info "URL: ${DOWNLOAD_URL}"

try {
    Invoke-WebRequest -Uri $DOWNLOAD_URL -OutFile $DOWNLOAD_PATH -UseBasicParsing
} catch {
    Log-Error "Download failed. Please check:"
    Log-Error "  1. Version ${VERSION} exists"
    Log-Error "  2. Package ${PACKAGE_NAME} is available"
    Log-Error "  3. Network connectivity"
    Log-Error "  Error: $_"
    exit 1
}

# Extract
Log-Info "Extracting..."
try {
    Expand-Archive -Path $DOWNLOAD_PATH -DestinationPath $INSTALL_DIR -Force
    Remove-Item $DOWNLOAD_PATH
} catch {
    Log-Error "Extraction failed: $_"
    exit 1
}

# Initialize config
$CONFIG_DIR = "$env:USERPROFILE\.terminal-ct\client"
if (-not (Test-Path $CONFIG_DIR)) {
    New-Item -ItemType Directory -Path $CONFIG_DIR -Force | Out-Null
}

$CONFIG_FILE = "$CONFIG_DIR\config.json"
if (-not (Test-Path $CONFIG_FILE)) {
    Log-Info "Creating default config at $CONFIG_FILE..."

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

    @{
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
    } | ConvertTo-Json -Depth 10 | Set-Content -Path $CONFIG_FILE -Encoding UTF8

    Log-Info "Config created with:"
    Log-Info "  Server URL: $ServerUrl"
    Log-Info "  Agent Token: $Token"
    Log-Info "  Machine Name: $MachineName"
}

Write-Host ""
Write-Host "=============================================="
Write-Host "  Installation Complete!"
Write-Host "=============================================="
Write-Host ""
Write-Host "Next steps:"
Write-Host "  1. Run: $INSTALL_DIR\Terminal CT.exe"
Write-Host "  2. Access: http://127.0.0.1:3080/"
Write-Host ""
Write-Host "The client will appear in the system tray when running."
Write-Host ""
