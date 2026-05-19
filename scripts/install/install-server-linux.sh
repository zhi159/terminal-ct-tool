#!/bin/bash
#
# Terminal CT - Linux Server Quick Install
# Version: 0.1.0
#
# Usage:
#   curl -fsSL <GITHUB_RAW_SCRIPT_URL>/install-server-linux.sh | bash
#
# Or download and run manually:
#   chmod +x install-server-linux.sh
#   ./install-server-linux.sh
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
# Main
# =============================================================================
main() {
    echo ""
    echo "=============================================="
    echo "  Terminal CT Server Installer"
    echo "  Version: ${VERSION}"
    echo "=============================================="
    echo ""

    # Check prerequisites
    log_info "Checking prerequisites..."
    check_command "curl"
    check_command "tar"

    # Detect architecture
    ARCH=$(uname -m)
    case $ARCH in
        x86_64)
            ARCH_NAME="x64"
            ;;
        aarch64|arm64)
            ARCH_NAME="arm64"
            ;;
        *)
            log_error "Unsupported architecture: $ARCH"
            log_error "Supported: x86_64 (x64), aarch64 (arm64)"
            exit 1
            ;;
    esac
    log_info "Detected architecture: $ARCH ($ARCH_NAME)"

    # Installation directory
    INSTALL_DIR="${INSTALL_DIR:-/opt/terminal-ct-server}"
    log_info "Installing to: $INSTALL_DIR"

    # Create installation directory
    if [ ! -w "$(dirname $INSTALL_DIR)" ]; then
        log_info "Need sudo to create $INSTALL_DIR"
        SUDO=sudo
    fi

    $SUDO mkdir -p "$INSTALL_DIR"
    cd "$INSTALL_DIR"

    # Download server package
    PACKAGE_NAME="terminal-ct-server-linux-${ARCH_NAME}.tar.gz"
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

    # Create user (optional)
    if ! id -u terminal-ct &>/dev/null; then
        log_info "Creating system user 'terminal-ct'..."
        $SUDO useradd -r -s /bin/false -d "$INSTALL_DIR" terminal-ct 2>/dev/null || true
        $SUDO chown -R terminal-ct:terminal-ct "$INSTALL_DIR"
    fi

    # Create systemd service (optional)
    if command -v systemctl &> /dev/null; then
        log_info "Creating systemd service..."
        $SUDO tee /etc/systemd/system/terminal-ct-server.service > /dev/null <<EOF
[Unit]
Description=Terminal CT Server
After=network.target

[Service]
Type=simple
User=terminal-ct
WorkingDirectory=${INSTALL_DIR}
ExecStart=${INSTALL_DIR}/terminal-ct-server
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
EOF
        $SUDO systemctl daemon-reload
        $SUDO systemctl enable terminal-ct-server
        log_info "Service installed. Run 'sudo systemctl start terminal-ct-server' to start."
    fi

    # Initialize config
    CONFIG_DIR="$HOME/.terminal-ct/server"
    mkdir -p "$CONFIG_DIR"

    if [ ! -f "$CONFIG_DIR/config.json" ]; then
        log_info "Creating default config at $CONFIG_DIR/config.json..."
        # Generate a random default token
        DEFAULT_TOKEN=$(head -c 32 /dev/urandom | basenc --base64url | tr -d '\n' | head -c 24)
        cat > "$CONFIG_DIR/config.json" <<EOF
{
  "port": 3000,
  "host": "0.0.0.0",
  "auth": {
    "mode": "agentToken",
    "agentToken": "${DEFAULT_TOKEN}"
  }
}
EOF
        log_info "Config created with agentToken mode."
        log_warn "IMPORTANT: Share this token with agents that should connect:"
        log_warn "  Agent Token: ${DEFAULT_TOKEN}"
        log_warn ""
        log_warn "You'll need this token to configure clients."
        log_warn "Run 'cat $CONFIG_DIR/config.json' to view the full config."
    fi

    echo ""
    echo "=============================================="
    echo "  Installation Complete!"
    echo "=============================================="
    echo ""
    echo "Next steps:"
    echo "  1. Edit $CONFIG_DIR/config.json"
    echo "  2. Run: sudo systemctl start terminal-ct-server"
    echo "     Or: $INSTALL_DIR/terminal-ct-server"
    echo "  3. Access: http://<your-server>:3000/"
    echo ""
}

main "$@"
