import { AccessRegistry } from "./access-registry.js";
import { loadServerConfig } from "./config.js";
import { createMailer } from "./mailer.js";

function printUsage() {
  console.log(`Terminal CT admin CLI

Usage:
  node src/server/admin-cli.js pending list
  node src/server/admin-cli.js pending approve <requestId> [--ttl-days 3650]
  node src/server/admin-cli.js pending reject <requestId> [--reason "text"]
  node src/server/admin-cli.js user list
  node src/server/admin-cli.js user show <email>
  node src/server/admin-cli.js user enable <email> [--display-name "Name"] [--ttl-days 3650]
  node src/server/admin-cli.js user disable <email> [--reason "text"]
  node src/server/admin-cli.js device list
  node src/server/admin-cli.js device show <machineId>
  node src/server/admin-cli.js device enable <machineId>
  node src/server/admin-cli.js device disable <machineId> [--reason "text"]
  node src/server/admin-cli.js device issue <machineId>
  node src/server/admin-cli.js audit tail [count]

Global:
  --config <path>`);
}

function parseArgs(argv) {
  const positionals = [];
  const options = {};

  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (!token.startsWith("--")) {
      positionals.push(token);
      continue;
    }

    const key = token.slice(2);
    const next = argv[index + 1];
    if (key === "config") {
      index += 1;
      continue;
    }

    if (!next || next.startsWith("--")) {
      options[key] = true;
      continue;
    }

    options[key] = next;
    index += 1;
  }

  return {
    positionals,
    options
  };
}

function toTtlMs(ttlDays) {
  const parsed = Number(ttlDays);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return null;
  }

  return Math.round(parsed * 24 * 60 * 60 * 1000);
}

function printPendingRequests(requests) {
  if (requests.length === 0) {
    console.log("No pending requests.");
    return;
  }

  for (const request of requests) {
    console.log(
      [
        request.requestId,
        request.email,
        request.displayName || "-",
        request.deviceName || "-",
        request.createdAt
      ].join("\t")
    );
    if (request.reason) {
      console.log(`  reason: ${request.reason}`);
    }
    if (request.requestedByIp) {
      console.log(`  ip: ${request.requestedByIp}`);
    }
  }
}

function printUsers(users) {
  if (users.length === 0) {
    console.log("No users.");
    return;
  }

  for (const user of users) {
    console.log(
      [
        user.email,
        user.status,
        user.displayName || "-",
        user.expiresAt || "-",
        user.disabledAt || "-"
      ].join("\t")
    );
  }
}

function printUserDetails(user) {
  if (!user) {
    console.log("User not found.");
    return;
  }

  console.log(`email: ${user.email}`);
  console.log(`displayName: ${user.displayName || "-"}`);
  console.log(`status: ${user.status}`);
  console.log(`approvedAt: ${user.approvedAt || "-"}`);
  console.log(`expiresAt: ${user.expiresAt || "-"}`);
  console.log(`clientToken: ${user.clientToken || "-"}`);
  console.log(`bootstrapSecret: ${user.bootstrapSecret || "-"}`);
  console.log(`disabledAt: ${user.disabledAt || "-"}`);
  console.log(`disableReason: ${user.disableReason || "-"}`);
}

function printDevices(devices) {
  if (devices.length === 0) {
    console.log("No devices.");
    return;
  }

  for (const device of devices) {
    console.log(
      [
        device.machineId,
        device.status,
        device.displayName || "-",
        Array.isArray(device.ownerEmails) ? device.ownerEmails.join(",") : "-",
        device.lastSeenAt || "-"
      ].join("\t")
    );
  }
}

function printDeviceDetails(device) {
  if (!device) {
    console.log("Device not found.");
    return;
  }

  console.log(`machineId: ${device.machineId}`);
  console.log(`displayName: ${device.displayName || "-"}`);
  console.log(`status: ${device.status}`);
  console.log(`ownerEmails: ${(device.ownerEmails || []).join(", ") || "-"}`);
  console.log(`deviceToken: ${device.deviceToken || "-"}`);
  console.log(`messageSecret: ${device.messageSecret || "-"}`);
  console.log(`credentialsIssuedAt: ${device.credentialsIssuedAt || "-"}`);
  console.log(`firstSeenAt: ${device.firstSeenAt || "-"}`);
  console.log(`lastSeenAt: ${device.lastSeenAt || "-"}`);
}

function printAudit(entries) {
  if (entries.length === 0) {
    console.log("No audit entries.");
    return;
  }

  for (const entry of entries) {
    console.log(
      [
        entry.at,
        entry.type,
        entry.actor || "-",
        entry.targetType || "-",
        entry.targetId || "-",
        entry.message || "-"
      ].join("\t")
    );
    if (entry.reason) {
      console.log(`  reason: ${entry.reason}`);
    }
  }
}

async function maybeSendApprovalEmail(mailer, user) {
  if (!mailer.isConfigured) {
    console.log("SMTP is not configured. Approval email was not sent.");
    return;
  }

  try {
    await mailer.sendApprovalGranted({
      to: user.email,
      displayName: user.displayName,
      expiresAt: user.expiresAt,
      bootstrapSecret: user.bootstrapSecret
    });
  } catch (error) {
    console.error(`Failed to send approval email: ${error.message}`);
  }
}

async function maybeSendRejectionEmail(mailer, request, reason) {
  if (!mailer.isConfigured) {
    console.log("SMTP is not configured. Rejection email was not sent.");
    return;
  }

  try {
    await mailer.sendApprovalRejected({
      to: request.email,
      displayName: request.displayName,
      reason
    });
  } catch (error) {
    console.error(`Failed to send rejection email: ${error.message}`);
  }
}

async function main() {
  const rawArgs = process.argv.slice(2);
  const { positionals, options } = parseArgs(rawArgs);
  const serverConfig = loadServerConfig(rawArgs);
  const registry = new AccessRegistry({
    statePath: serverConfig.paths.accessStatePath,
    ...serverConfig.access
  });
  const mailer = createMailer(serverConfig.smtp);
  const [scope, action, target] = positionals;

  if (!scope || scope === "help" || scope === "--help") {
    printUsage();
    return;
  }

  if (scope === "pending" && action === "list") {
    printPendingRequests(registry.getPendingRequests());
    return;
  }

  if (scope === "pending" && action === "approve") {
    if (!target) {
      throw new Error("requestId is required");
    }

    const result = registry.approvePendingRequest(target, {
      approvedBy: "cli",
      userTtlMs: toTtlMs(options["ttl-days"])
    });
    await maybeSendApprovalEmail(mailer, result.user);
    console.log(`Approved ${result.user.email}`);
    console.log(`  expiresAt: ${result.user.expiresAt || "-"}`);
    console.log(`  clientToken: ${result.user.clientToken}`);
    console.log(`  bootstrapSecret: ${result.user.bootstrapSecret}`);
    return;
  }

  if (scope === "pending" && action === "reject") {
    if (!target) {
      throw new Error("requestId is required");
    }

    const reason = String(options.reason || "").trim();
    const request = registry.rejectPendingRequest(target, {
      rejectedBy: "cli",
      reason
    });
    await maybeSendRejectionEmail(mailer, request, reason);
    console.log(`Rejected ${request.email}`);
    return;
  }

  if (scope === "user" && action === "list") {
    printUsers(registry.listUsers());
    return;
  }

  if (scope === "user" && action === "show") {
    if (!target) {
      throw new Error("email is required");
    }

    printUserDetails(registry.getUserRecord(target));
    return;
  }

  if (scope === "user" && action === "enable") {
    if (!target) {
      throw new Error("email is required");
    }

    const result = registry.setUserStatus(target, "enabled", {
      actor: "cli",
      displayName: options["display-name"],
      userTtlMs: toTtlMs(options["ttl-days"])
    });
    console.log(`${result.created ? "Created" : "Enabled"} ${result.user.email}`);
    console.log(`  expiresAt: ${result.user.expiresAt || "-"}`);
    console.log(`  clientToken: ${result.user.clientToken}`);
    console.log(`  bootstrapSecret: ${result.user.bootstrapSecret}`);
    return;
  }

  if (scope === "user" && action === "disable") {
    if (!target) {
      throw new Error("email is required");
    }

    const result = registry.setUserStatus(target, "disabled", {
      actor: "cli",
      reason: options.reason
    });
    console.log(`${result.created ? "Created disabled placeholder for" : "Disabled"} ${result.user.email}`);
    return;
  }

  if (scope === "device" && action === "list") {
    printDevices(registry.listDevices());
    return;
  }

  if (scope === "device" && action === "show") {
    if (!target) {
      throw new Error("machineId is required");
    }

    printDeviceDetails(registry.getDeviceRecord(target));
    return;
  }

  if (scope === "device" && action === "enable") {
    if (!target) {
      throw new Error("machineId is required");
    }

    const result = registry.setDeviceStatus(target, "enabled", {
      actor: "cli"
    });
    console.log(`${result.created ? "Created" : "Enabled"} device ${result.device.machineId}`);
    return;
  }

  if (scope === "device" && action === "disable") {
    if (!target) {
      throw new Error("machineId is required");
    }

    const result = registry.setDeviceStatus(target, "disabled", {
      actor: "cli",
      reason: options.reason
    });
    console.log(
      `${result.created ? "Created disabled placeholder for" : "Disabled"} device ${result.device.machineId}`
    );
    return;
  }

  if (scope === "device" && action === "issue") {
    if (!target) {
      throw new Error("machineId is required");
    }

    const device = registry.issueDeviceCredentials(target, {
      actor: "cli"
    });
    printDeviceDetails(device);
    return;
  }

  if (scope === "audit" && action === "tail") {
    const count = target ? Number(target) : 50;
    printAudit(registry.listAudit(count));
    return;
  }

  throw new Error("Unsupported command");
}

main().catch((error) => {
  console.error(error.message);
  printUsage();
  process.exitCode = 1;
});
