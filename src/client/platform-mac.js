import { execSync } from "child_process";

/**
 * 获取机器 MAC 地址
 */
export function getMacAddress() {
  const platform = process.platform;

  try {
    if (platform === "win32") {
      const out = execSync("getmac /NH /FO CSV", { encoding: "utf8" });
      const firstMac = out.split("\n")[0]?.match(/([0-9A-Fa-f]{2}[:-]){5}[0-9A-Fa-f]{2}/);
      return firstMac ? firstMac[0].replace(/-/g, ":") : null;
    } else if (platform === "darwin") {
      const out = execSync("ifconfig en0 | grep ether", { encoding: "utf8" });
      const match = out.match(/([0-9a-f:]+)/);
      return match ? match[1] : null;
    } else {
      // linux
      const out = execSync("cat /sys/class/net/eth0/address", { encoding: "utf8" });
      return out.trim();
    }
  } catch {
    return null;
  }
}
