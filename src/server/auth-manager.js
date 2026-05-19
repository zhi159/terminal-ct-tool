import { createHash, randomBytes } from "node:crypto";

import { normalizeEmail } from "../shared/email.js";
import { readJsonFile, writeJsonFile } from "../shared/json-file.js";

function hashToken(token) {
  return createHash("sha256").update(token).digest("hex");
}

function parseCookies(req) {
  const raw = req.headers.cookie ?? "";
  const pairs = raw.split(";");
  const cookies = new Map();

  for (const pair of pairs) {
    const [rawKey, ...rest] = pair.split("=");
    const key = rawKey?.trim();
    if (!key) {
      continue;
    }

    cookies.set(key, decodeURIComponent(rest.join("=").trim()));
  }

  return cookies;
}

function extractBearerToken(req) {
  const authHeader = req.headers.authorization ?? req.headers.Authorization;
  if (typeof authHeader === "string" && authHeader.toLowerCase().startsWith("bearer ")) {
    return authHeader.slice("bearer ".length).trim();
  }

  const headerToken = req.headers["x-tct-token"];
  if (typeof headerToken === "string" && headerToken.trim()) {
    return headerToken.trim();
  }

  return null;
}

function generateOtpCode() {
  return String(Math.floor(100000 + Math.random() * 900000));
}

function generateChannelSecret() {
  return randomBytes(32).toString("hex");
}

export class AuthManager {
  constructor({ config, statePath, mailer, accessRegistry = null, log = console }) {
    this.log = log;
    this.mailer = mailer;
    this.statePath = statePath;
    this.accessRegistry = accessRegistry;
    this.allowedEmails = new Set((config.allowedEmails ?? []).map((email) => normalizeEmail(email)));
    this.codeTtlMs = Number(config.codeTtlMs) || 10 * 60 * 1000;
    this.sessionTtlMs = Number(config.sessionTtlMs) || 12 * 60 * 60 * 1000;
    this.requestCooldownMs = Number(config.requestCooldownMs) || 60 * 1000;
    this.maxVerifyAttempts = Number(config.maxVerifyAttempts) || 5;
    this.devBypassAuth = config.devBypassAuth === true;
    this.pendingCodes = new Map();
    this.sessions = new Map();

    this.restoreState();
  }

  restoreState() {
    const state = readJsonFile(this.statePath, {
      sessions: []
    });

    const now = Date.now();
    for (const session of state.sessions ?? []) {
      if (!session?.tokenHash || !session?.expiresAt) {
        continue;
      }

      if (new Date(session.expiresAt).getTime() <= now) {
        continue;
      }

      if (!session.channelSecret) {
        session.channelSecret = generateChannelSecret();
      }

      this.sessions.set(session.tokenHash, session);
    }

    this.persistState();
  }

  persistState() {
    writeJsonFile(this.statePath, {
      sessions: [...this.sessions.values()].sort((left, right) =>
        String(left.email).localeCompare(String(right.email))
      )
    });
  }

  isAllowedEmail(email) {
    const normalized = normalizeEmail(email);
    if (!normalized) {
      return false;
    }

    // allowedEmails whitelist is always checked first (enabled by default when configured)
    if (this.allowedEmails.size > 0) {
      return this.allowedEmails.has(normalized);
    }

    // If allowedEmails is empty, devBypassAuth allows any email (for development)
    if (this.devBypassAuth) {
      return true;
    }

    // Fallback: check access-registry for dynamically approved users
    if (this.accessRegistry?.isUserEnabled?.(normalized)) {
      return true;
    }

    return false;
  }

  hasAnyAllowedEmails() {
    if (this.devBypassAuth) {
      return true;
    }
    if (this.accessRegistry?.hasEnabledUsers?.()) {
      return true;
    }

    if (this.allowedEmails.size === 0) {
      return false;
    }

    for (const email of this.allowedEmails) {
      const dynamicRecord = this.accessRegistry?.getUserRecord?.(email);
      if (!dynamicRecord || this.accessRegistry.isUserEnabled(email)) {
        return true;
      }
    }

    return false;
  }

  ensureAuthConfigured() {
    if (!this.hasAnyAllowedEmails()) {
      throw new Error("No approved emails configured");
    }

    if (!this.devBypassAuth && !this.mailer?.isConfigured) {
      throw new Error("SMTP is not configured");
    }
  }

  async requestCode({ email, ip }) {
    this.ensureAuthConfigured();
    if (this.devBypassAuth) {
      // In dev bypass mode, skip OTP and immediately issue a session
      const normalizedEmail = normalizeEmail(email) || "dev@localhost";
      return this.issueSession({
        email: normalizedEmail,
        ip: ip ?? "127.0.0.1",
        authType: "dev-bypass"
      });
    }

    const normalizedEmail = normalizeEmail(email);
    if (!this.isAllowedEmail(normalizedEmail)) {
      throw new Error("Email is not allowed");
    }

    const existing = this.pendingCodes.get(normalizedEmail);
    const now = Date.now();
    if (existing && now - existing.requestedAt < this.requestCooldownMs) {
      throw new Error("Verification code requested too frequently");
    }

    const code = generateOtpCode();
    this.pendingCodes.set(normalizedEmail, {
      email: normalizedEmail,
      code,
      ip,
      requestedAt: now,
      expiresAt: now + this.codeTtlMs,
      attempts: 0
    });

    await this.mailer.sendVerificationCode({
      to: normalizedEmail,
      code,
      ip,
      ttlMinutes: Math.max(1, Math.round(this.codeTtlMs / 60000))
    });
  }

  verifyCode({ email, code, ip }) {
    this.ensureAuthConfigured();
    if (this.devBypassAuth) {
      // In dev bypass mode, accept any code and issue session immediately
      const normalizedEmail = normalizeEmail(email) || "dev@localhost";
      return this.issueSession({
        email: normalizedEmail,
        ip: ip ?? "127.0.0.1",
        authType: "dev-bypass"
      });
    }

    const normalizedEmail = normalizeEmail(email);
    const pending = this.pendingCodes.get(normalizedEmail);
    if (!pending) {
      throw new Error("Verification code not found");
    }

    if (pending.ip !== ip) {
      throw new Error("Verification code IP mismatch");
    }

    if (pending.expiresAt < Date.now()) {
      this.pendingCodes.delete(normalizedEmail);
      throw new Error("Verification code expired");
    }

    pending.attempts += 1;
    if (pending.attempts > this.maxVerifyAttempts) {
      this.pendingCodes.delete(normalizedEmail);
      throw new Error("Verification attempts exceeded");
    }

    if (String(code || "").trim() !== pending.code) {
      throw new Error("Verification code is incorrect");
    }

    this.pendingCodes.delete(normalizedEmail);
    return this.issueSession({
      email: normalizedEmail,
      ip
    });
  }

  issueSession({ email, ip, authType = "otp-session" }) {
    if (!this.isAllowedEmail(email)) {
      throw new Error("Email is not allowed");
    }

    const token = randomBytes(32).toString("hex");
    const tokenHash = hashToken(token);
    const createdAt = new Date().toISOString();
    const expiresAt = new Date(Date.now() + this.sessionTtlMs).toISOString();
    const sessionKey = randomBytes(32).toString("hex");

    this.sessions.set(tokenHash, {
      tokenHash,
      email,
      ip,
      createdAt,
      expiresAt,
      channelSecret: generateChannelSecret(),
      sessionKey,
      lastSeenAt: createdAt
    });
    this.persistState();

    return {
      token,
      email,
      ip,
      createdAt,
      expiresAt,
      sessionKey
    };
  }

  /**
   * 为已验证的用户签发 clientToken（设备连接授权凭证）
   * @param {string} email - 已通过 OTP 验证的用户邮箱
   * @returns {{ clientToken, expiresAt }}
   */
  issueClientToken(email) {
    if (!this.isAllowedEmail(email)) {
      throw new Error("Email is not allowed");
    }

    const clientToken = `ctk-${randomBytes(24).toString("hex")}`;
    const expiresAt = new Date(Date.now() + 3650 * 24 * 60 * 60 * 1000).toISOString(); // 10年

    return { clientToken, expiresAt };
  }

  extractAccessToken(req, requestUrl) {
    const headerToken = extractBearerToken(req);
    if (headerToken) {
      return headerToken;
    }

    const queryToken = requestUrl?.searchParams?.get("access_token");
    if (queryToken) {
      return queryToken;
    }

    return parseCookies(req).get("tct_session");
  }

  getSessionFromRequest(req, requestUrl) {
    const token = this.extractAccessToken(req, requestUrl);
    if (!token) {
      return null;
    }

    return this.getSessionByToken(token, req.ct?.remoteIp);
  }

  getSessionByToken(token, ip) {
    const tokenHash = hashToken(token);
    const session = this.sessions.get(tokenHash);
    if (!session) {
      const user = this.accessRegistry?.resolveUserByClientToken?.(token);
      if (!user) {
        return null;
      }

      return {
        tokenHash: `client:${user.userId || user.email}`,
        email: user.email,
        ip: ip || "",
        createdAt: user.approvedAt || new Date().toISOString(),
        expiresAt: user.expiresAt || null,
        channelSecret: user.clientToken,
        lastSeenAt: new Date().toISOString(),
        authType: "client-token"
      };
    }

    if (session.expiresAt && new Date(session.expiresAt).getTime() <= Date.now()) {
      this.sessions.delete(tokenHash);
      this.persistState();
      return null;
    }

    if (!this.isAllowedEmail(session.email)) {
      this.sessions.delete(tokenHash);
      this.persistState();
      return null;
    }

    if (ip && session.ip !== ip) {
      return null;
    }

    session.lastSeenAt = new Date().toISOString();
    return session;
  }

  clearSession(req, requestUrl) {
    const token = this.extractAccessToken(req, requestUrl);
    if (!token) {
      return false;
    }

    return this.clearSessionToken(token);
  }

  clearSessionToken(token) {
    const tokenHash = hashToken(token);
    const deleted = this.sessions.delete(tokenHash);
    if (deleted) {
      this.persistState();
    }

    return deleted;
  }

  serializeSession(session) {
    if (!session) {
      return {
        authenticated: false
      };
    }

    return {
      authenticated: true,
      email: session.email,
      ip: session.ip,
      expiresAt: session.expiresAt,
      channelSecret: session.channelSecret,
      sessionKey: session.sessionKey,
      authType: session.authType || "otp-session"
    };
  }
}
