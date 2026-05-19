import { createHash, randomBytes, randomUUID } from "node:crypto";
import { existsSync, statSync } from "node:fs";

import { normalizeEmail } from "../shared/email.js";
import { readJsonFile, writeJsonFile } from "../shared/json-file.js";

function nowIso() {
  return new Date().toISOString();
}

function hashToken(token) {
  return createHash("sha256").update(String(token ?? "")).digest("hex");
}

function normalizeState(state) {
  return {
    version: 1,
    shares: Array.isArray(state?.shares) ? state.shares : []
  };
}

function toTrimmedString(value) {
  return String(value ?? "").trim();
}

function clampTtlMs(ttlMs, { defaultTtlMs, maxTtlMs }) {
  const parsed = Number(ttlMs);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return defaultTtlMs;
  }

  return Math.max(60 * 1000, Math.min(parsed, maxTtlMs));
}

function getShareStatus(record) {
  if (record?.revokedAt) {
    return "revoked";
  }

  const expiresAt = Date.parse(String(record?.expiresAt || ""));
  if (Number.isFinite(expiresAt) && expiresAt <= Date.now()) {
    return "expired";
  }

  return "active";
}

function sanitizeShareRecord(record) {
  if (!record) {
    return null;
  }

  return {
    shareId: record.shareId,
    machineId: record.machineId,
    sessionId: record.sessionId,
    createdByEmail: record.createdByEmail,
    createdAt: record.createdAt,
    expiresAt: record.expiresAt,
    lastAccessAt: record.lastAccessAt || null,
    revokedAt: record.revokedAt || null,
    revokedReason: record.revokedReason || "",
    status: getShareStatus(record)
  };
}

export class ShareRegistry {
  constructor({
    statePath,
    defaultTtlMs = 4 * 60 * 60 * 1000,
    maxTtlMs = 7 * 24 * 60 * 60 * 1000,
    maxActiveSharesPerSession = 5,
    maxActiveSharesPerUser = 20
  } = {}) {
    this.statePath = statePath;
    this.defaultTtlMs = Math.max(60 * 1000, Number(defaultTtlMs) || 4 * 60 * 60 * 1000);
    this.maxTtlMs = Math.max(this.defaultTtlMs, Number(maxTtlMs) || 7 * 24 * 60 * 60 * 1000);
    this.maxActiveSharesPerSession = Math.max(1, Number(maxActiveSharesPerSession) || 5);
    this.maxActiveSharesPerUser = Math.max(1, Number(maxActiveSharesPerUser) || 20);
    this.cachedState = null;
    this.cachedMtimeMs = Number.NaN;
    this.persistState(this.loadState());
  }

  loadState() {
    const fileMtimeMs = existsSync(this.statePath) ? statSync(this.statePath).mtimeMs : -1;
    if (this.cachedState && this.cachedMtimeMs === fileMtimeMs) {
      return normalizeState(this.cachedState);
    }

    const state = normalizeState(readJsonFile(this.statePath, {
      version: 1,
      shares: []
    }));
    this.cachedState = state;
    this.cachedMtimeMs = fileMtimeMs;
    return normalizeState(state);
  }

  persistState(state) {
    const normalized = normalizeState(state);
    normalized.shares.sort((left, right) => String(right.createdAt || "").localeCompare(String(left.createdAt || "")));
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

  listShares({ createdByEmail = "", machineId = "", sessionId = "", includeInactive = false } = {}) {
    const normalizedEmail = normalizeEmail(createdByEmail);
    const normalizedMachineId = toTrimmedString(machineId);
    const normalizedSessionId = toTrimmedString(sessionId);

    return this.loadState().shares
      .filter((record) => {
        if (normalizedEmail && normalizeEmail(record.createdByEmail) !== normalizedEmail) {
          return false;
        }

        if (normalizedMachineId && record.machineId !== normalizedMachineId) {
          return false;
        }

        if (normalizedSessionId && record.sessionId !== normalizedSessionId) {
          return false;
        }

        return includeInactive || getShareStatus(record) === "active";
      })
      .map((record) => sanitizeShareRecord(record));
  }

  createShare({ createdByEmail, machineId, sessionId, ttlMs = null } = {}) {
    const normalizedEmail = normalizeEmail(createdByEmail);
    const normalizedMachineId = toTrimmedString(machineId);
    const normalizedSessionId = toTrimmedString(sessionId);

    if (!normalizedEmail) {
      throw new Error("Share creator email is required.");
    }

    if (!normalizedMachineId || !normalizedSessionId) {
      throw new Error("machineId and sessionId are required.");
    }

    return this.mutateState((state) => {
      const activeByUser = state.shares.filter(
        (record) =>
          normalizeEmail(record.createdByEmail) === normalizedEmail && getShareStatus(record) === "active"
      );
      if (activeByUser.length >= this.maxActiveSharesPerUser) {
        throw new Error(`You already have ${this.maxActiveSharesPerUser} active shares.`);
      }

      const activeBySession = state.shares.filter(
        (record) =>
          record.machineId === normalizedMachineId &&
          record.sessionId === normalizedSessionId &&
          getShareStatus(record) === "active"
      );
      if (activeBySession.length >= this.maxActiveSharesPerSession) {
        throw new Error(`This session already has ${this.maxActiveSharesPerSession} active shares.`);
      }

      const token = `sht-${randomBytes(24).toString("hex")}`;
      const createdAt = nowIso();
      const expiresAt = new Date(
        Date.now() +
          clampTtlMs(ttlMs, {
            defaultTtlMs: this.defaultTtlMs,
            maxTtlMs: this.maxTtlMs
          })
      ).toISOString();
      const record = {
        shareId: `shr-${randomUUID()}`,
        machineId: normalizedMachineId,
        sessionId: normalizedSessionId,
        createdByEmail: normalizedEmail,
        createdAt,
        expiresAt,
        tokenHash: hashToken(token),
        lastAccessAt: null,
        revokedAt: null,
        revokedReason: ""
      };
      state.shares.push(record);
      return {
        share: sanitizeShareRecord(record),
        shareToken: token
      };
    });
  }

  getShareByToken(shareId, shareToken) {
    const normalizedShareId = toTrimmedString(shareId);
    const normalizedToken = toTrimmedString(shareToken);
    if (!normalizedShareId || !normalizedToken) {
      return null;
    }

    const record = this.loadState().shares.find((item) => item.shareId === normalizedShareId);
    if (!record) {
      return null;
    }

    if (getShareStatus(record) !== "active") {
      return null;
    }

    if (record.tokenHash !== hashToken(normalizedToken)) {
      return null;
    }

    return sanitizeShareRecord(record);
  }

  touchShare(shareId) {
    const normalizedShareId = toTrimmedString(shareId);
    if (!normalizedShareId) {
      return null;
    }

    return this.mutateState((state) => {
      const record = state.shares.find((item) => item.shareId === normalizedShareId);
      if (!record) {
        return null;
      }

      record.lastAccessAt = nowIso();
      return sanitizeShareRecord(record);
    });
  }

  revokeShare(shareId, { actorEmail = "", reason = "" } = {}) {
    const normalizedShareId = toTrimmedString(shareId);
    const normalizedActorEmail = normalizeEmail(actorEmail);
    if (!normalizedShareId) {
      throw new Error("shareId is required.");
    }

    return this.mutateState((state) => {
      const record = state.shares.find((item) => item.shareId === normalizedShareId);
      if (!record) {
        throw new Error("Share does not exist.");
      }

      if (normalizedActorEmail && normalizeEmail(record.createdByEmail) !== normalizedActorEmail) {
        throw new Error("You cannot revoke a share created by another user.");
      }

      record.revokedAt = nowIso();
      record.revokedReason = String(reason ?? "").trim();
      return sanitizeShareRecord(record);
    });
  }
}
