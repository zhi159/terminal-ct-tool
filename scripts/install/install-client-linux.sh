#!/bin/bash
#
# Terminal CT - Linux/macOS Client Quick Install
# Version: 0.1.0
#
# Usage:
#   curl -fsSL <GITHUB_RAW_SCRIPT_URL>/install-client-linux.sh | bash
#
# Or with parameters:
#   curl -fsSL <GITHUB_RAW_SCRIPT_URL>/install-client-linux.sh | bash -s -- --server-url "ws://server:3000/ws/agent" --token "your-agent-token"
#
# Or download and run manually:
#   chmod +x install-client-linux.sh
#   ./install-client-linux.sh
#

set -e

# =============================================================================
# Configuration - Update these before release
# =============================================================================
GITHUB_RELEASE_URL="https://github.com/zhi159/terminal-ct-tool/releases"
VERSION="0.1.0"

# =============================================================================
# Colors
# =============================================================================
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
NC='\033[0m' # No Color

# =============================================================================
# Functions
# =============================================================================
log_info() {
    echo -e "${GREEN}[INFO]${NC} $1"
}

log_warn() {
    echo -e "${YELLOW}[WARN]${NC} $1"
}

log_error() {
    echo -e "${RED}[ERROR]${NC} $1"
}

check_command() {
    if ! command -v $1 &> /dev/null; then
        log_error "$1 is required but not installed."
        exit 1
    fi
}

# =============================================================================
# Parse arguments
# =============================================================================
SERVER_URL=""
AGENT_TOKEN=""
MACHINE_NAME=$(hostname)

while [[ $# -gt 0 ]]; do
    case $1 in
        --server-url)
            SERVER_URL="$2"
            shift 2
            ;;
        --token)
            AGENT_TOKEN="$2"
            shift 2
            ;;
        --name)
            MACHINE_NAME="$2"
            shift 2
            ;;
        *)
            shift
            ;;
    esac
done

# =============================================================================
# Main
# =============================================================================
main() {
    echo ""
    echo "=============================================="
    echo "  Terminal CT Client Installer"
    echo "  Version: ${VERSION}"
    echo "=============================================="
    echo ""

    # Check prerequisites
    log_info "Checking prerequisites..."
    check_command "curl"
    check_command "tar"

    # Detect OS
    OS=$(uname -s)
    case $OS in
        Linux)
            PACKAGE_NAME="terminal-ct-linux-x64.tar.gz"
            ;;
        Darwin)
            PACKAGE_NAME="terminal-ct-mac.tar.gz"
            ;;
        *)
            log_error "Unsupported OS: $OS"
            log_error "Supported: Linux, macOS"
            exit 1
            ;;
    esac
    log_info "Detected OS: $OS"

    # Installation directory
    INSTALL_DIR="${INSTALL_DIR:-$HOME/terminal-ct}"
    log_info "Installing to: $INSTALL_DIR"

    mkdir -p "$INSTALL_DIR"
    cd "$INSTALL_DIR"

    # Download client package
    DOWNLOAD_URL="${GITHUB_RELEASE_URL}/download/v${VERSION}/${PACKAGE_NAME}"

    log_info "Downloading ${PACKAGE_NAME}..."
    log_info "URL: ${DOWNLOAD_URL}"

    if ! curl -fSL "$DOWNLOAD_URL" -o "$PACKAGE_NAME"; then
        log_error "Download failed. Please check:"
        log_error "  1. Version ${VERSION} exists"
        log_error "  2. Package ${PACKAGE_NAME} is available"
        log_error "  3. Network connectivity"
        exit 1
    fi

    # Extract
    log_info "Extracting..."
    tar -xzf "$PACKAGE_NAME"
    rm -f "$PACKAGE_NAME"

    # Check Node.js
    if ! command -v node &> /dev/null; then
        log_warn "Node.js is not installed."
        log_warn "Please install Node.js 22+ from: https://nodejs.org/"
    else
        NODE_VERSION=$(node -v | cut -d'v' -f2 | cut -d'.' -f1)
        if [ "$NODE_VERSION" -lt 22 ]; then
            log_warn "Node.js version is too old. Please upgrade to Node.js 22+"
        fi
    fi

    # Initialize config
    CONFIG_DIR="$HOME/.terminal-ct/agent"
    mkdir -p "$CONFIG_DIR"

    if [ ! -f "$CONFIG_DIR/config.json" ]; then
        log_info "Creating default config at $CONFIG_DIR/config.json..."

        # Use provided values or defaults
        SERVER_URL="${SERVER_URL:-ws://your-server:3000/ws/agent}"
        AGENT_TOKEN="${AGENT_TOKEN:-your-agent-token}"
        MACHINE_NAME="${MACHINE_NAME:-$(hostname)}"

        cat > "$CONFIG_DIR/config.json" <<EOF
{
  "server": {
    "url": "${SERVER_URL}"
  },
  "identity": {
    "bootstrapSecret": "${AGENT_TOKEN}"
  },
  "machine": {
    "displayName": "${MACHINE_NAME}"
  },
  "ui": {
    "enabled": true,
    "host": "127.0.0.1",
    "port": 3080
  }
}
EOF
        log_info "Config created with:"
        log_info "  Server URL: ${SERVER_URL}"
        log_info "  Agent Token: ${AGENT_TOKEN}"
        log_info "  Machine Name: ${MACHINE_NAME}"
    fi

    echo ""
    echo "=============================================="
    echo "  Installation Complete!"
    echo "=============================================="
    echo ""
    echo "Next steps:"
    echo "  1. Run: node $INSTALL_DIR/src/client/index.js"
    echo "     Or:   cd $INSTALL_DIR && npm run client:home"
    echo "  2. Access: http://127.0.0.1:3080/"
    echo ""
    echo "For auto-start, add to your shell profile (~/.bashrc or ~/.zshrc):"
    echo "  export TERMINAL_CT_HOME=$CONFIG_DIR"
    echo ""
}

main "$@"
