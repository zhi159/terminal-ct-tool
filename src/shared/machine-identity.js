import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import os from "node:os";
import process from "node:process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

async function tryReadFile(filePath) {
  try {
    const value = (await readFile(filePath, "utf8")).trim();
    return value || "";
  } catch {
    return "";
  }
}

async function readWindowsMachineGuid() {
  try {
    const { stdout } = await execFileAsync("reg.exe", [
      "query",
      "HKLM\\SOFTWARE\\Microsoft\\Cryptography",
      "/v",
      "MachineGuid"
    ], {
      windowsHide: true,
      timeout: 5000
    });

    const match = stdout.match(/MachineGuid\s+REG_\w+\s+([^\r\n]+)/i);
    return match?.[1]?.trim() ?? "";
  } catch {
    return "";
  }
}

async function readMacPlatformUuid() {
  try {
    const { stdout } = await execFileAsync("ioreg", [
      "-rd1",
      "-c",
      "IOPlatformExpertDevice"
    ], {
      timeout: 5000
    });

    const match = stdout.match(/"IOPlatformUUID"\s*=\s*"([^"]+)"/i);
    return match?.[1]?.trim() ?? "";
  } catch {
    return "";
  }
}

async function readLinuxMachineId() {
  const machineId = await tryReadFile("/etc/machine-id");
  if (machineId) {
    return machineId;
  }

  return tryReadFile("/var/lib/dbus/machine-id");
}

function buildFallbackSeed() {
  return [
    os.hostname(),
    process.platform,
    process.arch
  ].filter(Boolean).join("|");
}

function normalizeMachineCode(rawValue) {
  return String(rawValue ?? "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "");
}

function buildMachineCodeSuffix(machineCode) {
  const normalized = normalizeMachineCode(machineCode);
  if (!normalized) {
    return "";
  }

  return createHash("sha1")
    .update(normalized)
    .digest("hex")
    .slice(0, 10);
}

export async function resolveMachineIdentity() {
  let rawMachineCode = "";
  let source = "fallback";

  if (process.platform === "win32") {
    rawMachineCode = await readWindowsMachineGuid();
    source = rawMachineCode ? "registry:MachineGuid" : "fallback";
  } else if (process.platform === "darwin") {
    rawMachineCode = await readMacPlatformUuid();
    source = rawMachineCode ? "ioreg:IOPlatformUUID" : "fallback";
  } else {
    rawMachineCode = await readLinuxMachineId();
    source = rawMachineCode ? "file:machine-id" : "fallback";
  }

  if (!rawMachineCode) {
    rawMachineCode = buildFallbackSeed();
  }

  const normalizedMachineCode = normalizeMachineCode(rawMachineCode);
  const machineCodeSuffix = buildMachineCodeSuffix(normalizedMachineCode);

  return {
    machineCode: normalizedMachineCode,
    machineCodeSuffix,
    source
  };
}

export function buildEffectiveMachineId(baseMachineId, machineCodeSuffix) {
  const base = String(baseMachineId ?? "").trim();
  const suffix = String(machineCodeSuffix ?? "").trim();

  if (!base || !suffix) {
    return base;
  }

  if (base.toLowerCase().endsWith(`-${suffix.toLowerCase()}`)) {
    return base;
  }

  return `${base}-${suffix}`;
}
