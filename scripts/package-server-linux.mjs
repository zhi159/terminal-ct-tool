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

const serverTarget = readArg("--target") || process.env.TCT_SERVER_BUN_TARGET || "bun-linux-x64";
const packageName = `terminal-ct-server-${serverTarget.replace(/^bun-/, "")}`;
const distRoot = path.join(projectRoot, "dist", packageName);
const archivePath = path.join(projectRoot, "dist", `${packageName}.tar.gz`);

if (typeof Bun === "undefined") {
  throw new Error("Please run this script with Bun: bun run scripts/package-server-linux.mjs");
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

function writeExecutableScript(filePath, content) {
  writeFileSync(filePath, content, "utf8");
}

function archivePackage() {
  const result = Bun.spawnSync({
    cmd: ["tar", "-czf", archivePath, "-C", path.dirname(distRoot), path.basename(distRoot)],
    cwd: projectRoot,
    stdout: "inherit",
    stderr: "inherit"
  });

  if (result.exitCode !== 0) {
    throw new Error("failed to create server tar.gz archive");
  }
}

rmSync(distRoot, {
  recursive: true,
  force: true
});
mkdirSync(distRoot, {
  recursive: true
});

const build = await Bun.build({
  entrypoints: [path.join(projectRoot, "src", "server", "index.js")],
  compile: {
    target: serverTarget,
    outfile: path.join(distRoot, "terminal-ct-server")
  }
});

if (!build.success) {
  for (const log of build.logs) {
    console.error(log);
  }

  throw new Error("Bun server build failed");
}

ensureCopy(path.join(projectRoot, "public"), path.join(distRoot, "public"));
ensureCopy(path.join(projectRoot, "config", "server.config.example.json"), path.join(distRoot, "config", "server.config.example.json"));
ensureCopy(
  path.join(projectRoot, "config", "server.config.production.example.json"),
  path.join(distRoot, "config", "server.config.production.example.json")
);
ensureCopy(path.join(projectRoot, "packaging", "systemd", "terminal-ct-server.service.template"), path.join(distRoot, "packaging", "terminal-ct-server.service.template"));
ensureCopy(path.join(projectRoot, "packaging", "systemd", "terminal-ct-server.user.service.template"), path.join(distRoot, "packaging", "terminal-ct-server.user.service.template"));

writeExecutableScript(
  path.join(distRoot, "run-server.sh"),
  [
    "#!/usr/bin/env bash",
    "set -euo pipefail",
    'SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"',
    'HOME_DIR="${HOME}/.terminal-ct"',
    'SERVER_HOME="${HOME_DIR}/server"',
    'CONFIG_PATH="${SERVER_HOME}/config.json"',
    'mkdir -p "${SERVER_HOME}"',
    'if [ ! -f "${CONFIG_PATH}" ]; then',
    '  cp "${SCRIPT_DIR}/config/server.config.example.json" "${CONFIG_PATH}"',
    '  echo "initialized config: ${CONFIG_PATH}"',
    "fi",
    'exec "${SCRIPT_DIR}/terminal-ct-server" --config "${CONFIG_PATH}"'
  ].join("\n")
);

writeExecutableScript(
  path.join(distRoot, "install-server.sh"),
  [
    "#!/usr/bin/env bash",
    "set -euo pipefail",
    'SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"',
    'HOME_DIR="${HOME}/.terminal-ct"',
    'SERVER_HOME="${HOME_DIR}/server"',
    'CONFIG_PATH="${SERVER_HOME}/config.json"',
    'mkdir -p "${SERVER_HOME}"',
    'if [ ! -f "${CONFIG_PATH}" ]; then',
    '  cp "${SCRIPT_DIR}/config/server.config.example.json" "${CONFIG_PATH}"',
    '  echo "initialized config: ${CONFIG_PATH}"',
    "else",
    '  echo "config already exists: ${CONFIG_PATH}"',
    "fi",
    'echo "edit config: ${CONFIG_PATH}"',
    'echo "production example: ${SCRIPT_DIR}/config/server.config.production.example.json"',
    'echo "start server with: ./run-server.sh"',
    'echo "systemd template: ./packaging/terminal-ct-server.service.template"'
  ].join("\n")
);

writeExecutableScript(
  path.join(distRoot, "uninstall-server.sh"),
  [
    "#!/usr/bin/env bash",
    "set -euo pipefail",
    'PURGE="false"',
    'if [[ "${1:-}" == "--purge" ]]; then PURGE="true"; fi',
    'SERVER_HOME="${HOME}/.terminal-ct/server"',
    'PID_PATH="${SERVER_HOME}/runtime/server.pid"',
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
    'if [[ "${PURGE}" == "true" && -d "${SERVER_HOME}" ]]; then',
    '  rm -rf "${SERVER_HOME}"',
    '  echo "removed: ${SERVER_HOME}"',
    "else",
    '  echo "server home kept: ${SERVER_HOME}"',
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
    '  -e "s|{{EXEC_START}}|${SCRIPT_DIR}/run-server.sh|g" \\',
    '  -e "s|{{HOME_DIR}}|${HOME_DIR}|g" \\',
    '  -e "s|{{TERMINAL_CT_HOME}}|${TERMINAL_CT_HOME}|g" \\',
    '  -e "s|{{USER_NAME}}|${USER_NAME}|g" \\',
    '  -e "s|{{GROUP_NAME}}|${GROUP_NAME}|g" \\',
    '  "${SCRIPT_DIR}/packaging/terminal-ct-server.service.template"'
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
    '  -e "s|{{EXEC_START}}|${SCRIPT_DIR}/run-server.sh|g" \\',
    '  -e "s|{{HOME_DIR}}|${HOME_DIR}|g" \\',
    '  -e "s|{{TERMINAL_CT_HOME}}|${TERMINAL_CT_HOME}|g" \\',
    '  "${SCRIPT_DIR}/packaging/terminal-ct-server.user.service.template"'
  ].join("\n")
);

writeExecutableScript(
  path.join(distRoot, "install-systemd-user-service.sh"),
  [
    "#!/usr/bin/env bash",
    "set -euo pipefail",
    'SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"',
    'UNIT_DIR="${HOME}/.config/systemd/user"',
    'UNIT_PATH="${UNIT_DIR}/terminal-ct-server.service"',
    'mkdir -p "${UNIT_DIR}"',
    '"${SCRIPT_DIR}/render-systemd-user-unit.sh" > "${UNIT_PATH}"',
    'systemctl --user daemon-reload',
    'systemctl --user enable --now terminal-ct-server.service',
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
    'UNIT_PATH="/etc/systemd/system/terminal-ct-server.service"',
    'TMP_UNIT="$(mktemp)"',
    'trap \'rm -f "${TMP_UNIT}"\' EXIT',
    '"${SCRIPT_DIR}/render-systemd-unit.sh" > "${TMP_UNIT}"',
    'sudo cp "${TMP_UNIT}" "${UNIT_PATH}"',
    'sudo systemctl daemon-reload',
    'sudo systemctl enable --now terminal-ct-server.service',
    'echo "installed system service: ${UNIT_PATH}"'
  ].join("\n")
);

writeExecutableScript(
  path.join(distRoot, "uninstall-systemd-user-service.sh"),
  [
    "#!/usr/bin/env bash",
    "set -euo pipefail",
    'UNIT_PATH="${HOME}/.config/systemd/user/terminal-ct-server.service"',
    'systemctl --user disable --now terminal-ct-server.service >/dev/null 2>&1 || true',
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
    'UNIT_PATH="/etc/systemd/system/terminal-ct-server.service"',
    'sudo systemctl disable --now terminal-ct-server.service >/dev/null 2>&1 || true',
    'sudo rm -f "${UNIT_PATH}"',
    'sudo systemctl daemon-reload',
    'echo "removed system service: ${UNIT_PATH}"'
  ].join("\n")
);

writeFileSync(
  path.join(distRoot, "README.package.md"),
  [
    "# Server Linux Executable Package",
    "",
    "- Built by `bun run package:server:linux`.",
    `- Target: ${serverTarget}.`,
    "- Binary: `./terminal-ct-server`.",
    "- Init config: `./install-server.sh`.",
    "- Production config example: `./config/server.config.production.example.json`.",
    "- Start server: `./run-server.sh`.",
    "- Render systemd unit: `./render-systemd-unit.sh`.",
    "- Install systemd user service: `./install-systemd-user-service.sh`.",
    "- Install systemd system service: `./install-systemd-system-service.sh`.",
    "- Uninstall runtime: `./uninstall-server.sh --purge`.",
    "- Uninstall services: `./uninstall-systemd-user-service.sh` or `./uninstall-systemd-system-service.sh`.",
    "- Override target with `TCT_SERVER_BUN_TARGET`, for example `bun-linux-x64-baseline` or `bun-linux-x64-musl`."
  ].join("\n"),
  "utf8"
);

archivePackage();
console.log(`server package created at ${distRoot}`);
console.log(`server archive created at ${archivePath}`);
