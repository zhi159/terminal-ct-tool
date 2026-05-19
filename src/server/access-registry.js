import { randomBytes, randomUUID } from "node:crypto";
import { existsSync, statSync } from "node:fs";

import { normalizeEmail, normalizeEmailList } from "../shared/email.js";
import { readJsonFile, writeJsonFile } from "../shared/json-file.js";

const DEFAULT_USER_TTL_MS = 3650 * 24 * 60 * 60 * 1000;
const DEFAULT_DEVICE_TTL_MS = 3650 * 24 * 60 * 60 * 1000;
const DEFAULT_AUDIT_MAX_ENTRIES = 5000;

function nowIso() {
  return new Date().toISOString();
}

function toTrimmedString(value, fallback = "") {
  if (typeof value !== "string") {
    return fallback;
  }

  const trimmed = value.trim();
  return trimmed || fallback;
}

function normalizeState(state) {
  return {
    version: 1,
    pendingRequests: Array.isArray(state?.pendingRequests) ? state.pendingRequests : [],
    users: Array.isArray(state?.users) ? state.users : [],
    devices: Array.isArray(state?.devices) ? state.devices : [],
    audit: Array.isArray(state?.audit) ? state.audit : []
  };
}

function sortByCreatedAt(left, right) {
  return String(left?.createdAt || "").localeCompare(String(right?.createdAt || ""));
}

function sortByEmail(left, right) {
  return String(left?.email || "").localeCompare(String(right?.email || ""));
}

function sortByMachineId(left, right) {
  return String(left?.machineId || "").localeCompare(String(right?.machineId || ""));
}

function buildExpiry(expiresAt, ttlMs, fallbackTtlMs) {
  if (typeof expiresAt === "string" && expiresAt.trim()) {
    const parsed = Date.parse(expiresAt);
    if (Number.isFinite(parsed)) {
      return new Date(parsed).toISOString();
    }
  }

  const hasExplicitTtl =
    ttlMs !== null && ttlMs !== undefined && ttlMs !== "" && Number.isFinite(Number(ttlMs));
  const ttl = hasExplicitTtl ? Number(ttlMs) : fallbackTtlMs;
  if (ttl <= 0) {
    return null;
  }

  return new Date(Date.now() + ttl).toISOString();
}

function isExpired(record) {
  if (!record?.expiresAt) {
    return false;
  }

  return Date.parse(record.expiresAt) <= Date.now();
}

function isEnabledRecord(record) {
  return Boolean(record && record.status === "enabled" && !isExpired(record));
}

function generateCredential(prefix) {
  return `${prefix}-${randomBytes(24).toString("hex")}`;
}

function generateSecretHex(bytes = 32) {
  return randomBytes(bytes).toString("hex");
}

export class AccessRegistry {
  constructor({
    statePath,
    defaultUserTtlMs = DEFAULT_USER_TTL_MS,
    defaultDeviceTtlMs = DEFAULT_DEVICE_TTL_MS,
    auditMaxEntries = DEFAULT_AUDIT_MAX_ENTRIES,
    maxDevicesPerEmail = 10,
    log = console
  }) {
    this.statePath = statePath;
    this.defaultUserTtlMs = Number(defaultUserTtlMs) || DEFAULT_USER_TTL_MS;
    this.defaultDeviceTtlMs = Number(defaultDeviceTtlMs) || DEFAULT_DEVICE_TTL_MS;
    this.auditMaxEntries = Math.max(100, Number(auditMaxEntries) || DEFAULT_AUDIT_MAX_ENTRIES);
    this.maxDevicesPerEmail = Math.max(1, Number(maxDevicesPerEmail) || 10);
    this.log = log;
    this.cachedState = null;
    this.cachedMtimeMs = Number.NaN;
    this.persistState(this.loadState());
  }

  loadState() {
    const fileMtimeMs = existsSync(this.statePath) ? statSync(this.statePath).mtimeMs : -1;
    if (this.cachedState && this.cachedMtimeMs === fileMtimeMs) {
      return normalizeState(this.cachedState);
    }

    const state = normalizeState(
      readJsonFile(this.statePath, {
        version: 1,
        pendingRequests: [],
        users: [],
        devices: [],
        audit: []
      })
    );
    this.cachedState = state;
    this.cachedMtimeMs = fileMtimeMs;
    return normalizeState(state);
  }

  persistState(state) {
    const normalized = normalizeState(state);
    normalized.pendingRequests.sort(sortByCreatedAt);
    normalized.users.sort(sortByEmail);
    normalized.devices.sort(sortByMachineId);
    if (normalized.audit.length > this.auditMaxEntries) {
      normalized.audit = normalized.audit.slice(-this.auditMaxEntries);
    }
    writeJsonFile(this.statePath, normalized);
    this.cachedState = normalized;
    this.cachedMtimeMs = existsSync(this.statePath) ? statSync(this.statePath).mtimeMs : -1;
    return normalized;
  }

  mutateState(mutator) {
    const state = this.loadState();
    const result = mutator(state);
    this.persistState(state);
    return result;
  }

  appendAudit(state, entry) {
    state.audit.push({
      auditId: randomUUID(),
      at: nowIso(),
      ...entry
    });
  }

  getPendingRequests() {
    return [...this.loadState().pendingRequests].sort(sortByCreatedAt);
  }

  listUsers() {
    return [...this.loadState().users].sort(sortByEmail);
  }

  listDevices() {
    return [...this.loadState().devices].sort(sortByMachineId);
  }

  listAudit(limit = 50) {
    const parsedLimit = Math.max(1, Number(limit) || 50);
    const state = this.loadState();
    return [...state.audit].slice(-parsedLimit);
  }

  getUserRecord(email) {
    const normalizedEmail = normalizeEmail(email);
    if (!normalizedEmail) {
      return null;
    }

    return this.loadState().users.find((user) => normalizeEmail(user.email) === normalizedEmail) ?? null;
  }

  getDeviceRecord(machineId) {
    const normalizedMachineId = toTrimmedString(machineId);
    if (!normalizedMachineId) {
      return null;
    }

    return this.loadState().devices.find((device) => device.machineId === normalizedMachineId) ?? null;
  }

  hasEnabledUsers() {
    return this.loadState().users.some((user) => isEnabledRecord(user));
  }

  isUserEnabled(email) {
    return isEnabledRecord(this.getUserRecord(email));
  }

  isDeviceEnabled(machineId) {
    const device = this.getDeviceRecord(machineId);
    return !device || isEnabledRecord(device);
  }

  createPendingRequest({ email, displayName = "", reason = "", deviceName = "", requestedByIp = "" }) {
    const normalizedEmail = normalizeEmail(email);
    if (!normalizedEmail) {
      throw new Error("Email is required");
    }

    return this.mutateState((state) => {
      const approvedUser = state.users.find((user) => normalizeEmail(user.email) === normalizedEmail);
      if (approvedUser && isEnabledRecord(approvedUser)) {
        throw new Error("Email is already approved");
      }

      const existingRequest = state.pendingRequests.find(
        (request) => normalizeEmail(request.email) === normalizedEmail
      );
      if (existingRequest) {
        return {
          request: existingRequest,
          created: false
        };
      }

      const request = {
        requestId: `req-${randomUUID()}`,
        email: normalizedEmail,
        displayName: toTrimmedString(displayName, normalizedEmail),
        reason: toTrimmedString(reason),
        deviceName: toTrimmedString(deviceName),
        requestedByIp: toTrimmedString(requestedByIp),
        createdAt: nowIso(),
        status: "pending"
      };
      state.pendingRequests.push(request);
      this.appendAudit(state, {
        type: "pending.created",
        actor: normalizedEmail,
        targetType: "pendingRequest",
        targetId: request.requestId,
        message: `Pending access request created for ${normalizedEmail}`
      });
      return {
        request,
        created: true
      };
    });
  }

  approvePendingRequest(requestId, { approvedBy = "cli", expiresAt = null, userTtlMs = null } = {}) {
    const normalizedRequestId = toTrimmedString(requestId);
    if (!normalizedRequestId) {
      throw new Error("requestId is required");
    }

    return this.mutateState((state) => {
      const requestIndex = state.pendingRequests.findIndex(
        (request) => request.requestId === normalizedRequestId
      );
      if (requestIndex < 0) {
        throw new Error("Pending request not found");
      }

      const request = state.pendingRequests[requestIndex];
      const approvedAt = nowIso();
      const finalExpiresAt = buildExpiry(expiresAt, userTtlMs, this.defaultUserTtlMs);
      const normalizedEmail = normalizeEmail(request.email);

      let user = state.users.find((item) => normalizeEmail(item.email) === normalizedEmail);
      const created = !user;
      if (!user) {
        user = {
          userId: `usr-${randomUUID()}`,
          email: normalizedEmail,
          displayName: request.displayName || normalizedEmail,
          status: "enabled",
          approvedAt,
          expiresAt: finalExpiresAt,
          clientToken: generateCredential("uct"),
          bootstrapSecret: generateCredential("ubs"),
          sourceRequestId: request.requestId,
          disabledAt: null,
          disableReason: "",
          updatedAt: approvedAt
        };
        state.users.push(user);
      } else {
        user.displayName = request.displayName || user.displayName || normalizedEmail;
        user.status = "enabled";
        user.approvedAt = approvedAt;
        user.expiresAt = finalExpiresAt;
        user.clientToken = user.clientToken || generateCredential("uct");
        user.bootstrapSecret = user.bootstrapSecret || generateCredential("ubs");
        user.sourceRequestId = request.requestId;
        user.disabledAt = null;
        user.disableReason = "";
        user.updatedAt = approvedAt;
      }

      state.pendingRequests.splice(requestIndex, 1);
      this.appendAudit(state, {
        type: "pending.approved",
        actor: approvedBy,
        targetType: "user",
        targetId: normalizedEmail,
        message: `Approved access for ${normalizedEmail}`
      });

      return {
        request,
        user,
        created
      };
    });
  }

  rejectPendingRequest(requestId, { rejectedBy = "cli", reason = "" } = {}) {
    const normalizedRequestId = toTrimmedString(requestId);
    if (!normalizedRequestId) {
      throw new Error("requestId is required");
    }

    return this.mutateState((state) => {
      const requestIndex = state.pendingRequests.findIndex(
        (request) => request.requestId === normalizedRequestId
      );
      if (requestIndex < 0) {
        throw new Error("Pending request not found");
      }

      const [request] = state.pendingRequests.splice(requestIndex, 1);
      this.appendAudit(state, {
        type: "pending.rejected",
        actor: rejectedBy,
        targetType: "pendingRequest",
        targetId: request.requestId,
        message: `Rejected access request for ${request.email}`,
        reason: toTrimmedString(reason)
      });
      return request;
    });
  }

  setUserStatus(
    email,
    status,
    { actor = "cli", reason = "", displayName = "", expiresAt = null, userTtlMs = null } = {}
  ) {
    const normalizedEmail = normalizeEmail(email);
    if (!normalizedEmail) {
      throw new Error("Email is required");
    }

    const normalizedStatus = status === "disabled" ? "disabled" : "enabled";
    return this.mutateState((state) => {
      let user = state.users.find((item) => normalizeEmail(item.email) === normalizedEmail);
      const created = !user;
      const timestamp = nowIso();
      if (!user) {
        user = {
          userId: `usr-${randomUUID()}`,
          email: normalizedEmail,
          displayName: toTrimmedString(displayName, normalizedEmail),
          status: normalizedStatus,
          approvedAt: normalizedStatus === "enabled" ? timestamp : null,
          expiresAt:
            normalizedStatus === "enabled"
              ? buildExpiry(expiresAt, userTtlMs, this.defaultUserTtlMs)
              : null,
          clientToken: generateCredential("uct"),
          bootstrapSecret: generateCredential("ubs"),
          sourceRequestId: null,
          disabledAt: normalizedStatus === "disabled" ? timestamp : null,
          disableReason: normalizedStatus === "disabled" ? toTrimmedString(reason) : "",
          updatedAt: timestamp
        };
        state.users.push(user);
      } else if (normalizedStatus === "enabled") {
        user.status = "enabled";
        user.displayName = toTrimmedString(displayName, user.displayName || normalizedEmail);
        user.approvedAt = user.approvedAt || timestamp;
        user.expiresAt = buildExpiry(expiresAt, userTtlMs, this.defaultUserTtlMs);
        user.clientToken = user.clientToken || generateCredential("uct");
        user.bootstrapSecret = user.bootstrapSecret || generateCredential("ubs");
        user.disabledAt = null;
        user.disableReason = "";
        user.updatedAt = timestamp;
      } else {
        user.status = "disabled";
        user.displayName = toTrimmedString(displayName, user.displayName || normalizedEmail);
        user.disabledAt = timestamp;
        user.disableReason = toTrimmedString(reason);
        user.updatedAt = timestamp;
      }

      this.appendAudit(state, {
        type: `user.${normalizedStatus}`,
        actor,
        targetType: "user",
        targetId: normalizedEmail,
        message: `${normalizedStatus === "enabled" ? "Enabled" : "Disabled"} user ${normalizedEmail}`,
        reason: toTrimmedString(reason)
      });

      return {
        user,
        created
      };
    });
  }

  setDeviceStatus(
    machineId,
    status,
    { actor = "cli", reason = "", displayName = "", ownerEmails = [], expiresAt = null, deviceTtlMs = null } = {}
  ) {
    const normalizedMachineId = toTrimmedString(machineId);
    if (!normalizedMachineId) {
      throw new Error("machineId is required");
    }

    const normalizedStatus = status === "disabled" ? "disabled" : status === "deleted" ? "deleted" : "enabled";
    return this.mutateState((state) => {
      let device = state.devices.find((item) => item.machineId === normalizedMachineId);
      const created = !device;
      const timestamp = nowIso();
      if (!device) {
        device = {
          machineId: normalizedMachineId,
          displayName: toTrimmedString(displayName, normalizedMachineId),
          ownerEmails: normalizeEmailList(ownerEmails),
          status: normalizedStatus,
          firstSeenAt: null,
          lastSeenAt: null,
          approvedAt: normalizedStatus === "enabled" ? timestamp : null,
          expiresAt:
            normalizedStatus === "enabled"
              ? buildExpiry(expiresAt, deviceTtlMs, this.defaultDeviceTtlMs)
              : null,
          disabledAt: normalizedStatus === "disabled" ? timestamp : null,
          disableReason: normalizedStatus === "disabled" ? toTrimmedString(reason) : "",
          deletedAt: normalizedStatus === "deleted" ? timestamp : null,
          deleteReason: normalizedStatus === "deleted" ? toTrimmedString(reason) : "",
          userDeletedBy: normalizedStatus === "deleted" ? toTrimmedString(actor) : null,
          registeredAt: null,
          machineIdGeneratedAt: null,
          deviceToken: generateCredential("dtk"),
          messageSecret: generateSecretHex(),
          credentialsIssuedAt: timestamp,
          lastKnownPlatform: "",
          lastKnownHostname: "",
          lastKnownArch: "",
          lastKnownUsername: "",
          updatedAt: timestamp
        };
        state.devices.push(device);
      } else if (normalizedStatus === "enabled") {
        device.displayName = toTrimmedString(displayName, device.displayName || normalizedMachineId);
        device.ownerEmails = normalizeEmailList(ownerEmails.length > 0 ? ownerEmails : device.ownerEmails);
        device.status = "enabled";
        device.approvedAt = device.approvedAt || timestamp;
        device.expiresAt = buildExpiry(expiresAt, deviceTtlMs, this.defaultDeviceTtlMs);
        device.disabledAt = null;
        device.disableReason = "";
        device.deletedAt = null;
        device.deleteReason = "";
        device.userDeletedBy = null;
        device.deviceToken = device.deviceToken || generateCredential("dtk");
        device.messageSecret = device.messageSecret || generateSecretHex();
        device.credentialsIssuedAt = device.credentialsIssuedAt || timestamp;
        device.updatedAt = timestamp;
      } else if (normalizedStatus === "disabled") {
        device.displayName = toTrimmedString(displayName, device.displayName || normalizedMachineId);
        device.ownerEmails = normalizeEmailList(ownerEmails.length > 0 ? ownerEmails : device.ownerEmails);
        device.status = "disabled";
        device.disabledAt = timestamp;
        device.disableReason = toTrimmedString(reason);
        device.deletedAt = null;
        device.deleteReason = "";
        device.userDeletedBy = null;
        device.updatedAt = timestamp;
      } else {
        device.status = "deleted";
        device.deletedAt = timestamp;
        device.deleteReason = toTrimmedString(reason);
        device.userDeletedBy = toTrimmedString(actor);
        device.updatedAt = timestamp;
      }

      this.appendAudit(state, {
        type: `device.${normalizedStatus}`,
        actor,
        targetType: "device",
        targetId: normalizedMachineId,
        message: `${normalizedStatus === "enabled" ? "Enabled" : normalizedStatus === "disabled" ? "Disabled" : "Deleted"} device ${normalizedMachineId}`,
        reason: toTrimmedString(reason)
      });

      return {
        device,
        created
      };
    });
  }

  validateDevice(machineId) {
    const device = this.getDeviceRecord(machineId);
    if (!device) {
      return {
        allowed: true,
        reason: "",
        device: null
      };
    }

    if (device.status === "deleted") {
      return {
        allowed: false,
        reason: device.deleteReason || "Device has been deleted",
        code: "DEVICE_DELETED",
        device
      };
    }

    if (device.status === "disabled") {
      return {
        allowed: false,
        reason: device.disableReason || "Device is disabled",
        code: "DEVICE_DISABLED",
        device
      };
    }

    if (isExpired(device)) {
      return {
        allowed: false,
        reason: "Device registration expired",
        code: "DEVICE_EXPIRED",
        device
      };
    }

    return {
      allowed: true,
      reason: "",
      device
    };
  }

  upsertDeviceWithEmail(
    machineId,
    {
      displayName = "",
      ownerEmails = [],
      platform = "",
      hostname = "",
      arch = "",
      username = "",
      remoteIp = "",
      clientToken = "",
      email = ""
    } = {}
  ) {
    const normalizedMachineId = toTrimmedString(machineId);
    if (!normalizedMachineId) {
      throw new Error("machineId is required");
    }

    const normalizedEmail = normalizeEmail(email);
    if (normalizedEmail) {
      ownerEmails = [normalizedEmail];
    }

    return this.mutateState((state) => {
      const timestamp = nowIso();
      let device = state.devices.find((item) => item.machineId === normalizedMachineId);
      const created = !device;
      if (!device) {
        device = {
          machineId: normalizedMachineId,
          displayName: toTrimmedString(displayName, normalizedMachineId),
          ownerEmails: normalizeEmailList(ownerEmails),
          ownerEmail: normalizedEmail || "",
          status: "enabled",
          firstSeenAt: timestamp,
          lastSeenAt: timestamp,
          approvedAt: timestamp,
          expiresAt: buildExpiry(null, null, this.defaultDeviceTtlMs),
          disabledAt: null,
          disableReason: "",
          deletedAt: null,
          deleteReason: "",
          userDeletedBy: null,
          registeredAt: timestamp,
          machineIdGeneratedAt: null,
          deviceToken: generateCredential("dtk"),
          messageSecret: generateSecretHex(),
          credentialsIssuedAt: timestamp,
          clientToken: toTrimmedString(clientToken) || null,
          lastKnownPlatform: toTrimmedString(platform),
          lastKnownHostname: toTrimmedString(hostname),
          lastKnownArch: toTrimmedString(arch),
          lastKnownUsername: toTrimmedString(username),
          lastKnownIp: toTrimmedString(remoteIp),
          updatedAt: timestamp
        };
        state.devices.push(device);
      } else {
        device.displayName = toTrimmedString(displayName, device.displayName || normalizedMachineId);
        device.ownerEmails = normalizeEmailList(ownerEmails.length > 0 ? ownerEmails : device.ownerEmails);
        if (normalizedEmail) {
          device.ownerEmail = normalizedEmail;
        }
        device.firstSeenAt = device.firstSeenAt || timestamp;
        device.lastSeenAt = timestamp;
        if (!device.deviceToken) {
          device.deviceToken = generateCredential("dtk");
          device.credentialsIssuedAt = timestamp;
        }
        if (!device.messageSecret) {
          device.messageSecret = generateSecretHex();
          device.credentialsIssuedAt = timestamp;
        }
        if (toTrimmedString(clientToken)) {
          device.clientToken = toTrimmedString(clientToken);
        }
        device.lastKnownPlatform = toTrimmedString(platform, device.lastKnownPlatform || "");
        device.lastKnownHostname = toTrimmedString(hostname, device.lastKnownHostname || "");
        device.lastKnownArch = toTrimmedString(arch, device.lastKnownArch || "");
        device.lastKnownUsername = toTrimmedString(username, device.lastKnownUsername || "");
        device.lastKnownIp = toTrimmedString(remoteIp, device.lastKnownIp || "");
        // 如果设备之前被删除，自动恢复
        if (device.status === "deleted") {
          device.status = "enabled";
          device.deletedAt = null;
          device.deleteReason = "";
          device.userDeletedBy = null;
        }
        device.updatedAt = timestamp;
      }

      this.appendAudit(state, {
        type: created ? "device.registered" : "device.seen",
        actor: normalizedMachineId,
        targetType: "device",
        targetId: normalizedMachineId,
        message: `${created ? "Registered" : "Updated"} device ${normalizedMachineId}`
      });

      return {
        device,
        created
      };
    });
  }

  deleteDevice(machineId, { deletedByEmail, reason = "" }) {
    const normalizedMachineId = toTrimmedString(machineId);
    if (!normalizedMachineId) {
      throw new Error("machineId is required");
    }

    return this.mutateState((state) => {
      const device = state.devices.find((item) => item.machineId === normalizedMachineId);
      if (!device) {
        throw new Error("Device not found");
      }

      const hadSecureTransport = Boolean(device.deviceToken && device.messageSecret);
      const timestamp = nowIso();

      device.status = "deleted";
      device.deletedAt = timestamp;
      device.deleteReason = toTrimmedString(reason);
      device.userDeletedBy = toTrimmedString(deletedByEmail);
      device.clientToken = null;
      device.updatedAt = timestamp;

      this.appendAudit(state, {
        type: "device.deleted",
        actor: toTrimmedString(deletedByEmail, "system"),
        targetType: "device",
        targetId: normalizedMachineId,
        message: `Deleted device ${normalizedMachineId}`,
        reason: toTrimmedString(reason)
      });

      return {
        device,
        hadSecureTransport
      };
    });
  }

  listDevicesByEmail(email) {
    const normalizedEmail = normalizeEmail(email);
    if (!normalizedEmail) {
      return [];
    }

    return this.loadState().devices
      .filter((device) => {
        const ownerEmails = device.ownerEmails || [];
        return ownerEmails.some((e) => normalizeEmail(e) === normalizedEmail);
      })
      .sort(sortByMachineId);
  }

  validateClientToken(machineId, clientToken) {
    const normalizedMachineId = toTrimmedString(machineId);
    if (!normalizedMachineId) {
      return {
        allowed: false,
        reason: "machineId is required",
        device: null
      };
    }

    const normalizedClientToken = toTrimmedString(clientToken);
    if (!normalizedClientToken) {
      return {
        allowed: false,
        reason: "clientToken is required",
        device: null
      };
    }

    const device = this.getDeviceRecord(normalizedMachineId);
    if (!device) {
      return {
        allowed: false,
        reason: "Device not found",
        device: null
      };
    }

    if (device.status === "disabled") {
      return {
        allowed: false,
        reason: device.disableReason || "Device is disabled",
        device
      };
    }

    if (device.status === "deleted") {
      return {
        allowed: false,
        reason: device.deleteReason || "Device has been deleted",
        device
      };
    }

    if (device.clientToken !== normalizedClientToken) {
      return {
        allowed: false,
        reason: "Invalid clientToken",
        device
      };
    }

    return {
      allowed: true,
      reason: "",
      device
    };
  }

  canAddDevice(email) {
    const normalizedEmail = normalizeEmail(email);
    if (!normalizedEmail) {
      return {
        allowed: false,
        reason: "Email is required",
        currentCount: 0,
        limit: this.maxDevicesPerEmail
      };
    }

    const devices = this.listDevicesByEmail(normalizedEmail);
    const activeDevices = devices.filter((d) => d.status !== "deleted" && d.status !== "disabled");
    const currentCount = activeDevices.length;

    if (currentCount >= this.maxDevicesPerEmail) {
      return {
        allowed: false,
        reason: `Device limit reached (${this.maxDevicesPerEmail})`,
        currentCount,
        limit: this.maxDevicesPerEmail
      };
    }

    return {
      allowed: true,
      reason: "",
      currentCount,
      limit: this.maxDevicesPerEmail
    };
  }

  resolveUserByBootstrapSecret(secret) {
    const normalizedSecret = toTrimmedString(secret);
    if (!normalizedSecret) {
      return null;
    }

    return (
      this.loadState().users.find(
        (user) => user.bootstrapSecret === normalizedSecret && isEnabledRecord(user)
      ) ?? null
    );
  }

  resolveUserByClientToken(token) {
    const normalizedToken = toTrimmedString(token);
    if (!normalizedToken) {
      return null;
    }

    return (
      this.loadState().users.find(
        (user) => user.clientToken === normalizedToken && isEnabledRecord(user)
      ) ?? null
    );
  }

  resolveDeviceByToken(token) {
    const normalizedToken = toTrimmedString(token);
    if (!normalizedToken) {
      return null;
    }

    return (
      this.loadState().devices.find(
        (device) => device.deviceToken === normalizedToken && isEnabledRecord(device)
      ) ?? null
    );
  }

  resolveDeviceByClientToken(clientToken) {
    const normalizedToken = toTrimmedString(clientToken);
    if (!normalizedToken) {
      return null;
    }

    return (
      this.loadState().devices.find(
        (device) => device.clientToken === normalizedToken && isEnabledRecord(device)
      ) ?? null
    );
  }

  issueDeviceCredentials(machineId, { actor = "cli" } = {}) {
    const normalizedMachineId = toTrimmedString(machineId);
    if (!normalizedMachineId) {
      throw new Error("machineId is required");
    }

    return this.mutateState((state) => {
      const device = state.devices.find((item) => item.machineId === normalizedMachineId);
      if (!device) {
        throw new Error("Device not found");
      }

      const timestamp = nowIso();
      device.deviceToken = generateCredential("dtk");
      device.messageSecret = generateSecretHex();
      device.credentialsIssuedAt = timestamp;
      device.updatedAt = timestamp;
      this.appendAudit(state, {
        type: "device.credentials.issued",
        actor,
        targetType: "device",
        targetId: normalizedMachineId,
        message: `Issued new credentials for device ${normalizedMachineId}`
      });
      return device;
    });
  }
}
