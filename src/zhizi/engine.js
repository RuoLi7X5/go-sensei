// 智子 KataGo 引擎会话：Socket.IO v4 stdin/stdout 桥 + GTP
import { io } from 'socket.io-client';

const decoder = new TextDecoder();

function decodeChunk(chunk) {
  if (typeof chunk === 'string') return chunk;
  if (chunk instanceof ArrayBuffer) return decoder.decode(new Uint8Array(chunk));
  if (ArrayBuffer.isView(chunk)) return decoder.decode(new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength));
  if (chunk && chunk.data !== undefined) return decodeChunk(chunk.data);
  return String(chunk ?? '');
}

export class ZhiziEngine {
  constructor({ token, socketIOURL, onInfo, onLog = () => {} }) {
    this.token = token;
    this.url = socketIOURL;
    this.infoListeners = [];
    if (onInfo) this.infoListeners.push(onInfo);
    this.onLog = onLog;
    this.pending = new Map();
    this.idc = 0;
    this.stdoutBuf = '';
    this.stderrBuf = '';
    this._infoHandler = null;
    this._seq = 0;
    this._streaming = false;
    this._pendingAcks = [];
  }

  addInfoListener(fn) {
    this.infoListeners.push(fn);
    return () => {
      this.infoListeners = this.infoListeners.filter((f) => f !== fn);
    };
  }

  async connect(timeoutMs = 60000) {
    const socket = io(this.url, {
      path: '/socket.io.v4',
      query: { 'zz-socketio-token': this.token },
      transports: ['websocket'],
      reconnection: false,
    });
    this.socket = socket;

    socket.on('stdout', (chunk) => this._onStdout(decodeChunk(chunk)));
    socket.on('stderr', (chunk) => this.onLog('[stderr] ' + decodeChunk(chunk)));

    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('引擎会话超时：等待 ready 事件超过 ' + timeoutMs + 'ms（检查智子余额/VIP）')), timeoutMs);
      socket.once('ready', () => { clearTimeout(timer); resolve(); });
      socket.once('connect_error', (e) => { clearTimeout(timer); reject(new Error('引擎连接失败: ' + e.message)); });
    });
    return this;
  }

  _onStdout(text) {
    this.stdoutBuf += text;
    let idx;
    while ((idx = this.stdoutBuf.indexOf('\n')) !== -1) {
      const line = this.stdoutBuf.slice(0, idx).trim();
      this.stdoutBuf = this.stdoutBuf.slice(idx + 1);
      if (!line) continue;
      if (line.startsWith('info ')) {
        this._handleInfoLine(line);
        continue;
      }
      // GTP 应答: =id ... 或 ?id ...
      const m = /^([=?])(\d*)\s*(.*)$/.exec(line);
      if (m) {
        const id = Number(m[2]);
        if (Number.isFinite(id) && this.pending.has(id)) {
          const p = this.pending.get(id);
          this.pending.delete(id);
          if (m[1] === '=') p.resolve(m[3]);
          else p.reject(new Error('GTP 命令失败: ' + m[3]));
          continue;
        }
        if (Number.isFinite(id) || m[1] === '=' || m[1] === '?') continue; // 未注册的 GTP 应答：静默忽略
      }
      this.onLog('[gtp] ' + line);
    }
  }

  _handleInfoLine(line) {
    // 一行可能含多个 info 块
    const blocks = line.split(/(?=info )/).filter((s) => s.trim().startsWith('info '));
    for (const b of blocks) {
      const info = parseInfo(b);
      if (info) {
        this._seq++;
        for (const fn of this.infoListeners) {
          try { fn(info); } catch {}
        }
      }
    }
  }

  // 连续分析：仅首次发送 kata-analyze；之后每次 play 后 KataGo 复用搜索树继续搜索，
  // 不 stop/start，等效精度显著高于冷启动，速度更快
  async analyzeLive(mover, { intervalCs = 2, maxVisits = 50, timeoutMs = 8000, abortCheck = null } = {}) {
    let best = null;
    const candMap = new Map();
    if (!this._streaming) {
      this._streaming = true;
      // 空闲时确认回执约 50ms（实测 cfg4）；分析进行中才慢，而进行中走 else 分支
      await this.cmd(`kata-analyze ${mover} ${intervalCs}`);
    } else {
      // 流水线落子后：先等落子确认（保证桥接器已处理 play），再等新根重启，
      // 避免捕获旧盘面的残留 info（旧根访问量高会立刻满足等待条件 → 选点错位）
      await this.flushAcks();
      await new Promise((r) => setTimeout(r, 80));
    }
    const marker = this._seq;
    const handler = (info) => {
      if (info.order === 0) best = info;
      if (info.move) {
        const prev = candMap.get(info.move);
        if (!prev || (info.visits ?? 0) >= (prev.visits ?? 0)) candMap.set(info.move, info);
      }
    };
    const remove = this.addInfoListener(handler);
    try {
      const deadline = Date.now() + timeoutMs;
      await new Promise((resolve) => {
        const poll = () => {
          if (abortCheck && abortCheck()) return resolve();
          if (Date.now() > deadline) return resolve();
          if (best && this._seq > marker) {
            const got = (best.visits ?? 0) >= maxVisits;
            if (got) {
              // 自适应加深：一选与二选胜率接近（复杂局面）继续搜索至 2 倍，但不超过时限
              const sorted = [...candMap.values()].sort((a, b) => (a.order ?? 99) - (b.order ?? 99));
              const close = sorted.length >= 2 && (sorted[0].winrate ?? 0) - (sorted[1].winrate ?? 0) < 0.05;
              if (!close || (best.visits ?? 0) >= maxVisits * 2) return resolve();
            }
          }
          setTimeout(poll, 20);
        };
        poll();
      });
    } finally {
      remove();
    }
    if (!best) {
      if (abortCheck && abortCheck()) throw new Error('任务已取消');
      throw new Error('分析超时：未收到 KataGo info（网络或引擎繁忙）');
    }
    const candidates = [...candMap.values()].sort((a, b) => (a.order ?? 99) - (b.order ?? 99));
    return { best, candidates };
  }

  async stopLive() {
    if (this._streaming) {
      this._streaming = false;
      this.cmdNoWait('stop');   // 不等待：随后 close 直接断开，stop 往返不阻塞停止
    }
  }

  _cmdId() { return ++this.idc; }

  cmd(text, timeoutMs = 30000) {
    const id = this._cmdId();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.pending.delete(id); reject(new Error('GTP 超时: ' + text)); }, timeoutMs);
      this.pending.set(id, {
        resolve: (v) => { clearTimeout(timer); resolve(v); },
        reject: (e) => { clearTimeout(timer); reject(e); },
      });
      this.socket.emit('stdin', `${id} ${text}\n`);
    });
  }

  // 流水线命令：不等待确认（由 flushAcks 统一校验）
  cmdNoWait(text) {
    const id = this._cmdId();
    const ack = new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.pending.delete(id); reject(new Error('GTP 超时: ' + text)); }, 30000);
      this.pending.set(id, {
        resolve: (v) => { clearTimeout(timer); resolve(v); },
        reject: (e) => { clearTimeout(timer); reject(e); },
      });
    });
    this.socket.emit('stdin', `${id} ${text}\n`);
    ack.catch(() => {});   // 流水命令失败不抛未处理拒绝，由 analyze 的确认作为屏障
    this._pendingAcks.push(ack);
    return ack;
  }

  // 落子 + 重启连续分析：一次发送两条命令（stdin 保序），只等待落子确认
  async playLive(text, nextMover, intervalCs = 2) {
    const id = this._cmdId();
    const ack = new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.pending.delete(id); reject(new Error('GTP 超时: ' + text)); }, 30000);
      this.pending.set(id, {
        resolve: (v) => { clearTimeout(timer); resolve(v); },
        reject: (e) => { clearTimeout(timer); reject(e); },
      });
    });
    this.socket.emit('stdin', `${id} ${text}\n`);
    const id2 = this._cmdId();
    this.socket.emit('stdin', `${id2} kata-analyze ${nextMover} ${intervalCs}\n`);
    this._pendingAcks.push(ack);   // 流水线：不逐手等待，遍末统一校验
    this._streaming = true;
  }

  // 回退/清盘 + 重启分析（与 playLive 同模式：等命令确认，桥接器自动停旧分析）
  async undoLive(nextMover, intervalCs = 2) {
    const id = this._cmdId();
    const ack = new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.pending.delete(id); reject(new Error('GTP 超时: undo')); }, 30000);
      this.pending.set(id, {
        resolve: (v) => { clearTimeout(timer); resolve(v); },
        reject: (e) => { clearTimeout(timer); reject(e); },
      });
    });
    this.socket.emit('stdin', `${id} undo\n`);
    const id2 = this._cmdId();
    this.socket.emit('stdin', `${id2} kata-analyze ${nextMover} ${intervalCs}\n`);
    await ack;
    this._streaming = true;
  }

  async clearLive(nextMover, intervalCs = 2) {
    const id = this._cmdId();
    const ack = new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.pending.delete(id); reject(new Error('GTP 超时: clear_board')); }, 30000);
      this.pending.set(id, {
        resolve: (v) => { clearTimeout(timer); resolve(v); },
        reject: (e) => { clearTimeout(timer); reject(e); },
      });
    });
    this.socket.emit('stdin', `${id} clear_board\n`);
    const id2 = this._cmdId();
    this.socket.emit('stdin', `${id2} kata-analyze ${nextMover} ${intervalCs}\n`);
    await ack;
    this._streaming = true;
  }

  // 等待全部落子确认（遍末调用；任一失败即抛错）
  async flushAcks() {
    const acks = this._pendingAcks;
    this._pendingAcks = [];
    if (acks.length) await Promise.race([Promise.all(acks), new Promise((r) => setTimeout(r, 2000))]);
  }

  // 回退 n 手（每遍结束后回到初始局面），并复位分析流标记
  async undoNTimes(n) {
    for (let i = 0; i < n; i++) this.cmdNoWait('undo');
    await this.flushAcks();
    this._streaming = false;
  }

  // 外部直接落子/同步后调用：告知引擎分析流已中断，下次 analyzeLive 需重启
  markStopped() {
    this._streaming = false;
  }

  // 同步一套局面（含摆子/让子），随后可开始分析
  async syncPosition({ size, komi, moves, setupB = [], setupW = [], rules = 'chinese' }) {
    await this.cmd(`boardsize ${size}`);
    await this.cmd(`komi ${komi}`);
    await this.cmd(`kata-set-rules ${rules}`);
    await this.cmd('clear_board');
    // 摆子：逐子 play 重放（题目/让子局面一般无提前提子）
    for (const s of setupB) await this.cmd(`play B ${gtpPoint(s.x, s.y, size)}`);
    for (const s of setupW) await this.cmd(`play W ${gtpPoint(s.x, s.y, size)}`);
    for (const m of moves) {
      if (m.pass) await this.cmd(`play ${m.color} pass`);
      else await this.cmd(`play ${m.color} ${gtpPoint(m.x, m.y, size)}`);
    }
  }

  // 单点分析：返回达到 maxVisits 或超时前的最后一条 order=0 信息
  async analyze(mover, { intervalCs = 10, maxVisits = 50, timeoutMs = 15000, ownership = false } = {}) {
    let best = null;
    const candMap = new Map(); // move -> 最新 info
    const handler = (info) => {
      if (info.order === 0) best = info;
      if (info.move) {
        const prev = candMap.get(info.move);
        if (!prev || (info.visits ?? 0) >= (prev.visits ?? 0)) candMap.set(info.move, info);
      }
    };
    const remove = this.addInfoListener(handler);
    try {
      await this.cmd(`kata-analyze ${mover} ${intervalCs}${ownership ? ' ownership true' : ''}`);
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        if (best && best.visits >= maxVisits) break;
        await new Promise((r) => setTimeout(r, 100));
      }
      await this.cmd('stop', 10000).catch(() => {});
    } finally {
      remove();
    }
    if (!best) throw new Error('分析超时：未收到 KataGo info（网络或引擎繁忙）');
    const candidates = [...candMap.values()].sort((a, b) => (a.order ?? 99) - (b.order ?? 99));
    return { best, candidates };
  }

  async close() {
    if (this.socket) {
      try { this.socket.emit('stdin', 'stop\n'); } catch {}
      this.socket.removeAllListeners();
      this.socket.disconnect();
      this.socket = null;
    }
  }
}

function gtpPoint(x, y, size) {
  const L = 'ABCDEFGHJKLMNOPQRST';
  return L[x] + String(size - y);
}

export function parseInfo(line) {
  // info move Q16 visits 1234 winrate 0.52 scoreLead 1.8 order 0 pv Q16 D4 ...
  // ownership 等数组字段以 [ v v ... ] 形式出现
  const toks = line.trim().split(/\s+/);
  if (toks[0] !== 'info') return null;
  const info = {};
  let i = 1;
  while (i < toks.length) {
    const k = toks[i];
    if (k === 'pv') {
      info.pv = toks.slice(i + 1);
      break;
    }
    if (typeof toks[i + 1] === 'string' && toks[i + 1].startsWith('[')) {
      // 数组字段：[v1 v2 ...]（括号可能与数字粘连，如 '[0.1' '0.2]'）
      const vals = [];
      let j = i + 1;
      let closed = false;
      while (j < toks.length && !closed) {
        const raw = toks[j];
        const t = raw.replace(/^\[/, '').replace(/\]$/, '');
        if (t !== '') vals.push(Number(t));
        if (raw.endsWith(']')) closed = true;
        j++;
      }
      info[k] = vals;
      i = j;
      continue;
    }
    const v = toks[i + 1];
    info[k] = /^-?\d+(\.\d+)?(e-?\d+)?$/.test(v) ? Number(v) : v;
    i += 2;
  }
  return info;
}
