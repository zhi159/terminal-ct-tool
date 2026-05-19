import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

function unique(items) {
  return [...new Set(items.filter(Boolean).map((item) => path.resolve(item)))];
}

export function resolveRuntimeRoot(importMetaUrl, markerRelativePath = path.join("public", "index.html")) {
  const moduleDir = path.dirname(fileURLToPath(importMetaUrl));
  const argvPath = process.argv[1] ? path.resolve(process.argv[1]) : null;
  const argvDir = argvPath ? path.dirname(argvPath) : null;
  const execDir = path.dirname(process.execPath);
  const sourceRoot = path.resolve(moduleDir, "..", "..");

  const candidates = unique([
    process.env.TERMINAL_CT_RUNTIME_ROOT,
    sourceRoot,
    execDir,
    argvDir,
    argvDir ? path.resolve(argvDir, "..") : null,
    argvDir ? path.resolve(argvDir, "..", "..") : null
  ]);

  for (const candidate of candidates) {
    if (existsSync(path.join(candidate, markerRelativePath))) {
      return candidate;
    }
  }

  return sourceRoot;
}
