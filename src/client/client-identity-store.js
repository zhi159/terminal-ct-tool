import { readJsonFile, writeJsonFile } from "../shared/json-file.js";
import path from "path";

const IDENTITY_FILE = "client-identity.json";

/**
 * 加载 client identity
 */
export function loadClientIdentity(clientRuntimeDir) {
  return readJsonFile(
    path.join(clientRuntimeDir, IDENTITY_FILE),
    { clientToken: null, machineId: null, registeredAt: null, lastServerConnect: null }
  );
}

/**
 * 保存 client identity
 */
export function saveClientIdentity(clientRuntimeDir, identity) {
  writeJsonFile(path.join(clientRuntimeDir, IDENTITY_FILE), identity);
}

/**
 * 清除 client identity（用于设备被删除后）
 */
export function clearClientIdentity(clientRuntimeDir) {
  saveClientIdentity(clientRuntimeDir, {
    clientToken: null,
    machineId: null,
    registeredAt: null,
    lastServerConnect: null
  });
}
