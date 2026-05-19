#!/bin/bash
#
# Terminal CT - Linux Server Quick Install
# Version: 0.1.0
#
# Usage:
#   curl -fsSL https://raw.githubusercontent.com/zhi159/terminal-ct-tool/main/scripts/install/install-server-linux.sh | bash
#
# Or download and run manually:
#   chmod +x install-server-linux.sh
#   ./install-server-linux.sh
#

set -e

# =============================================================================
# Configuration
# =============================================================================
GITHUB_RELEASE_URL="https://github.com/zhi159/terminal-ct-tool/releases"
VERSION="0.1.0"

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

check_command() {
    if ! command -v $1 &> /dev/null; then
        return 1
    fi
    return 0
}

# =============================================================================
# Check if running as root
# =============================================================================
check_root() {
    if [ "$EUID" -eq 0 ]; then
        return 0
    fi
    return 1
}

# =============================================================================
# Detect if running in a container
# =============================================================================
is_container() {
    if [ -f /.dockerenv ] || grep -q docker /proc/1/cgroup 2>/dev/null; then
        return 0
    fi
    return 1
}

# =============================================================================
# Detect architecture and package
# =============================================================================
detect_package() {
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

    # Check for musl (Alpine Linux)
    if check_command ldd && ldd --version 2>&1 | grep -q musl; then
        log_info "Detected musl libc (Alpine Linux)"
        if [ "$ARCH_NAME" = "x64" ]; then
            ARCH_NAME="x64-musl"
        elif [ "$ARCH_NAME" = "arm64" ]; then
            ARCH_NAME="arm64-musl"
        fi
    fi

    PACKAGE_NAME="terminal-ct-server-linux-${ARCH_NAME}.tar.gz"
}

# =============================================================================
# Verify binary
# =============================================================================
verify_binary() {
    local binary_path="$1"

    log_step "Verifying binary..."

    if [ ! -f "$binary_path" ]; then
        log_error "Binary not found: $binary_path"
        return 1
    fi

    # Make executable
    chmod +x "$binary_path"

    # Check if it's executable
    if [ ! -x "$binary_path" ]; then
        log_error "Binary is not executable: $binary_path"
        return 1
    fi

    # Try to run --version or --help
    if "$binary_path" --version &>/dev/null || "$binary_path" --help &>/dev/null; then
        log_info "Binary verification passed"
        return 0
    fi

    # Check file type
    local file_type=$(file -b "$binary_path" 2>/dev/null || echo "unknown")
    log_info "Binary type: $file_type"

    # Check if it's a valid ELF binary
    if echo "$file_type" | grep -q "ELF"; then
        log_info "Valid ELF binary detected"
        return 0
    fi

    log_warn "Binary verification inconclusive"
    return 0
}

# =============================================================================
# Create system user
# =============================================================================
create_user() {
    if ! id -u terminal-ct &>/dev/null; then
        log_step "Creating system user 'terminal-ct'..."
        $SUDO useradd -r -s /bin/false -d "$INSTALL_DIR" terminal-ct 2>/dev/null || true
        $SUDO chown -R terminal-ct:terminal-ct "$INSTALL_DIR"
        log_info "User 'terminal-ct' created"
    else
        log_info "User 'terminal-ct' already exists"
    fi
}

# =============================================================================
# Create systemd service
# =============================================================================
create_systemd_service() {
    if ! check_command systemctl; then
        log_warn "systemd not available, skipping service installation"
        return
    fi

    log_step "Creating systemd service..."

    $SUDO tee /etc/systemd/system/terminal-ct-server.service > /dev/null <<EOF
[Unit]
Description=Terminal CT Server
After=network.target
StartLimitIntervalSec=300
StartLimitBurst=5

[Service]
Type=simple
User=terminal-ct
Group=terminal-ct
WorkingDirectory=${INSTALL_DIR}
ExecStart=${INSTALL_DIR}/terminal-ct-server
Restart=on-failure
RestartSec=5
StandardOutput=journal
StandardError=journal

# Security hardening
NoNewPrivileges=true
ProtectSystem=strict
ProtectHome=true
ReadWritePaths=${INSTALL_DIR}

[Install]
WantedBy=multi-user.target
EOF

    $SUDO systemctl daemon-reload
    $SUDO systemctl enable terminal-ct-server
    log_info "Systemd service installed and enabled"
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
    log_step "Checking prerequisites..."
    check_command "curl" || { log_error "curl is required but not installed."; exit 1; }
    check_command "tar" || { log_error "tar is required but not installed."; exit 1; }

    if is_container; then
        log_warn "Running in a container environment"
    fi

    # Detect architecture
    detect_package

    # Determine install location
    if check_root; then
        INSTALL_DIR="${INSTALL_DIR:-/opt/terminal-ct-server}"
    else
        INSTALL_DIR="${INSTALL_DIR:-$HOME/terminal-ct-server}"
        log_warn "Not running as root, installing to user directory: $INSTALL_DIR"
        log_warn "For system-wide installation, run as root or set INSTALL_DIR=/opt/terminal-ct-server"
    fi

    log_step "Installing to: $INSTALL_DIR"

    # Create installation directory
    if [ ! -w "$(dirname $INSTALL_DIR)" ] && ! check_root; then
        log_info "Need sudo to create $INSTALL_DIR"
        SUDO=sudo
    fi

    $SUDO mkdir -p "$INSTALL_DIR"

    # Download server package
    DOWNLOAD_URL="${GITHUB_RELEASE_URL}/download/v${VERSION}/${PACKAGE_NAME}"

    log_step "Downloading server package..."
    log_info "URL: ${DOWNLOAD_URL}"
    log_info "Package: ${PACKAGE_NAME}"

    if ! curl -fSL "$DOWNLOAD_URL" -o "/tmp/${PACKAGE_NAME}"; then
        log_error "Download failed. Please check:"
        log_error "  1. Version ${VERSION} exists"
        log_error "  2. Package ${PACKAGE_NAME} is available"
        log_error "  3. Network connectivity"
        exit 1
    fi

    # Extract to temp first
    log_step "Extracting package..."
    TEMP_EXTRACT="/tmp/terminal-ct-server-extract-$$"

    mkdir -p "$TEMP_EXTRACT"
    tar -xzf "/tmp/${PACKAGE_NAME}" -C "$TEMP_EXTRACT"

    # Find the extracted directory
    EXTRACTED_DIR=$(ls -d "$TEMP_EXTRACT"/terminal-ct-server-*/ 2>/dev/null | head -1 | tr -d '/')

    if [ -z "$EXTRACTED_DIR" ]; then
        log_error "Failed to find extracted directory"
        exit 1
    fi

    log_info "Extracted from: $EXTRACTED_DIR"

    # Copy contents to install directory
    log_step "Installing files..."
    cp -r "$TEMP_EXTRACT/$EXTRACTED_DIR/"* "$INSTALL_DIR/"

    # Cleanup
    rm -rf "$TEMP_EXTRACT" "/tmp/${PACKAGE_NAME}"

    # Verify binary
    BINARY_PATH="$INSTALL_DIR/terminal-ct-server"
    if ! verify_binary "$BINARY_PATH"; then
        log_error "Binary verification failed"
        exit 1
    fi

    # Show binary info
    log_info "Binary: $BINARY_PATH"
    if check_command file; then
        log_info "Type: $(file -b "$BINARY_PATH")"
    fi

    # Create user
    if check_root; then
        create_user
    fi

    # Create systemd service
    if check_root && check_command systemctl; then
        create_systemd_service
    fi

    # Initialize config
    log_step "Configuring server..."
    CONFIG_DIR="$HOME/.terminal-ct/server"
    mkdir -p "$CONFIG_DIR"

    if [ ! -f "$CONFIG_DIR/config.json" ]; then
        log_info "Creating default config at $CONFIG_DIR/config.json..."

        # Generate a random default token
        DEFAULT_TOKEN=$(head -c 32 /dev/urandom | basenc --base64url 2>/dev/null | tr -d '\n' | head -c 24 || \
                        head -c 32 /dev/urandom | openssl base64 | tr -d '\n' | head -c 24)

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
        echo ""
        log_warn "=============================================="
        log_warn "IMPORTANT: Share this token with agents that should connect:"
        log_warn "  Agent Token: ${DEFAULT_TOKEN}"
        log_warn "=============================================="
        echo ""
        log_info "You'll need this token to configure clients."
    else
        log_info "Config already exists: $CONFIG_DIR/config.json"
    fi

    echo ""
    echo "=============================================="
    echo "  Installation Complete!"
    echo "=============================================="
    echo ""

    if check_command systemctl && systemctl is-active terminal-ct-server &>/dev/null; then
        echo "Status: Service is running"
        echo ""
        echo "View logs:"
        echo "  sudo journalctl -u terminal-ct-server -f"
    else
        echo "Next steps:"
        if check_root; then
            echo "  1. Edit config: $CONFIG_DIR/config.json"
            echo "  2. Start service: sudo systemctl start terminal-ct-server"
            echo "  3. Check status: sudo systemctl status terminal-ct-server"
            echo "  4. View logs: sudo journalctl -u terminal-ct-server -f"
        else
            echo "  1. Edit config: $CONFIG_DIR/config.json"
            echo "  2. Run: $INSTALL_DIR/terminal-ct-server"
        fi
        echo "  3. Access: http://<your-server>:3000/"
    fi
    echo ""
}

main "$@"
