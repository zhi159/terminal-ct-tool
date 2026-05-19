export class SyncManager {
  constructor({ clientIdentity, serverUrl, log }) {
    this.clientToken = clientIdentity.clientToken;
    this.machineId = clientIdentity.machineId;
    // Convert ws://host/ws/path to http://host/ for REST API calls
    const url = new URL(serverUrl);
    url.protocol = url.protocol === "wss:" ? "https:" : "http:";
    url.pathname = "/";
    this.httpUrl = url.toString();
    this.log = log;
  }

  /**
   * 推送笔记到服务端临时缓存
   */
  async pushNote(sessionId, noteContent) {
    try {
      const res = await fetch(`${this.httpUrl.replace(/\/$/, '')}/api/sync/push`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Authorization": `Bearer ${this.clientToken}`
        },
        body: JSON.stringify({
          machineId: this.machineId,
          sessionId,
          note: noteContent
        })
      });
      if (!res.ok) {
        this.log(`[SyncManager] pushNote failed: ${res.status}`);
      }
    } catch (err) {
      this.log(`[SyncManager] pushNote error: ${err.message}`);
    }
  }

  /**
   * 从服务端拉取缓存的笔记
   */
  async pullNotes() {
    try {
      const res = await fetch(`${this.httpUrl.replace(/\/$/, '')}/api/sync/pull?machineId=${encodeURIComponent(this.machineId)}`, {
        method: "GET",
        headers: {
          "Authorization": `Bearer ${this.clientToken}`
        }
      });
      if (!res.ok) return null;
      return res.json();
    } catch (err) {
      this.log(`[SyncManager] pullNotes error: ${err.message}`);
      return null;
    }
  }

  /**
   * 触发同步（push + pull），用于重连后
   */
  async sync() {
    // 本地优先：先 pull 合并（如果有），再 push 本地最新
    const serverData = await this.pullNotes();
    if (serverData?.notes) {
      // 合并到本地（本地 wins）
      this.mergeServerNotes(serverData.notes);
    }
    // push 当前本地笔记
    await this.pushAllLocalNotes();
  }

  /**
   * 合并服务端笔记到本地（本地 wins）
   */
  mergeServerNotes(serverNotes) {
    // 服务端数据只作为参考，本地数据覆盖之
    // 具体合并逻辑由 session-notes 模块实现
    this.log(`[SyncManager] merged ${Object.keys(serverNotes).length} notes from server`);
  }

  /**
   * Push 所有本地笔记到服务端
   * TODO: 与 session-notes 模块整合
   */
  async pushAllLocalNotes() {
    // 从 session-notes 模块获取本地笔记，然后逐个 push
    // 当前为 stub，等待与 session-notes 整合后完善
    this.log(`[SyncManager] pushAllLocalNotes: stub - to be implemented with session-notes integration`);
  }
}
