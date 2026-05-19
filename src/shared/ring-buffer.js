export class StringRingBuffer {
  constructor(limitBytes = 5 * 1024 * 1024) {
    this.limitBytes = limitBytes;
    this.sizeBytes = 0;
    this.chunks = [];
    this.nextChunkId = 1;
  }

  append(text) {
    if (!text) {
      return;
    }

    const size = Buffer.byteLength(text, "utf8");
    this.chunks.push({
      id: this.nextChunkId,
      text,
      sizeBytes: size
    });
    this.nextChunkId += 1;
    this.sizeBytes += size;

    while (this.sizeBytes > this.limitBytes && this.chunks.length > 0) {
      const removed = this.chunks.shift();
      this.sizeBytes -= removed.sizeBytes;
    }
  }

  snapshot() {
    return this.chunks.map((chunk) => chunk.text).join("");
  }

  snapshotInfo() {
    const firstChunkId = this.chunks[0]?.id ?? this.nextChunkId;
    return {
      totalBytes: this.sizeBytes,
      startChunkId: firstChunkId,
      endChunkId: this.nextChunkId,
      chunkCount: this.chunks.length
    };
  }

  snapshotTail(maxBytes = this.limitBytes) {
    return this.buildTailWindow(this.chunks, maxBytes, this.snapshotInfo());
  }

  snapshotBefore(beforeChunkId, maxBytes = 128 * 1024) {
    const info = this.snapshotInfo();
    const targetBeforeChunkId = Number.isFinite(Number(beforeChunkId))
      ? Math.max(info.startChunkId, Number(beforeChunkId))
      : info.endChunkId;
    const availableChunks = this.chunks.filter((chunk) => chunk.id < targetBeforeChunkId);
    return this.buildTailWindow(availableChunks, maxBytes, info);
  }

  buildTailWindow(availableChunks, maxBytes, info = this.snapshotInfo()) {
    if (availableChunks.length === 0) {
      return {
        text: "",
        totalBytes: info.totalBytes,
        sentBytes: 0,
        startChunkId: info.endChunkId,
        endChunkId: info.endChunkId,
        hasMore: false
      };
    }

    const limit = Math.max(0, Number(maxBytes) || 0);
    if (limit === 0) {
      return {
        text: "",
        totalBytes: info.totalBytes,
        sentBytes: 0,
        startChunkId: availableChunks.at(-1).id + 1,
        endChunkId: availableChunks.at(-1).id + 1,
        hasMore: availableChunks.length > 0
      };
    }

    const selected = [];
    let sentBytes = 0;
    for (let index = availableChunks.length - 1; index >= 0; index -= 1) {
      const chunk = availableChunks[index];
      if (selected.length > 0 && sentBytes + chunk.sizeBytes > limit) {
        break;
      }

      selected.push(chunk);
      sentBytes += chunk.sizeBytes;
      if (sentBytes >= limit) {
        break;
      }
    }

    const normalizedSelection = selected.reverse();
    const firstChunkId = normalizedSelection[0]?.id ?? info.endChunkId;
    const lastChunkId = normalizedSelection.at(-1)?.id ?? info.endChunkId;
    return {
      text: normalizedSelection.map((chunk) => chunk.text).join(""),
      totalBytes: info.totalBytes,
      sentBytes,
      startChunkId: firstChunkId,
      endChunkId: lastChunkId + 1,
      hasMore: availableChunks[0]?.id < firstChunkId
    };
  }

  clear() {
    this.chunks = [];
    this.sizeBytes = 0;
    this.nextChunkId = 1;
  }
}
