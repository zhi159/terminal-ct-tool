import { cpSync, existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.resolve(__dirname, "..");

function readArg(name) {
  const index = process.argv.indexOf(name);
  if (index === -1) {
    return "";
  }

  return process.argv[index + 1] ?? "";
}

const expectedPlatform = readArg("--expect-platform");
const expectedArch = readArg("--expect-arch");
const packageName = `terminal-ct-agent-${process.platform}-${process.arch}`;
const distRoot = path.join(projectRoot, "dist", packageName);
const archivePath = path.join(
  projectRoot,
  "dist",
  process.platform === "win32" ? `${packageName}.zip` : `${packageName}.tar.gz`
);

if (typeof Bun === "undefined") {
  throw new Error("Please run this script with Bun: bun run scripts/package-agent.mjs");
}

if (expectedPlatform && expectedPlatform !== process.platform) {
  throw new Error(`platform mismatch: expected ${expectedPlatform}, got ${process.platform}`);
}

if (expectedArch && expectedArch !== process.arch) {
  throw new Error(`arch mismatch: expected ${expectedArch}, got ${process.arch}`);
}

function ensureCopy(source, target) {
  if (!existsSync(source)) {
    throw new Error(`Missing source: ${source}`);
  }

  mkdirSync(path.dirname(target), {
    recursive: true
  });
  cpSync(source, target, {
    recursive: true
  });
}

function resolveNodePtyBinaryCandidates(platform = process.platform, arch = process.arch) {
  return [
    path.join(projectRoot, "node_modules", "node-pty", "build", "Release", "pty.node"),
    path.join(projectRoot, "node_modules", "node-pty", "prebuilds", `${platform}-${arch}`, "pty.node")
  ];
}

function assertNodePtyNativeBinary() {
  const candidates = resolveNodePtyBinaryCandidates();
  const resolved = candidates.find((candidate) => existsSync(candidate));
  if (resolved) {
    return resolved;
  }

  throw new Error(
    [
      `node-pty native binary for ${process.platform}-${process.arch} is missing.`,
      "Run `npm install` on the target OS/arch before packaging the agent.",
      `Checked: ${candidates.join(", ")}`
    ].join(" ")
  );
}

function resolveAgentExamplePath(platform = process.platform) {
  return path.join(
    projectRoot,
    "config",
    "client.config.example.json"
  );
}

function writeExecutableScript(filePath, content) {
  writeFileSync(filePath, content, "utf8");
}

function archivePackage() {
  if (process.platform === "win32") {
    const command = [
      "Add-Type -AssemblyName System.IO.Compression.FileSystem",
      `if (Test-Path '${archivePath}') { Remove-Item '${archivePath}' -Force }`,
      `[System.IO.Compression.ZipFile]::CreateFromDirectory('${distRoot}', '${archivePath}')`
    ].join("; ");
    const result = Bun.spawnSync({
      cmd: ["powershell", "-NoLogo", "-NoProfile", "-Command", command],
      cwd: projectRoot,
      stdout: "inherit",
      stderr: "inherit"
    });

    if (result.exitCode !== 0) {
      throw new Error("failed to create zip archive");
    }

    return;
  }

  const result = Bun.spawnSync({
    cmd: ["tar", "-czf", archivePath, "-C", path.dirname(distRoot), path.basename(distRoot)],
    cwd: projectRoot,
    stdout: "inherit",
    stderr: "inherit"
  });

  if (result.exitCode !== 0) {
    throw new Error("failed to create tar.gz archive");
  }
}

rmSync(distRoot, {
  recursive: true,
  force: true
});
mkdirSync(path.join(distRoot, "src", "agent"), {
  recursive: true
});

const build = await Bun.build({
  entrypoints: [path.join(projectRoot, "src", "client", "index.js")],
  outdir: path.join(distRoot, "src", "client"),
  target: "node",
  format: "esm",
  external: ["node-pty", "ws", "nodemailer"]
});

if (!build.success) {
  for (const log of build.logs) {
    console.error(log);
  }

  throw new Error("Bun build failed");
}

ensureCopy(path.join(projectRoot, "public"), path.join(distRoot, "public"));
ensureCopy(resolveAgentExamplePath(), path.join(distRoot, "config", "client.config.example.json"));
ensureCopy(path.join(projectRoot, "config", "client.config.example.json"), path.join(distRoot, "config", "client.config.example.json"));
ensureCopy(path.join(projectRoot, "packaging", "systemd", "terminal-ct-agent.service.template"), path.join(distRoot, "packaging", "terminal-ct-agent.service.template"));
ensureCopy(path.join(projectRoot, "packaging", "systemd", "terminal-ct-agent.user.service.template"), path.join(distRoot, "packaging", "terminal-ct-agent.user.service.template"));
ensureCopy(path.join(projectRoot, "packaging", "launchd", "com.terminal-ct.agent.plist.template"), path.join(distRoot, "packaging", "com.terminal-ct.agent.plist.template"));
const nodePtyBinaryPath = assertNodePtyNativeBinary();
ensureCopy(path.join(projectRoot, "node_modules", "node-pty"), path.join(distRoot, "node_modules", "node-pty"));
ensureCopy(path.join(projectRoot, "node_modules", "ws"), path.join(distRoot, "node_modules", "ws"));
ensureCopy(path.join(projectRoot, "node_modules", "node-addon-api"), path.join(distRoot, "node_modules", "node-addon-api"));

writeFileSync(
  path.join(distRoot, "package.json"),
  JSON.stringify(
    {
      name: "terminal-ct-agent-portable",
      private: true,
      type: "module"
    },
    null,
    2
  ),
  "utf8"
);

writeExecutableScript(
  path.join(distRoot, "run-agent.ps1"),
  [
    '$homeDir = Join-Path $HOME ".terminal-ct"',
    '$agentHome = Join-Path $homeDir "client"',
    '$configPath = Join-Path $agentHome "config.json"',
    'New-Item -ItemType Directory -Force -Path $agentHome | Out-Null',
    'if (-not (Test-Path $configPath)) {',
    '  Copy-Item (Join-Path $PSScriptRoot "config\\client.config.example.json") $configPath',
    '  Write-Host "initialized config:" $configPath',
    '}',
    'node (Join-Path $PSScriptRoot "src\\client\\index.js") --config $configPath'
  ].join("\r\n")
);

writeExecutableScript(
  path.join(distRoot, "install-agent.ps1"),
  [
    '$homeDir = Join-Path $HOME ".terminal-ct"',
    '$agentHome = Join-Path $homeDir "client"',
    '$configPath = Join-Path $agentHome "config.json"',
    'New-Item -ItemType Directory -Force -Path $agentHome | Out-Null',
    'if (-not (Test-Path $configPath)) {',
    '  Copy-Item (Join-Path $PSScriptRoot "config\\client.config.example.json") $configPath',
    '  Write-Host "initialized config:" $configPath',
    '} else {',
    '  Write-Host "config already exists:" $configPath',
    '}',
    'Write-Host "start agent with: .\\run-agent.ps1"'
  ].join("\r\n")
);

writeExecutableScript(
  path.join(distRoot, "uninstall-agent.ps1"),
  [
    'param([switch]$Purge)',
    '$agentHome = Join-Path $HOME ".terminal-ct\\client"',
    '$pidPath = Join-Path $agentHome "runtime\\agent.pid"',
    'if (Test-Path $pidPath) {',
    '  $pidValue = Get-Content $pidPath | Select-Object -First 1',
    '  if ($pidValue) {',
    '    try { Stop-Process -Id ([int]$pidValue) -Force -ErrorAction Stop; Write-Host "stopped pid:" $pidValue } catch {}',
    '  }',
    '  Remove-Item $pidPath -Force -ErrorAction SilentlyContinue',
    '}',
    'if ($Purge -and (Test-Path $agentHome)) {',
    '  Remove-Item $agentHome -Recurse -Force',
    '  Write-Host "removed:" $agentHome',
    '} else {',
    '  Write-Host "agent home kept:" $agentHome',
    '}',
    'Write-Host "if you installed launchd/systemd service on another platform, run its uninstall script there."'
  ].join("\r\n")
);

writeExecutableScript(
  path.join(distRoot, "run-agent.sh"),
  [
    "#!/usr/bin/env bash",
    "set -euo pipefail",
    'SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"',
    'HOME_DIR="${HOME}/.terminal-ct"',
    'AGENT_HOME="${HOME_DIR}/client"',
    'CONFIG_PATH="${AGENT_HOME}/config.json"',
    'mkdir -p "${AGENT_HOME}"',
    'if [ ! -f "${CONFIG_PATH}" ]; then',
    '  cp "${SCRIPT_DIR}/config/client.config.example.json" "${CONFIG_PATH}"',
    '  echo "initialized config: ${CONFIG_PATH}"',
    "fi",
    'exec node "${SCRIPT_DIR}/src/client/index.js" --config "${CONFIG_PATH}"'
  ].join("\n")
);

writeExecutableScript(
  path.join(distRoot, "install-agent.sh"),
  [
    "#!/usr/bin/env bash",
    "set -euo pipefail",
    'SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"',
    'HOME_DIR="${HOME}/.terminal-ct"',
    'AGENT_HOME="${HOME_DIR}/client"',
    'CONFIG_PATH="${AGENT_HOME}/config.json"',
    'mkdir -p "${AGENT_HOME}"',
    'if [ ! -f "${CONFIG_PATH}" ]; then',
    '  cp "${SCRIPT_DIR}/config/client.config.example.json" "${CONFIG_PATH}"',
    '  echo "initialized config: ${CONFIG_PATH}"',
    "else",
    '  echo "config already exists: ${CONFIG_PATH}"',
    "fi",
    'echo "start agent with: ./run-agent.sh"'
  ].join("\n")
);

writeExecutableScript(
  path.join(distRoot, "uninstall-agent.sh"),
  [
    "#!/usr/bin/env bash",
    "set -euo pipefail",
    'PURGE="false"',
    'if [[ "${1:-}" == "--purge" ]]; then PURGE="true"; fi',
    'AGENT_HOME="${HOME}/.terminal-ct/client"',
    'PID_PATH="${AGENT_HOME}/runtime/agent.pid"',
    'if [[ -f "${PID_PATH}" ]]; then',
    '  PID_VALUE="$(head -n 1 "${PID_PATH}" || true)"',
    '  if [[ -n "${PID_VALUE}" ]] && kill -0 "${PID_VALUE}" >/dev/null 2>&1; then',
    '    kill "${PID_VALUE}" >/dev/null 2>&1 || true',
    '    sleep 1',
    '    kill -9 "${PID_VALUE}" >/dev/null 2>&1 || true',
    '    echo "stopped pid: ${PID_VALUE}"',
    '  fi',
    '  rm -f "${PID_PATH}"',
    "fi",
    'if [[ "${PURGE}" == "true" && -d "${AGENT_HOME}" ]]; then',
    '  rm -rf "${AGENT_HOME}"',
    '  echo "removed: ${AGENT_HOME}"',
    "else",
    '  echo "agent home kept: ${AGENT_HOME}"',
    "fi"
  ].join("\n")
);

writeExecutableScript(
  path.join(distRoot, "render-systemd-unit.sh"),
  [
    "#!/usr/bin/env bash",
    "set -euo pipefail",
    'SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"',
    'HOME_DIR="${HOME}"',
    'TERMINAL_CT_HOME="${HOME}/.terminal-ct"',
    'USER_NAME="${USER_NAME:-$(id -un)}"',
    'GROUP_NAME="${GROUP_NAME:-$(id -gn)}"',
    'sed \\',
    '  -e "s|{{APP_DIR}}|${SCRIPT_DIR}|g" \\',
    '  -e "s|{{EXEC_START}}|${SCRIPT_DIR}/run-agent.sh|g" \\',
    '  -e "s|{{HOME_DIR}}|${HOME_DIR}|g" \\',
    '  -e "s|{{TERMINAL_CT_HOME}}|${TERMINAL_CT_HOME}|g" \\',
    '  -e "s|{{USER_NAME}}|${USER_NAME}|g" \\',
    '  -e "s|{{GROUP_NAME}}|${GROUP_NAME}|g" \\',
    '  "${SCRIPT_DIR}/packaging/terminal-ct-agent.service.template"'
  ].join("\n")
);

writeExecutableScript(
  path.join(distRoot, "render-systemd-user-unit.sh"),
  [
    "#!/usr/bin/env bash",
    "set -euo pipefail",
    'SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"',
    'HOME_DIR="${HOME}"',
    'TERMINAL_CT_HOME="${HOME}/.terminal-ct"',
    'sed \\',
    '  -e "s|{{APP_DIR}}|${SCRIPT_DIR}|g" \\',
    '  -e "s|{{EXEC_START}}|${SCRIPT_DIR}/run-agent.sh|g" \\',
    '  -e "s|{{HOME_DIR}}|${HOME_DIR}|g" \\',
    '  -e "s|{{TERMINAL_CT_HOME}}|${TERMINAL_CT_HOME}|g" \\',
    '  "${SCRIPT_DIR}/packaging/terminal-ct-agent.user.service.template"'
  ].join("\n")
);

writeExecutableScript(
  path.join(distRoot, "install-systemd-user-service.sh"),
  [
    "#!/usr/bin/env bash",
    "set -euo pipefail",
    'SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"',
    'UNIT_DIR="${HOME}/.config/systemd/user"',
    'UNIT_PATH="${UNIT_DIR}/terminal-ct-agent.service"',
    'mkdir -p "${UNIT_DIR}"',
    '"${SCRIPT_DIR}/render-systemd-user-unit.sh" > "${UNIT_PATH}"',
    'systemctl --user daemon-reload',
    'systemctl --user enable --now terminal-ct-agent.service',
    'echo "installed user service: ${UNIT_PATH}"',
    'echo "if it should survive logout, run: sudo loginctl enable-linger $(id -un)"'
  ].join("\n")
);

writeExecutableScript(
  path.join(distRoot, "install-systemd-system-service.sh"),
  [
    "#!/usr/bin/env bash",
    "set -euo pipefail",
    'SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"',
    'UNIT_PATH="/etc/systemd/system/terminal-ct-agent.service"',
    'TMP_UNIT="$(mktemp)"',
    'trap \'rm -f "${TMP_UNIT}"\' EXIT',
    '"${SCRIPT_DIR}/render-systemd-unit.sh" > "${TMP_UNIT}"',
    'sudo cp "${TMP_UNIT}" "${UNIT_PATH}"',
    'sudo systemctl daemon-reload',
    'sudo systemctl enable --now terminal-ct-agent.service',
    'echo "installed system service: ${UNIT_PATH}"'
  ].join("\n")
);

writeExecutableScript(
  path.join(distRoot, "uninstall-systemd-user-service.sh"),
  [
    "#!/usr/bin/env bash",
    "set -euo pipefail",
    'UNIT_PATH="${HOME}/.config/systemd/user/terminal-ct-agent.service"',
    'systemctl --user disable --now terminal-ct-agent.service >/dev/null 2>&1 || true',
    'rm -f "${UNIT_PATH}"',
    'systemctl --user daemon-reload',
    'echo "removed user service: ${UNIT_PATH}"'
  ].join("\n")
);

writeExecutableScript(
  path.join(distRoot, "uninstall-systemd-system-service.sh"),
  [
    "#!/usr/bin/env bash",
    "set -euo pipefail",
    'UNIT_PATH="/etc/systemd/system/terminal-ct-agent.service"',
    'sudo systemctl disable --now terminal-ct-agent.service >/dev/null 2>&1 || true',
    'sudo rm -f "${UNIT_PATH}"',
    'sudo systemctl daemon-reload',
    'echo "removed system service: ${UNIT_PATH}"'
  ].join("\n")
);

writeExecutableScript(
  path.join(distRoot, "render-launchd-plist.sh"),
  [
    "#!/usr/bin/env bash",
    "set -euo pipefail",
    'SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"',
    'HOME_DIR="${HOME}"',
    'TERMINAL_CT_HOME="${HOME}/.terminal-ct"',
    'NODE_BIN="${NODE_BIN:-$(command -v node)}"',
    'sed \\',
    '  -e "s|{{APP_DIR}}|${SCRIPT_DIR}|g" \\',
    '  -e "s|{{NODE_BIN}}|${NODE_BIN}|g" \\',
    '  -e "s|{{HOME_DIR}}|${HOME_DIR}|g" \\',
    '  -e "s|{{TERMINAL_CT_HOME}}|${TERMINAL_CT_HOME}|g" \\',
    '  "${SCRIPT_DIR}/packaging/com.terminal-ct.agent.plist.template"'
  ].join("\n")
);

writeExecutableScript(
  path.join(distRoot, "install-launchd-agent.sh"),
  [
    "#!/usr/bin/env bash",
    "set -euo pipefail",
    'SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"',
    'PLIST_DIR="${HOME}/Library/LaunchAgents"',
    'PLIST_PATH="${PLIST_DIR}/com.terminal-ct.agent.plist"',
    'mkdir -p "${PLIST_DIR}"',
    '"${SCRIPT_DIR}/render-launchd-plist.sh" > "${PLIST_PATH}"',
    'launchctl unload "${PLIST_PATH}" >/dev/null 2>&1 || true',
    'launchctl load "${PLIST_PATH}"',
    'echo "installed launchd agent: ${PLIST_PATH}"'
  ].join("\n")
);

writeExecutableScript(
  path.join(distRoot, "uninstall-launchd-agent.sh"),
  [
    "#!/usr/bin/env bash",
    "set -euo pipefail",
    'PLIST_PATH="${HOME}/Library/LaunchAgents/com.terminal-ct.agent.plist"',
    'launchctl unload "${PLIST_PATH}" >/dev/null 2>&1 || true',
    'rm -f "${PLIST_PATH}"',
    'echo "removed launchd agent: ${PLIST_PATH}"'
  ].join("\n")
);

writeFileSync(
  path.join(distRoot, "README.package.md"),
  [
    "# Agent Portable Package",
    "",
    "- This directory is produced by `bun run package:agent`.",
    `- Platform: ${process.platform} ${process.arch}.`,
    "- Runtime state, logs and config are stored under `~/.terminal-ct/agent`.",
    "- Windows: `./install-agent.ps1` then `./run-agent.ps1`.",
    "- macOS / Linux: `chmod +x ./install-agent.sh ./run-agent.sh && ./install-agent.sh` then `./run-agent.sh`.",
    "- systemd: `./render-systemd-unit.sh > terminal-ct-agent.service`.",
    "- systemd --user: `./install-systemd-user-service.sh`.",
    "- systemd system: `./install-systemd-system-service.sh`.",
    "- launchd: `./render-launchd-plist.sh > com.terminal-ct.agent.plist`.",
    "- launchd install: `./install-launchd-agent.sh`.",
    "- uninstall runtime: `./uninstall-agent.sh --purge` or `./uninstall-agent.ps1 -Purge`.",
    "- uninstall services: `./uninstall-systemd-user-service.sh`, `./uninstall-systemd-system-service.sh`, `./uninstall-launchd-agent.sh`.",
    "- Current release is platform-specific and must be built on the target OS/arch because `node-pty` is a native module."
  ].join("\n"),
  "utf8"
);

archivePackage();
console.log(`node-pty native binary bundled from ${nodePtyBinaryPath}`);
console.log(`agent package created at ${distRoot}`);
console.log(`agent archive created at ${archivePath}`);
