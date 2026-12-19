'use strict';

const net = require('net');
const dgram = require('dgram');

const CMD_CONNECT = 1000;
const CMD_EXIT = 1001;
const CMD_ENABLEDEVICE = 1002;
const CMD_DISABLEDEVICE = 1003;
const CMD_AUTH = 1102;

const CMD_USERTEMP_RRQ = 9;
const CMD_ATTLOG_RRQ = 13;

const CMD_PREPARE_DATA = 1500;
const CMD_DATA = 1501;
const CMD_FREE_DATA = 1502;
const CMD_DATA_WRRQ = 1503;
const CMD_DATA_RDY = 1504;

const CMD_ACK_OK = 2000;
const CMD_ACK_ERROR = 2001;
const CMD_ACK_DATA = 2002;
const CMD_ACK_UNAUTH = 2005;

const FCT_USER = 5;
const TCP_MAGIC_1 = 0x5050;
const TCP_MAGIC_2 = 0x7d82;

function computeChecksum(buf) {
  let sum = 0;
  for (let i = 0; i < buf.length; i += 2) {
    if (i + 1 < buf.length) {
      sum += buf.readUInt16LE(i);
    } else {
      sum += buf[i];
    }
    if (sum > 0xffff) {
      sum = (sum & 0xffff) + (sum >>> 16);
    }
  }
  while (sum > 0xffff) {
    sum = (sum & 0xffff) + (sum >>> 16);
  }
  return (~sum) & 0xffff;
}

function createInnerPacket(command, sessionId, replyId, payload) {
  const pay = payload || Buffer.alloc(0);
  const packet = Buffer.alloc(8 + pay.length);
  packet.writeUInt16LE(command & 0xffff, 0);
  packet.writeUInt16LE(0, 2);
  packet.writeUInt16LE(sessionId & 0xffff, 4);
  packet.writeUInt16LE(replyId & 0xffff, 6);
  pay.copy(packet, 8);
  const checksum = computeChecksum(packet);
  packet.writeUInt16LE(checksum, 2);
  return packet;
}

function makeCommKey(key, sessionId) {
  let k = 0n;
  for (let i = 0; i < 32; i++) {
    if ((key & (1 << i)) !== 0) {
      k = (k << 1n) | 1n;
    } else {
      k = k << 1n;
    }
  }
  k += BigInt(sessionId & 0xffff);
  const b0 = Number(k & 0xffn) ^ 'Z'.charCodeAt(0);
  const b1 = Number((k >> 8n) & 0xffn) ^ 'K'.charCodeAt(0);
  const b2 = Number((k >> 16n) & 0xffn) ^ 'S'.charCodeAt(0);
  const b3 = Number((k >> 24n) & 0xffn) ^ 'O'.charCodeAt(0);

  const h0 = b2 | (b3 << 8);
  const h1 = b0 | (b1 << 8);
  const ticks = 50;
  const out = Buffer.alloc(4);
  out[0] = (h0 & 0xff) ^ ticks;
  out[1] = ((h0 >> 8) & 0xff) ^ ticks;
  out[2] = ticks;
  out[3] = ((h1 >> 8) & 0xff) ^ ticks;
  return out;
}

function stripDatasetLengthPrefix(raw) {
  if (!raw || raw.length < 4) return Buffer.alloc(0);
  const declared = raw.readUInt32LE(0);
  if (declared > 0 && declared <= raw.length - 4) {
    return raw.subarray(4, 4 + declared);
  }
  return raw.subarray(4);
}

function readNullTerminatedString(buf, offset, maxLen) {
  const limit = Math.min(buf.length, offset + maxLen);
  let end = offset;
  while (end < limit && buf[end] !== 0) {
    end++;
  }
  return buf.subarray(offset, end).toString('utf8').trim();
}

function parsePositiveInt(str, fallback) {
  const digits = String(str || '').replace(/[^0-9]/g, '');
  if (digits) {
    const v = parseInt(digits, 10);
    if (Number.isFinite(v) && v > 0) return v;
  }
  return fallback;
}

function decodeZkTime(t) {
  let rem = Math.floor(t);
  const second = rem % 60;
  rem = Math.floor(rem / 60);
  const minute = rem % 60;
  rem = Math.floor(rem / 60);
  const hour = rem % 24;
  rem = Math.floor(rem / 24);
  const day = (rem % 31) + 1;
  rem = Math.floor(rem / 31);
  const month = (rem % 12) + 1;
  rem = Math.floor(rem / 12);
  const year = rem + 2000;

  if (year < 2000 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) {
    return null;
  }
  const pad = (n) => String(n).padStart(2, '0');
  return `${year}-${pad(month)}-${pad(day)}T${pad(hour)}:${pad(minute)}:${pad(second)}`;
}

function parseUsers(raw) {
  const users = [];
  if (!raw || raw.length < 28) return users;
  let data = stripDatasetLengthPrefix(raw);
  if (data.length < 28) data = raw;
  const recordSize = data.length % 72 === 0 ? 72 : data.length % 28 === 0 ? 28 : 72;

  for (let off = 0; off + recordSize <= data.length; off += recordSize) {
    const uid = data.readUInt16LE(off);
    let name;
    let userIdStr;
    if (recordSize === 72) {
      name = readNullTerminatedString(data, off + 11, 24);
      userIdStr = readNullTerminatedString(data, off + 48, 9);
    } else {
      name = readNullTerminatedString(data, off + 8, 8);
      const numericId = data.readUInt32LE(off + 24);
      userIdStr = numericId > 0 ? String(numericId) : String(uid);
    }
    const parsedUserId = parsePositiveInt(userIdStr || String(uid), uid);
    if (parsedUserId <= 0) continue;
    users.push({
      userId: parsedUserId,
      name: name || `Employee #${parsedUserId}`,
    });
  }
  return users;
}

function parseAttendance(raw) {
  const punches = [];
  if (!raw || raw.length < 8) return punches;
  let data = stripDatasetLengthPrefix(raw);
  if (data.length < 8) data = raw;

  let recordSize = 40;
  if (data.length % 40 === 0) recordSize = 40;
  else if (data.length % 16 === 0) recordSize = 16;
  else if (data.length % 8 === 0) recordSize = 8;

  for (let off = 0; off + recordSize <= data.length; off += recordSize) {
    let parsedUserId;
    let encodedTime;
    if (recordSize === 40) {
      const uid = data.readUInt16LE(off);
      const userIdStr = readNullTerminatedString(data, off + 2, 24);
      parsedUserId = parsePositiveInt(userIdStr, uid);
      encodedTime = data.readUInt32LE(off + 27);
    } else if (recordSize === 16) {
      parsedUserId = data.readUInt32LE(off);
      encodedTime = data.readUInt32LE(off + 4);
    } else {
      parsedUserId = data.readUInt16LE(off);
      encodedTime = data.readUInt32LE(off + 4);
    }
    if (parsedUserId <= 0 || encodedTime <= 0) continue;
    const timestamp = decodeZkTime(encodedTime);
    if (!timestamp) continue;
    punches.push({ userId: parsedUserId, timestamp });
  }
  return punches;
}

class TcpTransport {
  constructor(ip, port, timeoutMs) {
    this.ip = ip;
    this.port = port;
    this.timeoutMs = timeoutMs;
    this.socket = null;
    this.buffer = Buffer.alloc(0);
    this.waiters = [];
    this.closedError = null;
  }

  connect() {
    return new Promise((resolve, reject) => {
      const sock = new net.Socket();
      this.socket = sock;
      let settled = false;

      const timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          sock.destroy();
          reject(new Error('TCP connection timed out'));
        }
      }, this.timeoutMs);

      sock.once('connect', () => {
        clearTimeout(timer);
        if (!settled) {
          settled = true;
          resolve();
        }
      });

      sock.on('data', (chunk) => {
        this.buffer = Buffer.concat([this.buffer, chunk]);
        this._flushWaiters();
      });

      sock.on('error', (err) => {
        clearTimeout(timer);
        this.closedError = err;
        if (!settled) {
          settled = true;
          reject(err);
        }
        this._rejectAll(err);
      });

      sock.on('close', () => {
        const err = this.closedError || new Error('TCP connection closed by ZKTeco device');
        this.closedError = err;
        this._rejectAll(err);
      });

      sock.connect(this.port, this.ip);
    });
  }

  _flushWaiters() {
    while (this.waiters.length > 0) {
      const w = this.waiters[0];
      if (this.buffer.length >= w.length) {
        this.waiters.shift();
        clearTimeout(w.timer);
        const out = this.buffer.subarray(0, w.length);
        this.buffer = this.buffer.subarray(w.length);
        w.resolve(out);
      } else {
        break;
      }
    }
  }

  _rejectAll(err) {
    while (this.waiters.length > 0) {
      const w = this.waiters.shift();
      clearTimeout(w.timer);
      w.reject(err);
    }
  }

  readExactly(length) {
    if (this.buffer.length >= length) {
      const out = this.buffer.subarray(0, length);
      this.buffer = this.buffer.subarray(length);
      return Promise.resolve(out);
    }
    if (this.closedError) {
      return Promise.reject(this.closedError);
    }
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        const idx = this.waiters.indexOf(entry);
        if (idx >= 0) this.waiters.splice(idx, 1);
        reject(new Error('TCP read timed out'));
      }, this.timeoutMs);
      const entry = { length, resolve, reject, timer };
      this.waiters.push(entry);
    });
  }

  async sendInner(inner) {
    const wrapped = Buffer.alloc(8 + inner.length);
    wrapped.writeUInt16LE(TCP_MAGIC_1, 0);
    wrapped.writeUInt16LE(TCP_MAGIC_2, 2);
    wrapped.writeUInt32LE(inner.length, 4);
    inner.copy(wrapped, 8);
    await new Promise((resolve, reject) => {
      this.socket.write(wrapped, (err) => (err ? reject(err) : resolve()));
    });
  }

  async receiveInner() {
    const header = await this.readExactly(8);
    const m1 = header.readUInt16LE(0);
    const m2 = header.readUInt16LE(2);
    if (m1 !== TCP_MAGIC_1 || m2 !== TCP_MAGIC_2) {
      throw new Error('Invalid ZKTeco TCP header');
    }
    const len = header.readUInt32LE(4);
    if (len < 8 || len > 4 * 1024 * 1024) {
      throw new Error(`Invalid ZKTeco TCP packet length: ${len}`);
    }
    return this.readExactly(len);
  }

  close() {
    try {
      if (this.socket) this.socket.destroy();
    } catch {
      // ignore
    }
  }
}

class UdpTransport {
  constructor(ip, port, timeoutMs) {
    this.ip = ip;
    this.port = port;
    this.timeoutMs = timeoutMs;
    this.socket = null;
    this.queue = [];
    this.waiters = [];
  }

  connect() {
    return new Promise((resolve, reject) => {
      const sock = dgram.createSocket('udp4');
      this.socket = sock;

      sock.on('message', (msg) => {
        if (this.waiters.length > 0) {
          const w = this.waiters.shift();
          clearTimeout(w.timer);
          w.resolve(msg);
        } else {
          this.queue.push(msg);
        }
      });

      sock.on('error', (err) => {
        while (this.waiters.length > 0) {
          const w = this.waiters.shift();
          clearTimeout(w.timer);
          w.reject(err);
        }
      });

      sock.bind(0, () => resolve());
      sock.once('error', reject);
    });
  }

  sendInner(inner) {
    return new Promise((resolve, reject) => {
      this.socket.send(inner, this.port, this.ip, (err) => (err ? reject(err) : resolve()));
    });
  }

  receiveInner() {
    if (this.queue.length > 0) {
      return Promise.resolve(this.queue.shift());
    }
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        const idx = this.waiters.indexOf(entry);
        if (idx >= 0) this.waiters.splice(idx, 1);
        reject(new Error('UDP read timed out'));
      }, this.timeoutMs);
      const entry = { resolve, reject, timer };
      this.waiters.push(entry);
    });
  }

  close() {
    try {
      if (this.socket) this.socket.close();
    } catch {
      // ignore
    }
  }
}

class ZkSession {
  constructor(ip, port, timeoutMs, useTcp) {
    this.useTcp = useTcp;
    this.transport = useTcp
      ? new TcpTransport(ip, port, timeoutMs)
      : new UdpTransport(ip, port, timeoutMs);
    this.sessionId = 0;
    this.replyId = 0xffff;
  }

  async connect(password = 0) {
    await this.transport.connect();
    this.sessionId = 0;
    this.replyId = 0xffff;
    const reply = await this.sendCommand(CMD_CONNECT, Buffer.alloc(0));
    this.sessionId = reply.sessionId;
    this.replyId = reply.replyId;

    if (reply.command === CMD_ACK_UNAUTH) {
      const commKey = makeCommKey(password, this.sessionId);
      const authReply = await this.sendCommand(CMD_AUTH, commKey);
      if (authReply.command !== CMD_ACK_OK) {
        throw new Error(`Device rejected authentication (code ${authReply.command})`);
      }
    } else if (reply.command !== CMD_ACK_OK) {
      throw new Error(`Unexpected connect response (code ${reply.command})`);
    }
  }

  async sendCommand(command, payload) {
    this.replyId = (this.replyId + 1) & 0xffff;
    const inner = createInnerPacket(command, this.sessionId, this.replyId, payload);
    await this.transport.sendInner(inner);
    return this.receivePacket();
  }

  async receivePacket() {
    const inner = await this.transport.receiveInner();
    if (!inner || inner.length < 8) {
      throw new Error('Truncated ZKTeco response packet');
    }
    return {
      command: inner.readUInt16LE(0),
      sessionId: inner.readUInt16LE(4),
      replyId: inner.readUInt16LE(6),
      payload: inner.subarray(8),
    };
  }

  async disableDevice() {
    try {
      await this.sendCommand(CMD_DISABLEDEVICE, Buffer.from([0, 0, 0, 0]));
    } catch {
      // ignore
    }
  }

  async enableDevice() {
    try {
      await this.sendCommand(CMD_ENABLEDEVICE, Buffer.alloc(0));
    } catch {
      // ignore
    }
  }

  async disconnect() {
    try {
      await this.sendCommand(CMD_EXIT, Buffer.alloc(0));
    } catch {
      // ignore
    }
  }

  close() {
    this.transport.close();
  }

  async readDataset(command, fct) {
    try {
      const buffered = await this.readWithBuffer(command, fct);
      if (buffered !== null) return buffered;
    } catch {
      // Fall back to direct streaming command
    }

    const reqPayload = command === CMD_USERTEMP_RRQ ? Buffer.from([fct & 0xff]) : Buffer.alloc(0);
    const reply = await this.sendCommand(command, reqPayload);
    if (reply.command === CMD_DATA || reply.command === CMD_ACK_DATA) {
      return reply.payload;
    }
    if (reply.command === CMD_PREPARE_DATA) {
      const expected = reply.payload.length >= 4 ? reply.payload.readUInt32LE(0) : 0;
      return this.receiveStreamedData(expected);
    }
    return Buffer.alloc(0);
  }

  async readWithBuffer(command, fct) {
    const cmdBuf = Buffer.alloc(11);
    cmdBuf[0] = 0x01;
    cmdBuf.writeUInt16LE(command & 0xffff, 1);
    cmdBuf[3] = fct & 0xff;

    const reply = await this.sendCommand(CMD_DATA_WRRQ, cmdBuf);
    if (reply.command === CMD_DATA || reply.command === CMD_ACK_DATA) {
      return reply.payload;
    }
    if (reply.command !== CMD_ACK_OK || reply.payload.length < 5) {
      return null;
    }

    const totalSize = reply.payload.readUInt32LE(1);
    if (totalSize <= 0) {
      try {
        await this.sendCommand(CMD_FREE_DATA, Buffer.alloc(0));
      } catch {
        // ignore
      }
      return Buffer.alloc(0);
    }

    const chunks = [];
    const maxChunk = this.useTcp ? 0xff00 : 16384;
    let offset = 0;

    while (offset < totalSize) {
      const toRead = Math.min(maxChunk, totalSize - offset);
      const req = Buffer.alloc(8);
      req.writeUInt32LE(offset, 0);
      req.writeUInt32LE(toRead, 4);

      const chunkReply = await this.sendCommand(CMD_DATA_RDY, req);
      if (chunkReply.command === CMD_DATA || chunkReply.command === CMD_ACK_DATA) {
        chunks.push(chunkReply.payload);
        offset += chunkReply.payload.length;
        if (chunkReply.payload.length === 0) break;
      } else if (chunkReply.command === CMD_PREPARE_DATA) {
        const expected =
          chunkReply.payload.length >= 4 ? chunkReply.payload.readUInt32LE(0) : toRead;
        const streamed = await this.receiveStreamedData(expected);
        chunks.push(streamed);
        offset += streamed.length;
        if (streamed.length === 0) break;
      } else {
        break;
      }
    }

    try {
      await this.sendCommand(CMD_FREE_DATA, Buffer.alloc(0));
    } catch {
      // ignore
    }

    return Buffer.concat(chunks);
  }

  async receiveStreamedData(expectedSize) {
    const chunks = [];
    let total = 0;
    for (let i = 0; i < 10000; i++) {
      const pkt = await this.receivePacket();
      if (pkt.command === CMD_DATA || pkt.command === CMD_ACK_DATA) {
        chunks.push(pkt.payload);
        total += pkt.payload.length;
      } else if (pkt.command === CMD_ACK_OK || pkt.command === CMD_ACK_ERROR) {
        break;
      }
      if (expectedSize > 0 && total >= expectedSize) {
        try {
          const ack = await this.receivePacket();
          if (ack.command === CMD_DATA) {
            chunks.push(ack.payload);
          }
        } catch {
          // ignore trailing ack timeout
        }
        break;
      }
    }
    return Buffer.concat(chunks);
  }
}

async function performSync(ip, port, timeoutMs, password, useTcp, started) {
  const session = new ZkSession(ip, port, timeoutMs, useTcp);
  try {
    await session.connect(password);
    await session.disableDevice();

    const rawUsers = await session.readDataset(CMD_USERTEMP_RRQ, FCT_USER);
    const rawAtt = await session.readDataset(CMD_ATTLOG_RRQ, 0);

    await session.enableDevice();
    await session.disconnect();

    const users = parseUsers(rawUsers);
    const punches = parseAttendance(rawAtt);
    const protocol = useTcp ? 'TCP' : 'UDP';

    return {
      ok: true,
      ip,
      port,
      protocol,
      latencyMs: Date.now() - started,
      users,
      punches,
      message: `Connected to ${ip}:${port} (${protocol}) · Loaded ${users.length} employees & ${punches.length} attendance punches.`,
    };
  } finally {
    session.close();
  }
}

async function syncZKTecoDeviceNode(ip, port = 4370, timeoutMs = 8000, password = 0) {
  const cleanIp = String(ip || '').trim();
  const cleanPort = Number(port) || 4370;
  const started = Date.now();
  if (!cleanIp) {
    return { ok: false, message: 'Device IP address is required.' };
  }

  let tcpError = null;
  try {
    return await performSync(cleanIp, cleanPort, timeoutMs, password, true, started);
  } catch (err) {
    tcpError = err;
  }

  try {
    return await performSync(cleanIp, cleanPort, timeoutMs, password, false, started);
  } catch (udpError) {
    return {
      ok: false,
      ip: cleanIp,
      port: cleanPort,
      latencyMs: Date.now() - started,
      message: `Could not connect to ZKTeco at ${cleanIp}:${cleanPort} (TCP: ${
        tcpError?.message || 'failed'
      } | UDP: ${
        udpError?.message || 'failed'
      }). Verify your Windows PC is on the same LAN subnet as the biometric machine.`,
    };
  }
}

module.exports = { syncZKTecoDeviceNode };
