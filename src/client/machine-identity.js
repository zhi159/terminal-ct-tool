import { createHash } from "node:crypto";
import { getMacAddress } from "./platform-mac.js";
import { loadOrCreateMachineCode } from "./machine-code-store.js";

/**
 * 生成稳定的 machineId
 * machineId = SHA256(MAC地址 + 设备随机码).substr(0, 16)
 *
 * 稳定性：MAC 地址固定 + machineCode 持久化在本地
 * 只有当 MAC 变化或 machineCode 丢失时才会改变
 */
export function generateMachineId(clientRuntimeDir) {
  const mac = getMacAddress() || "unknown";
  const machineCode = loadOrCreateMachineCode(clientRuntimeDir);

  const hash = createHash("sha256")
    .update(`${mac}:${machineCode}`)
    .digest("hex");

  return hash.substr(0, 16);
}
