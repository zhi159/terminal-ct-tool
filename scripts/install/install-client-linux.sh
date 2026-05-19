#!/bin/bash
#
# Terminal CT - Linux/macOS Client Quick Install
# Version: 0.1.0
#
# Usage:
#   curl -fsSL https://raw.githubusercontent.com/zhi159/terminal-ct-tool/main/scripts/install/install-client-linux.sh | bash
#
# Or with parameters:
#   curl -fsSL https://raw.githubusercontent.com/zhi159/terminal-ct-tool/main/scripts/install/install-client-linux.sh | bash -s -- --server-url "ws://server:3000/ws/agent" --token "your-agent-token"
#
# Or download and run manually:
#   chmod +x install-client-linux.sh
#   ./install-client-linux.sh
#

set -e

# =============================================================================
# Configuration
# =============================================================================
GITHUB_RELEASE_URL="https://github.com/zhi159/terminal-ct-tool/releases"
VERSION="0.1.0"
REQUIRED_NODE_VERSION=22

# =============================================================================
# Colors
# =============================================================================
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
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

log_step() {
    echo -e "${BLUE}[STEP]${NC} $1"
}

# =============================================================================
# Check if command exists
# =============================================================================
check_command() {
    if ! command -v $1 &> /dev/null; then
        return 1
    fi
    return 0
}

# =============================================================================
# Get Node.js version number (e.g., "22" from "v22.3.0")
# =============================================================================
get_node_version() {
    node -v 2>/dev/null | cut -d'v' -f2 | cut -d'.' -f1 || echo "0"
}

# =============================================================================
# Check if Node.js is installed and meets version requirement
# =============================================================================
check_node() {
    if ! check_command node; then
        return 1  # Not installed
    fi

    local current_version=$(get_node_version)
    if [ "$current_version" -lt "$REQUIRED_NODE_VERSION" ]; then
        return 2  # Version too old
    fi

    return 0  # OK
}

# =============================================================================
# Install Node.js via nvm (Node Version Manager)
# =============================================================================
install_node_nvm() {
    log_info "Installing Node.js ${REQUIRED_NODE_VERSION}+ via nvm..."

    # Check if nvm is available
    if check_command nvm; then
        log_info "Using existing nvm..."
        nvm install ${REQUIRED_NODE_VERSION}
        nvm use ${REQUIRED_NODE_VERSION}
        nvm alias default ${REQUIRED_NODE_VERSION}
        return 0
    fi

    # Check if nvm is loaded in shell profile
    export NVM_DIR="$HOME/.nvm"
    if [ -s "$NVM_DIR/nvm.sh" ]; then
        log_info "Loading nvm from profile..."
        \. "$NVM_DIR/nvm.sh"
        nvm install ${REQUIRED_NODE_VERSION}
        nvm use ${REQUIRED_NODE_VERSION}
        nvm alias default ${REQUIRED_NODE_VERSION}
        return 0
    fi

    return 1
}

# =============================================================================
# Install Node.js via direct download (fallback)
# =============================================================================
install_node_direct() {
    log_info "Installing Node.js ${REQUIRED_NODE_VERSION}.x via direct download..."

    local NODE_URL=""
    local ARCH=$(uname -m)
    local OS=$(uname -s)

    case $OS in
        Linux)
            case $ARCH in
                x86_64)
                    NODE_URL="https://nodejs.org/dist/v${REQUIRED_NODE_VERSION}.x/node-v${REQUIRED_NODE_VERSION}.x-linux-x64.tar.gz"
                    ;;
                aarch64|arm64)
                    NODE_URL="https://nodejs.org/dist/v${REQUIRED_NODE_VERSION}.x/node-v${REQUIRED_NODE_VERSION}.x-linux-arm64.tar.gz"
                    ;;
                *)
                    log_error "Unsupported architecture: $ARCH"
                    return 1
                    ;;
            esac
            ;;
        Darwin)
            case $ARCH in
                x86_64)
                    NODE_URL="https://nodejs.org/dist/v${REQUIRED_NODE_VERSION}.x/node-v${REQUIRED_NODE_VERSION}.x-darwin-x64.tar.gz"
                    ;;
                arm64)
                    NODE_URL="https://nodejs.org/dist/v${REQUIRED_NODE_VERSION}.x/node-v${REQUIRED_NODE_VERSION}.x-darwin-arm64.tar.gz"
                    ;;
                *)
                    log_error "Unsupported architecture: $ARCH"
                    return 1
                    ;;
            esac
            ;;
        *)
            log_error "Unsupported OS: $OS"
            return 1
            ;;
    esac

    log_info "Downloading Node.js from $NODE_URL..."

    local NODE_TARBALL="/tmp/node-v${REQUIRED_NODE_VERSION}.x-$$-$(date +%s).tar.gz"

    if ! curl -fSL "$NODE_URL" -o "$NODE_TARBALL"; then
        log_error "Failed to download Node.js"
        rm -f "$NODE_TARBALL"
        return 1
    fi

    log_info "Extracting to /usr/local..."
    sudo tar -xzf "$NODE_TARBALL" -C /usr/local --strip-components=1
    rm -f "$NODE_TARBALL"

    log_info "Node.js $(node -v) installed successfully"
    return 0
}

# =============================================================================
# Install Node.js
# =============================================================================
install_node() {
    log_step "Installing Node.js ${REQUIRED_NODE_VERSION}+..."

    # Try nvm first
    if install_node_nvm; then
        return 0
    fi

    log_warn "nvm not available, trying direct installation..."

    # Fallback to direct download
    if install_node_direct; then
        return 0
    fi

    log_error "Failed to install Node.js automatically."
    log_error "Please install Node.js ${REQUIRED_NODE_VERSION}+ manually from: https://nodejs.org/"
    return 1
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

    # Check basic prerequisites
    log_step "Checking basic prerequisites..."
    check_command "curl" || { log_error "curl is required but not installed."; exit 1; }
    check_command "tar" || { log_error "tar is required but not installed."; exit 1; }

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

    # Check Node.js
    log_step "Checking Node.js..."
    if check_node; then
        log_info "Node.js $(node -v) is already installed"
    else
        local node_status=$?
        if [ $node_status -eq 1 ]; then
            log_warn "Node.js is not installed"
        else
            log_warn "Node.js version is too old (requires ${REQUIRED_NODE_VERSION}+)"
        fi

        if ! install_node; then
            exit 1
        fi
    fi

    # Installation directory
    INSTALL_DIR="${INSTALL_DIR:-$HOME/terminal-ct}"
    log_step "Installing to: $INSTALL_DIR"

    mkdir -p "$INSTALL_DIR"
    cd "$INSTALL_DIR"

    # Download client package
    DOWNLOAD_URL="${GITHUB_RELEASE_URL}/download/v${VERSION}/${PACKAGE_NAME}"

    log_step "Downloading client package..."
    log_info "URL: ${DOWNLOAD_URL}"

    if ! curl -fSL "$DOWNLOAD_URL" -o "$PACKAGE_NAME"; then
        log_error "Download failed. Please check:"
        log_error "  1. Version ${VERSION} exists"
        log_error "  2. Package ${PACKAGE_NAME} is available"
        log_error "  3. Network connectivity"
        exit 1
    fi

    log_step "Extracting package..."
    tar -xzf "$PACKAGE_NAME"
    rm -f "$PACKAGE_NAME"

    # Find the extracted directory
    EXTRACTED_DIR=$(ls -d terminal-ct-*/ 2>/dev/null | head -1 | tr -d '/')

    if [ -n "$EXTRACTED_DIR" ] && [ -d "$EXTRACTED_DIR" ]; then
        log_info "Extracted to: $EXTRACTED_DIR"
    fi

    # Initialize config
    log_step "Configuring client..."
    CONFIG_DIR="$HOME/.terminal-ct/agent"
    mkdir -p "$CONFIG_DIR"

    if [ ! -f "$CONFIG_DIR/config.json" ]; then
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
        log_info "Config created:"
        log_info "  Server URL: ${SERVER_URL}"
        log_info "  Agent Token: ${AGENT_TOKEN}"
        log_info "  Machine Name: ${MACHINE_NAME}"
        log_info "  Config: $CONFIG_DIR/config.json"
    else
        log_info "Config already exists: $CONFIG_DIR/config.json"
    fi

    # Find the actual client source directory
    CLIENT_SRC_DIR=""
    if [ -n "$EXTRACTED_DIR" ] && [ -d "$INSTALL_DIR/$EXTRACTED_DIR/src/client" ]; then
        CLIENT_SRC_DIR="$INSTALL_DIR/$EXTRACTED_DIR"
    elif [ -d "$INSTALL_DIR/src/client" ]; then
        CLIENT_SRC_DIR="$INSTALL_DIR"
    fi

    echo ""
    echo "=============================================="
    echo "  Installation Complete!"
    echo "=============================================="
    echo ""

    if [ -n "$CLIENT_SRC_DIR" ]; then
        echo "Next steps:"
        echo "  1. Run: node ${CLIENT_SRC_DIR}/src/client/index.js"
        echo "     Or:   cd ${CLIENT_SRC_DIR} && npm run client:home"
        echo "  2. Access: http://127.0.0.1:3080/"
        echo ""
    else
        log_warn "Could not find client source directory"
        echo "Please check the installation at: $INSTALL_DIR"
        echo ""
    fi

    echo "For auto-start, add to your shell profile (~/.bashrc or ~/.zshrc):"
    echo "  export TERMINAL_CT_HOME=$CONFIG_DIR"
    echo ""
}

main "$@"
