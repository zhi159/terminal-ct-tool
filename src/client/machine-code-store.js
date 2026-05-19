import { readJsonFile, writeJsonFile } from "../shared/json-file.js";
import { randomBytes } from "node:crypto";
import path from "path";

const MACHINE_CODE_PATH = "machine-code.json";

/**
 * 加载或创建设备随机码
 * @param {string} clientRuntimeDir - runtime 目录路径
 * @returns {string} machineCode
 */
export function loadOrCreateMachineCode(clientRuntimeDir) {
  const filePath = path.join(clientRuntimeDir, MACHINE_CODE_PATH);

  let state = readJsonFile(filePath, null);
  if (state?.machineCode) {
    return state.machineCode;
  }

  // 不存在则生成新的随机码
  const machineCode = randomBytes(16).toString("hex");
  writeJsonFile(filePath, {
    machineCode,
    createdAt: new Date().toISOString()
  });
  return machineCode;
}
