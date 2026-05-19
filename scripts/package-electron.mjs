import { cpSync, existsSync, mkdirSync, rmSync } from "node:fs";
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

const expectedPlatform = readArg("--platform");
const expectedArch = readArg("--arch");
const buildTarget = readArg("--target");

const currentPlatform = expectedPlatform || process.platform;
const currentArch = expectedArch || process.arch;

if (typeof Bun === "undefined") {
  throw new Error("Please run this script with Bun: bun run scripts/package-electron.mjs");
}

function checkPlatformArch() {
  if (expectedPlatform && expectedPlatform !== process.platform) {
    throw new Error(`platform mismatch: expected ${expectedPlatform}, got ${process.platform}`);
  }
  if (expectedArch && expectedArch !== process.arch) {
    throw new Error(`arch mismatch: expected ${expectedArch}, got ${process.arch}`);
  }
}

function resolveNodePtyBinaryCandidates(platform = process.platform, arch = process.arch) {
  return [
    path.join(projectRoot, "node_modules", "node-pty", "build", "Release", "pty.node"),
    path.join(projectRoot, "node_modules", "node-pty", "prebuilds", `${platform}-${arch}`, "pty.node")
  ];
}

function assertNodePtyNativeBinary() {
  const candidates = resolveNodePtyBinaryCandidates(currentPlatform, currentArch);
  const resolved = candidates.find((c) => existsSync(c));
  if (!resolved) {
    throw new Error(
      `node-pty native binary for ${currentPlatform}-${currentArch} is missing. ` +
        `Run npm install on the target OS/arch. Checked: ${candidates.join(", ")}`
    );
  }
  return resolved;
}

function ensureCopy(source, target) {
  if (!existsSync(source)) {
    throw new Error(`Missing source: ${source}`);
  }
  mkdirSync(path.dirname(target), { recursive: true });
  cpSync(source, target, { recursive: true });
}

async function buildAgentBundle() {
  console.log("Building client bundle...");
  const agentDistRoot = path.join(projectRoot, "dist", "electron-temp", "bundled-agent");
  rmSync(agentDistRoot, { recursive: true, force: true });
  mkdirSync(path.join(agentDistRoot, "src", "client"), { recursive: true });

  const build = await Bun.build({
    entrypoints: [path.join(projectRoot, "src", "client", "index.js")],
    outdir: path.join(agentDistRoot, "src", "client"),
    target: "node",
    format: "esm",
    external: ["node-pty", "ws", "nodemailer"]
  });

  if (!build.success) {
    for (const log of build.logs) {
      console.error(log);
    }
    throw new Error("Client bundle build failed");
  }

  ensureCopy(path.join(projectRoot, "public"), path.join(agentDistRoot, "public"));
  ensureCopy(path.join(projectRoot, "config", "client.config.example.json"), path.join(agentDistRoot, "config", "client.config.example.json"));
  ensureCopy(path.join(projectRoot, "node_modules", "node-pty"), path.join(agentDistRoot, "node_modules", "node-pty"));
  ensureCopy(path.join(projectRoot, "node_modules", "ws"), path.join(agentDistRoot, "node_modules", "ws"));
  ensureCopy(path.join(projectRoot, "node_modules", "node-addon-api"), path.join(agentDistRoot, "node_modules", "node-addon-api"));

  const bundlePkgJson = {
    name: "terminal-ct-client-bundled",
    private: true,
    type: "module"
  };
  const { writeFileSync } = await import("node:fs");
  writeFileSync(
    path.join(agentDistRoot, "package.json"),
    JSON.stringify(bundlePkgJson, null, 2),
    "utf8"
  );

  return agentDistRoot;
}

function runElectronBuilder(agentBundlePath) {
  console.log("Running electron-builder...");

  const electronBuilderBin = path.join(projectRoot, "node_modules", ".bin", "electron-builder" + (process.platform === "win32" ? ".cmd" : ""));
  const configPath = path.join(projectRoot, "apps", "agent-client-electron", "electron-builder.json");
  const outputDir = path.join(projectRoot, "dist", "electron");

  const args = [
    "--config", configPath,
    "--dir",
    "--project", projectRoot
  ];

  if (buildTarget) {
    args.push("--target", buildTarget);
  }

  if (currentPlatform === "win32") {
    args.push("--win");
  } else if (currentPlatform === "darwin") {
    args.push("--mac");
  } else if (currentPlatform === "linux") {
    args.push("--linux");
  }

  if (currentArch === "x64") {
    args.push("--x64");
  } else if (currentArch === "arm64") {
    args.push("--arm64");
  }

  console.log(`Running: ${electronBuilderBin} ${args.join(" ")}`);

  const result = Bun.spawnSync({
    cmd: [electronBuilderBin, ...args],
    cwd: projectRoot,
    stdout: "inherit",
    stderr: "inherit",
    env: {
      ...process.env,
      TERMINAL_CT_AGENT_BUNDLE: agentBundlePath
    }
  });

  if (result.exitCode !== 0) {
    throw new Error("electron-builder failed");
  }
}

async function main() {
  checkPlatformArch();
  assertNodePtyNativeBinary();

  const agentBundlePath = buildAgentBundle();
  console.log(`Agent bundle created at ${agentBundlePath}`);

  runElectronBuilder(agentBundlePath);

  rmSync(path.join(projectRoot, "dist", "electron-temp"), { recursive: true, force: true });

  console.log("Electron package created successfully!");
}

main().catch((error) => {
  console.error(`Package failed: ${error.message}`);
  process.exitCode = 1;
});
