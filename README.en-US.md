# Terminal CT

Cross-platform remote terminal viewing and control tool.

## Features

- View and control multiple PTY terminals via browser
- Remote access to multiple Agent devices through a central Server
- Desktop browser, mobile browser, and Electron desktop shell support
- Real-time terminal output streaming
- Session history with preview and pagination
- Optional end-to-end message encryption

## Quick Install

### Linux/macOS Agent (Source)

```bash
curl -fsSL https://raw.githubusercontent.com/zhi159/terminal-ct-tool/main/scripts/install/install-client-linux.sh | bash
```

Or with parameters:

```bash
curl -fsSL https://raw.githubusercontent.com/zhi159/terminal-ct-tool/main/scripts/install/install-client-linux.sh | bash -s -- --server-url "ws://your-server:3000/ws/agent" --token "your-token"
```

Or manually:

```bash
git clone <repository-url>
cd terminal-ct
npm install
npm run package:agent
```

### Windows Client (Electron)

1. Download from releases:
   ```
   https://github.com/zhi159/terminal-ct-tool/releases/terminal-ct-win.zip
   ```
2. Extract to any directory
3. Run `Terminal CT.exe`

Or with PowerShell:

```powershell
irm https://raw.githubusercontent.com/zhi159/terminal-ct-tool/main/scripts/install/install-client-win.ps1 | iex
```

### Linux Server

```bash
curl -fsSL https://raw.githubusercontent.com/zhi159/terminal-ct-tool/main/scripts/install/install-server-linux.sh | bash
```

Or from source:

```bash
git clone <repository-url>
cd terminal-ct
npm install
npm run package:server:linux:x64
```

## Quick Start

### 1. Configure Server

Edit `~/.terminal-ct/server/config.json`:

```json
{
  "port": 3000,
  "auth": {
    "mode": "agentToken",
    "agentToken": "your-secret-token"
  }
}
```

- `mode: "agentToken"` - Simple token-based authentication
- `agentToken` - Shared secret between server and agents

### 2. Configure Agent

Edit `~/.terminal-ct/agent/config.json`:

```json
{
  "server": {
    "url": "ws://your-server:3000/ws/agent"
  },
  "identity": {
    "bootstrapSecret": "your-secret-token"
  },
  "machine": {
    "displayName": "My Machine"
  }
}
```

- `bootstrapSecret` - Must match `auth.agentToken` on server
- `server.url` - Your server's WebSocket address

### 3. Run

**Start server:**
```bash
npm run server:home
```

**Start agent:**
```bash
npm run agent:home
```

**Electron (Windows):**
Double-click `Terminal CT.exe`

### 4. Access

| Type | URL |
|------|-----|
| Agent Desktop | http://127.0.0.1:3080/ |
| Agent Mobile | http://127.0.0.1:3080/m |
| Server (admin) | http://your-server:3000/ |

## Authentication Modes

| Mode | Use Case | Setup |
|------|----------|-------|
| `agentToken` | Quick setup, internal networks | Same token on server and agent |
| `identity` | Production, multi-user | Email registration + admin approval |

## Architecture

```
Browser <--WebSocket--> Server <--WebSocket--> Agent <--PTY--> Shell
Browser <--WebSocket--> Agent (local mode, port 3080)
```

- **Server**: WebSocket relay, authentication, access control
- **Agent**: PTY session management, local UI (port 3080)
- **Client**: Browser or Electron desktop shell

## System Requirements

- **Agent**: Node.js 22+, node-pty (compiled for your platform)
- **Server**: Linux x64/arm64 (compiled binary, no Node.js needed)
- **Client**: Any modern browser / Windows 10+ (Electron)

## Directory Structure

```
~/.terminal-ct/
├── server/
│   ├── config.json
│   ├── logs/
│   └── runtime/
└── agent/
    ├── config.json
    ├── logs/
    └── runtime/
```

## Documentation

- [Project Overview](docs/project-overview.md)
- [Usage Guide](docs/usage-guide.md)
- [Deployment Guide](docs/deployment-guide.md)
- [Packaging Guide](docs/packaging-guide.md)
