import { cpSync, existsSync, mkdirSync, rmSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.resolve(__dirname, "..");

// Build output goes to dist/electron/ (per electron-builder.json config)
const buildOutput = path.join(projectRoot, "dist", "electron", "win-unpacked");

console.log("Building Electron portable package...");

// Run electron-builder
const result = spawnSync(
  "npx",
  [
    "electron-builder",
    "--win",
    "--x64",
    "--dir",
    "--config", "apps/agent-client-electron/electron-builder.json"
  ],
  {
    cwd: projectRoot,
    stdio: "inherit",
    shell: true
  }
);

if (result.status !== 0) {
  console.error("electron-builder failed");
  process.exit(1);
}

if (!existsSync(buildOutput)) {
  console.error("Build output not found:", buildOutput);
  process.exit(1);
}

// Create zip archive
const zipPath = path.join(projectRoot, "dist", "terminal-ct-electron-portable-win-x64.zip");
rmSync(zipPath, { force: true });

console.log(`Creating zip archive: ${zipPath}`);

const psZipScript = `
Add-Type -AssemblyName System.IO.Compression.FileSystem
$source = '${buildOutput.replace(/\\/g, "\\\\")}'
$dest = '${zipPath.replace(/\\/g, "\\\\")}'
if (Test-Path $dest) { Remove-Item $dest -Force }
[System.IO.Compression.ZipFile]::CreateFromDirectory($source, $dest)
`;

const zipResult = spawnSync(
  "powershell",
  ["-NoProfile", "-Command", psZipScript],
  { cwd: projectRoot, stdio: "inherit" }
);

if (zipResult.status !== 0) {
  console.error("Failed to create zip archive");
  process.exit(1);
}

console.log(`\nPortable package created: ${zipPath}`);
console.log(`Extract and run Terminal CT.exe directly`);
