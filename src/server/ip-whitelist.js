function normalizeIp(ip) {
  if (!ip) {
    return "";
  }

  let normalized = ip.trim();

  if (normalized.includes(",")) {
    normalized = normalized.split(",")[0].trim();
  }

  if (normalized.startsWith("::ffff:")) {
    normalized = normalized.slice(7);
  }

  if (normalized === "::1") {
    return "127.0.0.1";
  }

  return normalized;
}

/**
 * Parse CIDR notation and return the base IP and prefix length
 * @param {string} cidr - e.g., "192.168.1.0/24" or "0.0.0.0/0"
 * @returns {{ip: string, prefix: number} | null}
 */
function parseCidr(cidr) {
  if (!cidr.includes("/")) {
    return null; // Not CIDR notation
  }

  const parts = cidr.split("/");
  if (parts.length !== 2) {
    return null;
  }

  const ip = normalizeIp(parts[0]);
  const prefix = parseInt(parts[1], 10);

  if (isNaN(prefix) || prefix < 0 || prefix > 32) {
    return null;
  }

  return { ip, prefix };
}

/**
 * Check if an IP matches a CIDR range
 * @param {string} ip - The IP to check
 * @param {string} cidrIp - The base IP of the CIDR range
 * @param {number} prefix - The prefix length (0-32)
 * @returns {boolean}
 */
function ipMatchesCidr(ip, cidrIp, prefix) {
  // Handle IPv4
  const ipParts = ip.split(".").map(Number);
  const cidrParts = cidrIp.split(".").map(Number);

  if (ipParts.length !== 4 || cidrParts.length !== 4) {
    return false; // Invalid IPv4 format
  }

  if (prefix === 0) {
    return true; // 0.0.0.0/0 matches all IPs
  }

  const mask = ~(2 ** (32 - prefix) - 1);

  const ipNum = (ipParts[0] << 24) | (ipParts[1] << 16) | (ipParts[2] << 8) | ipParts[3];
  const cidrNum = (cidrParts[0] << 24) | (cidrParts[1] << 16) | (cidrParts[2] << 8) | cidrParts[3];

  return (ipNum & mask) === (cidrNum & mask);
}

export function parseAllowedIps(rawValue) {
  if (!rawValue) {
    // Default to localhost when no trusted IPs are configured
    return { exact: new Set(["127.0.0.1"]), cidr: [] };
  }

  const exact = new Set();
  const cidr = [];

  const parts = rawValue.split(",").map((p) => normalizeIp(p.trim())).filter(Boolean);

  for (const part of parts) {
    const parsed = parseCidr(part);
    if (parsed) {
      cidr.push(parsed);
    } else {
      exact.add(part);
    }
  }

  // Always include localhost equivalents
  if (exact.has("127.0.0.1")) {
    exact.add("::1");
  }

  return { exact, cidr };
}

export function getRequestIp(req) {
  const forwardedFor = req.headers["x-forwarded-for"];
  if (typeof forwardedFor === "string" && forwardedFor.length > 0) {
    return normalizeIp(forwardedFor);
  }

  return normalizeIp(req.socket?.remoteAddress ?? "");
}

export function isIpAllowed(req, allowedIps) {
  // If no restrictions configured, allow all
  if (!allowedIps || (allowedIps.exact.size === 0 && allowedIps.cidr.length === 0)) {
    return true;
  }

  const ip = getRequestIp(req);

  // Check exact matches first
  if (allowedIps.exact.has(ip)) {
    return true;
  }

  // Check CIDR ranges
  for (const { ip: cidrIp, prefix } of allowedIps.cidr) {
    if (ipMatchesCidr(ip, cidrIp, prefix)) {
      return true;
    }
  }

  return false;
}
