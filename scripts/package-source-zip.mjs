import { existsSync, mkdirSync, rmSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.resolve(__dirname, "..");
const distRoot = path.join(projectRoot, "dist");

if (!existsSync(distRoot)) {
  mkdirSync(distRoot, { recursive: true });
}

const zipPath = path.join(distRoot, "terminal-ct-source.zip");
const tempDir = path.join(distRoot, "temp-source");

// Clean up
rmSync(tempDir, { recursive: true, force: true });
rmSync(zipPath, { force: true });

// Create temp directory and copy filtered content
mkdirSync(tempDir, { recursive: true });

console.log("Copying source files (excluding node_modules, dist, .git, .claude)...");

// Use robocopy to copy with exclusions (Windows)
spawnSync("robocopy", [
  projectRoot,
  tempDir,
  "/E",
  "/XD", "node_modules", "dist", ".git", ".claude", "apps\\agent-client-electron\\node_modules",
  "/XF", "*.log", ".DS_Store", "Thumbs.db"
], { stdio: "inherit", shell: true });

// Create zip using PowerShell
console.log("Creating zip archive...");

const psScript = `
  Add-Type -AssemblyName System.IO.Compression.FileSystem
  $dir = '${tempDir.replace(/\\/g, "\\\\")}'
  $zip = '${zipPath.replace(/\\/g, "\\\\")}'
  if (Test-Path $zip) { Remove-Item $zip -Force }
  [System.IO.Compression.ZipFile]::CreateFromDirectory($dir, $zip)
`;
const psResult = spawnSync("powershell", ["-NoProfile", "-Command", psScript], {
  cwd: projectRoot,
  stdio: "inherit"
});

if (psResult.status !== 0) {
  console.error("PowerShell zip failed, trying tar as fallback...");
  const tarPath = path.join(distRoot, "terminal-ct-source.tar.gz");
  rmSync(tarPath, { force: true });
  const tarResult = spawnSync("tar", [
    "-czf", tarPath,
    "-C", distRoot,
    "temp-source"
  ], { cwd: projectRoot, stdio: "inherit" });
  if (tarResult.status !== 0) {
    console.error("tar also failed. Please install 7z or use Git Bash to create archive.");
  }
}

// Cleanup temp dir
rmSync(tempDir, { recursive: true, force: true });

try {
  const size = statSync(zipPath).size / 1024 / 1024;
  console.log(`\nSource archive created: ${zipPath}`);
  console.log(`Size: ${size.toFixed(2)} MB`);
} catch {
  // zip wasn't created, maybe tar was
  try {
    const tarPath = path.join(distRoot, "terminal-ct-source.tar.gz");
    const size = statSync(tarPath).size / 1024 / 1024;
    console.log(`\nSource archive created: ${tarPath}`);
    console.log(`Size: ${size.toFixed(2)} MB`);
  } catch {
    console.log(`\nArchive creation failed.`);
  }
}
