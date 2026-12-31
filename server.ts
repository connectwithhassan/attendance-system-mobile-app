import express from 'express';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
app.use(express.json({ limit: '5mb' }));

const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === 'production';

// ZKTeco TCP/IP protocol constants (Port 4370)
const ZK_TCP_MAGIC_1 = 0x5050;
const ZK_TCP_MAGIC_2 = 0x7d82;
const CMD_CONNECT = 1000;
const CMD_EXIT = 1001;
const CMD_ACK_OK = 2000;

function zkChecksum(buf: Buffer): number {
  let sum = 0;
  for (let i = 0; i < buf.length; i += 2) {
    if (i + 1 < buf.length) {
      sum += buf.readUInt16LE(i);
    } else {
      sum += buf[i];
    }
    if (sum > 0xffff) {
      sum = (sum & 0xffff) + 1;
    }
  }
  return ~sum & 0xffff;
}

function createZkTcpPacket(
  command: number,
  sessionId: number,
  replyId: number,
  payload: Buffer = Buffer.alloc(0)
): Buffer {
  const inner = Buffer.alloc(8 + payload.length);
  inner.writeUInt16LE(command, 0);
  inner.writeUInt16LE(0, 2); // checksum placeholder
  inner.writeUInt16LE(sessionId, 4);
  inner.writeUInt16LE(replyId, 6);
  payload.copy(inner, 8);

  const checksum = zkChecksum(inner);
  inner.writeUInt16LE(checksum, 2);

  // TCP wrapper: 8-byte prefix [0x5050, 0x7D82, inner.length (uint32 LE)]
  const packet = Buffer.alloc(8 + inner.length);
  packet.writeUInt16LE(ZK_TCP_MAGIC_1, 0);
  packet.writeUInt16LE(ZK_TCP_MAGIC_2, 2);
  packet.writeUInt32LE(inner.length, 4);
  inner.copy(packet, 8);
  return packet;
}

function isValidIpv4OrHostname(host: string): boolean {
  const trimmed = host.trim();
  if (!trimmed || trimmed.length > 253) return false;
  // Disallow loopback/metadata endpoints for safety
  if (
    trimmed === 'localhost' ||
    trimmed.startsWith('127.') ||
    trimmed === '169.254.169.254' ||
    trimmed === '::1'
  ) {
    return false;
  }
  return /^[a-zA-Z0-9.-]+$/.test(trimmed);
}

interface ZkTestResult {
  connected: boolean;
  sessionId?: number;
  message: string;
  latencyMs: number;
}

function probeZKTecoTcp(ip: string, port: number, timeoutMs = 4000): Promise<ZkTestResult> {
  return new Promise((resolve) => {
    const started = Date.now();
    const socket = new net.Socket();
    let settled = false;

    const done = (result: ZkTestResult) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(result);
    };

    socket.setTimeout(timeoutMs);

    socket.on('connect', () => {
      const connectPacket = createZkTcpPacket(CMD_CONNECT, 0, 0);
      socket.write(connectPacket);
    });

    socket.on('data', (data) => {
      const latencyMs = Date.now() - started;
      if (data.length >= 16) {
        const replyCode = data.readUInt16LE(8);
        const sessionId = data.readUInt16LE(12);
        if (replyCode === CMD_ACK_OK) {
          // Cleanly send CMD_EXIT before closing
          socket.write(createZkTcpPacket(CMD_EXIT, sessionId, 1));
          done({
            connected: true,
            sessionId,
            latencyMs,
            message: `ZKTeco device acknowledged handshake (Session #${sessionId}, ${latencyMs}ms).`,
          });
          return;
        }
      }
      done({
        connected: false,
        latencyMs,
        message: 'TCP port responded, but reply did not match ZKTeco TCP protocol framing.',
      });
    });

    socket.on('timeout', () => {
      done({
        connected: false,
        latencyMs: Date.now() - started,
        message: `Connection timed out after ${timeoutMs}ms reaching ${ip}:${port}. If running in cloud preview, private LAN IPs (192.168.x.x) are unreachable—use USB attlog.dat/CSV import or self-host on your office LAN.`,
      });
    });

    socket.on('error', (err) => {
      done({
        connected: false,
        latencyMs: Date.now() - started,
        message: `Could not reach ${ip}:${port} (${err.message}). Ensure the ZKTeco device is on the same local network or import attlog.dat / CSV directly.`,
      });
    });

    socket.connect(port, ip);
  });
}

app.get('/api/health', (_req, res) => {
  res.json({ status: 'ok', service: 'tms-ultimate-server' });
});

app.post('/api/zk/sync', async (req, res) => {
  const ip = typeof req.body?.ip === 'string' ? req.body.ip.trim() : '';
  const port = Number(req.body?.port ?? 4370);

  if (!isValidIpv4OrHostname(ip)) {
    res.status(400).json({
      ok: false,
      message: 'Please enter a valid device IP address (e.g., 192.168.1.201).',
    });
    return;
  }

  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    res.status(400).json({
      ok: false,
      message: 'Port must be a valid TCP port number (default: 4370).',
    });
    return;
  }

  const probe = await probeZKTecoTcp(ip, port, 4000);
  if (!probe.connected) {
    res.status(200).json({
      ok: false,
      ip,
      port,
      latencyMs: probe.latencyMs,
      message: probe.message,
    });
    return;
  }

  res.json({
    ok: true,
    ip,
    port,
    sessionId: probe.sessionId,
    latencyMs: probe.latencyMs,
    message: probe.message,
    syncedAt: new Date().toISOString(),
  });
});

async function startServer() {
  const httpServer = http.createServer(app);

  if (!isProduction) {
    const disableHmr = process.env.DISABLE_HMR === 'true';
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: disableHmr ? false : { server: httpServer },
        ws: disableHmr ? false : undefined,
        watch: disableHmr ? null : undefined,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Attendify Pro server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start Attendify Pro server:', err);
  process.exit(1);
});
