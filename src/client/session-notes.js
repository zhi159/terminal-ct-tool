import { randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import { existsSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import path from "node:path";

import { ensureDir } from "../shared/app-paths.js";
import { readJsonFile, writeJsonFile } from "../shared/json-file.js";

function normalizeText(value) {
  return String(value ?? "").replace(/\r\n?/g, "\n");
}

function getByteLength(value) {
  return Buffer.byteLength(String(value ?? ""), "utf8");
}

function countLines(value) {
  if (!value) {
    return 0;
  }

  return String(value).split("\n").length;
}

function toHistoryPreview(value, maxLength = 72) {
  const normalized = String(value ?? "").replace(/\s+/g, " ").trim();
  if (!normalized) {
    return "历史笔记";
  }

  return normalized.length > maxLength ? `${normalized.slice(0, maxLength - 1)}...` : normalized;
}

function encodeSegment(value) {
  return encodeURIComponent(String(value ?? "").trim() || "unknown");
}

function trimUtf8Suffix(value, maxBytes) {
  const content = String(value ?? "");
  if (maxBytes <= 0 || !content) {
    return "";
  }

  if (getByteLength(content) <= maxBytes) {
    return content;
  }

  let left = 0;
  let right = content.length;
  let best = content.length;

  while (left <= right) {
    const middle = Math.floor((left + right) / 2);
    const candidate = content.slice(middle);
    if (getByteLength(candidate) <= maxBytes) {
      best = middle;
      right = middle - 1;
    } else {
      left = middle + 1;
    }
  }

  return content.slice(best);
}

function normalizeMeta(rawMeta) {
  return {
    updatedAt: String(rawMeta?.updatedAt ?? "").trim(),
    historyEntries: Array.isArray(rawMeta?.historyEntries)
      ? rawMeta.historyEntries
          .filter((entry) => entry && entry.entryId)
          .map((entry) => ({
            entryId: String(entry.entryId),
            createdAt: String(entry.createdAt ?? "").trim(),
            bytes: Math.max(0, Number(entry.bytes) || 0),
            lines: Math.max(0, Number(entry.lines) || 0),
            preview: String(entry.preview ?? "").trim()
          }))
      : []
  };
}

export class SessionNoteStore extends EventEmitter {
  constructor({
    rootDir,
    machineId,
    inlineMaxBytes = 8 * 1024,
    inlineMaxLines = 120,
    maxHistoryEntries = 100,
    log = console
  } = {}) {
    super();
    this.rootDir = rootDir;
    this.machineId = machineId;
    this.inlineMaxBytes = Math.max(0, Number(inlineMaxBytes) || 8 * 1024);
    this.inlineMaxLines = Math.max(0, Number(inlineMaxLines) || 120);
    this.maxHistoryEntries = Math.max(1, Number(maxHistoryEntries) || 100);
    this.log = log;
    ensureDir(this.rootDir);
  }

  resolveSessionPaths(sessionId) {
    const sessionDir = path.join(this.rootDir, encodeSegment(this.machineId), encodeSegment(sessionId));
    const historyDir = path.join(sessionDir, "history");
    return {
      sessionDir,
      historyDir,
      activePath: path.join(sessionDir, "active.md"),
      metaPath: path.join(sessionDir, "meta.json")
    };
  }

  loadSessionNote(sessionId) {
    const snapshot = this.buildSnapshot(sessionId);
    return {
      machineId: this.machineId,
      sessionId,
      note: snapshot
    };
  }

  saveSessionNote(sessionId, content) {
    const normalized = normalizeText(content);
    const paths = this.resolveSessionPaths(sessionId);
    ensureDir(paths.sessionDir);
    ensureDir(paths.historyDir);

    const activeContent = this.selectActiveContent(normalized);
    const overflowContent = normalized.slice(0, Math.max(0, normalized.length - activeContent.length));
    const meta = normalizeMeta(readJsonFile(paths.metaPath, {}));

    if (overflowContent) {
      const entryId = `note-${Date.now()}-${randomUUID().slice(0, 8)}`;
      const historyPath = path.join(paths.historyDir, `${entryId}.md`);
      writeFileSync(historyPath, overflowContent, "utf8");
      meta.historyEntries.unshift({
        entryId,
        createdAt: new Date().toISOString(),
        bytes: getByteLength(overflowContent),
        lines: countLines(overflowContent),
        preview: toHistoryPreview(overflowContent)
      });
    }

    if (meta.historyEntries.length > this.maxHistoryEntries) {
      const removedEntries = meta.historyEntries.splice(this.maxHistoryEntries);
      for (const entry of removedEntries) {
        try {
          unlinkSync(path.join(paths.historyDir, `${entry.entryId}.md`));
        } catch {
          // Ignore stale history cleanup errors.
        }
      }
    }

    meta.updatedAt = new Date().toISOString();
    writeFileSync(paths.activePath, activeContent, "utf8");
    writeJsonFile(paths.metaPath, meta);

    const snapshot = this.buildSnapshot(sessionId);
    const payload = {
      machineId: this.machineId,
      sessionId,
      note: {
        ...snapshot,
        rotated: Boolean(overflowContent)
      }
    };
    this.emit("updated", payload);
    return payload;
  }

  loadHistoryEntry(sessionId, entryId) {
    const paths = this.resolveSessionPaths(sessionId);
    const meta = normalizeMeta(readJsonFile(paths.metaPath, {}));
    const historyMeta = meta.historyEntries.find((entry) => entry.entryId === String(entryId));
    if (!historyMeta) {
      throw new Error("Requested note history does not exist.");
    }

    const historyPath = path.join(paths.historyDir, `${historyMeta.entryId}.md`);
    const content = existsSync(historyPath) ? readFileSync(historyPath, "utf8") : "";
    return {
      machineId: this.machineId,
      sessionId,
      entry: {
        ...historyMeta,
        content
      }
    };
  }

  buildSnapshot(sessionId) {
    const paths = this.resolveSessionPaths(sessionId);
    const meta = normalizeMeta(readJsonFile(paths.metaPath, {}));
    const content = existsSync(paths.activePath) ? readFileSync(paths.activePath, "utf8") : "";
    return {
      content,
      updatedAt: meta.updatedAt || null,
      activeBytes: getByteLength(content),
      activeLines: countLines(content),
      inlineMaxBytes: this.inlineMaxBytes,
      inlineMaxLines: this.inlineMaxLines,
      historyCount: meta.historyEntries.length,
      historyEntries: meta.historyEntries
    };
  }

  selectActiveContent(content) {
    const normalized = String(content ?? "");
    if (!normalized) {
      return "";
    }

    if (this.inlineMaxBytes <= 0 || this.inlineMaxLines <= 0) {
      return "";
    }

    const lines = normalized.split("\n");
    const candidate =
      lines.length > this.inlineMaxLines ? lines.slice(-this.inlineMaxLines).join("\n") : normalized;
    if (getByteLength(candidate) <= this.inlineMaxBytes) {
      return candidate;
    }

    return trimUtf8Suffix(candidate, this.inlineMaxBytes);
  }
}
