import { copyFileSync, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { resolveRolePaths } from "../src/shared/app-paths.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.resolve(__dirname, "..");
const role = process.argv[2];

function resolveClientExamplePath(platform = process.platform) {
  const win32Path = path.join(projectRoot, "config", "client.config.example.json");
  const unixPath = path.join(projectRoot, "config", "client.unix.config.example.json");
  const fallbackWin32Path = path.join(projectRoot, "config", "agent.config.example.json");
  const fallbackUnixPath = path.join(projectRoot, "config", "agent.unix.config.example.json");

  const targetPath = platform === "win32" ? win32Path : unixPath;
  const fallbackPath = platform === "win32" ? fallbackWin32Path : fallbackUnixPath;

  return existsSync(targetPath) ? targetPath : fallbackPath;
}

function copyIfMissing(targetRole) {
  const examplePath =
    targetRole === "client"
      ? resolveClientExamplePath()
      : targetRole === "server"
        ? path.join(projectRoot, "config", "server.config.example.json")
        : targetRole === "server-prod"
          ? path.join(projectRoot, "config", "server.config.production.example.json")
        : null;

  if (!examplePath) {
    throw new Error(`Unsupported role: ${targetRole}`);
  }

  const paths = resolveRolePaths(targetRole.startsWith("server") ? "server" : targetRole);
  if (existsSync(paths.configPath)) {
    console.log(`${targetRole} config already exists: ${paths.configPath}`);
    return;
  }

  copyFileSync(examplePath, paths.configPath);
  console.log(`${targetRole} config initialized: ${paths.configPath}`);
}

if (!role || role === "all") {
  copyIfMissing("client");
  copyIfMissing("server");
} else {
  copyIfMissing(role);
}
