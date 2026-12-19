package com.tmsultimate.payroll;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Native Android Capacitor plugin speaking the exact ZKTeco binary protocol (TCP & UDP port 4370)
 * compatible with pyzk — connects directly from the Android phone over office Wi-Fi without any PC server.
 */
@CapacitorPlugin(name = "ZKTeco")
public class ZKTecoPlugin extends Plugin {
    private static final int CMD_CONNECT = 1000;
    private static final int CMD_EXIT = 1001;
    private static final int CMD_ENABLEDEVICE = 1002;
    private static final int CMD_DISABLEDEVICE = 1003;
    private static final int CMD_AUTH = 1102;

    private static final int CMD_USERTEMP_RRQ = 9;
    private static final int CMD_ATTLOG_RRQ = 13;

    private static final int CMD_PREPARE_DATA = 1500;
    private static final int CMD_DATA = 1501;
    private static final int CMD_FREE_DATA = 1502;
    private static final int CMD_DATA_WRRQ = 1503;
    private static final int CMD_DATA_RDY = 1504;

    private static final int CMD_ACK_OK = 2000;
    private static final int CMD_ACK_ERROR = 2001;
    private static final int CMD_ACK_DATA = 2002;
    private static final int CMD_ACK_UNAUTH = 2005;

    private static final int FCT_USER = 5;

    private static final int TCP_MAGIC_1 = 0x5050;
    private static final int TCP_MAGIC_2 = 0x7D82;

    private final ExecutorService executor = Executors.newSingleThreadExecutor();

    @PluginMethod
    public void syncDevice(PluginCall call) {
        final String ip = call.getString("ip", "192.168.0.194").trim();
        final int port = call.getInt("port", 4370);
        final int timeoutMs = call.getInt("timeoutMs", 8000);
        final int password = call.getInt("password", 0);

        if (ip.isEmpty()) {
            call.reject("Device IP address is required.");
            return;
        }

        executor.execute(() -> {
            long started = System.currentTimeMillis();
            Exception tcpError = null;

            // 1. Try TCP first (modern ZKTeco devices over Wi-Fi)
            try {
                JSObject result = performSync(ip, port, timeoutMs, password, true, started);
                call.resolve(result);
                return;
            } catch (Exception e) {
                tcpError = e;
            }

            // 2. Fallback to UDP (exact pyzk default for classic ZKTeco firmware)
            try {
                JSObject result = performSync(ip, port, timeoutMs, password, false, started);
                call.resolve(result);
                return;
            } catch (Exception udpError) {
                JSObject fail = new JSObject();
                fail.put("ok", false);
                fail.put("ip", ip);
                fail.put("port", port);
                fail.put("latencyMs", System.currentTimeMillis() - started);
                String tcpMsg = tcpError != null ? tcpError.getMessage() : "unknown";
                String udpMsg = udpError.getMessage() != null ? udpError.getMessage() : "unknown";
                fail.put(
                    "message",
                    "Could not connect to ZKTeco at " + ip + ":" + port
                        + " (TCP: " + tcpMsg + " | UDP: " + udpMsg
                        + "). Verify your phone is on the same Wi-Fi subnet as the biometric machine."
                );
                call.resolve(fail);
            }
        });
    }

    private JSObject performSync(
        String ip,
        int port,
        int timeoutMs,
        int password,
        boolean useTcp,
        long started
    ) throws IOException {
        ZkSession session = new ZkSession(ip, port, timeoutMs, useTcp);
        try {
            session.connect(password);
            session.disableDevice();

            byte[] rawUsers = session.readDataset(CMD_USERTEMP_RRQ, FCT_USER);
            byte[] rawAtt = session.readDataset(CMD_ATTLOG_RRQ, 0);

            session.enableDevice();
            session.disconnect();

            JSArray users = parseUsers(rawUsers);
            JSArray punches = parseAttendance(rawAtt);

            JSObject res = new JSObject();
            res.put("ok", true);
            res.put("ip", ip);
            res.put("port", port);
            res.put("protocol", useTcp ? "TCP" : "UDP");
            res.put("latencyMs", System.currentTimeMillis() - started);
            res.put("users", users);
            res.put("punches", punches);
            res.put(
                "message",
                "Connected to " + ip + ":" + port + " (" + (useTcp ? "TCP" : "UDP") + ") · Loaded "
                    + users.length() + " employees & " + punches.length() + " attendance punches."
            );
            return res;
        } finally {
            session.closeQuietly();
        }
    }

    private static class ZkPacket {
        final int command;
        final int sessionId;
        final int replyId;
        final byte[] payload;

        ZkPacket(int command, int sessionId, int replyId, byte[] payload) {
            this.command = command;
            this.sessionId = sessionId;
            this.replyId = replyId;
            this.payload = payload;
        }
    }

    private static class ZkSession {
        private final String ip;
        private final int port;
        private final int timeoutMs;
        private final boolean useTcp;

        private Socket tcpSocket;
        private InputStream tcpIn;
        private OutputStream tcpOut;
        private DatagramSocket udpSocket;
        private InetAddress udpAddr;

        private int sessionId = 0;
        private int replyId = 0xFFFF;

        ZkSession(String ip, int port, int timeoutMs, boolean useTcp) {
            this.ip = ip;
            this.port = port;
            this.timeoutMs = timeoutMs;
            this.useTcp = useTcp;
        }

        void connect(int password) throws IOException {
            if (useTcp) {
                tcpSocket = new Socket();
                tcpSocket.connect(new InetSocketAddress(ip, port), timeoutMs);
                tcpSocket.setSoTimeout(timeoutMs);
                tcpIn = tcpSocket.getInputStream();
                tcpOut = tcpSocket.getOutputStream();
            } else {
                udpAddr = InetAddress.getByName(ip);
                udpSocket = new DatagramSocket();
                udpSocket.setSoTimeout(timeoutMs);
            }

            sessionId = 0;
            replyId = 0xFFFF;
            ZkPacket reply = sendCommand(CMD_CONNECT, new byte[0]);
            sessionId = reply.sessionId;
            replyId = reply.replyId;

            if (reply.command == CMD_ACK_UNAUTH) {
                byte[] commKey = makeCommKey(password, sessionId);
                ZkPacket authReply = sendCommand(CMD_AUTH, commKey);
                if (authReply.command != CMD_ACK_OK) {
                    throw new IOException("Device rejected authentication (code " + authReply.command + ")");
                }
            } else if (reply.command != CMD_ACK_OK) {
                throw new IOException("Unexpected connect response (code " + reply.command + ")");
            }
        }

        void disableDevice() {
            try {
                sendCommand(CMD_DISABLEDEVICE, new byte[]{0, 0, 0, 0});
            } catch (Exception ignored) {
            }
        }

        void enableDevice() {
            try {
                sendCommand(CMD_ENABLEDEVICE, new byte[0]);
            } catch (Exception ignored) {
            }
        }

        void disconnect() {
            try {
                sendCommand(CMD_EXIT, new byte[0]);
            } catch (Exception ignored) {
            }
        }

        void closeQuietly() {
            try {
                if (tcpSocket != null) tcpSocket.close();
            } catch (Exception ignored) {
            }
            try {
                if (udpSocket != null) udpSocket.close();
            } catch (Exception ignored) {
            }
        }

        byte[] readDataset(int command, int fct) throws IOException {
            // Try modern buffered transfer (CMD_DATA_WRRQ = 1503) first
            try {
                byte[] buffered = readWithBuffer(command, fct);
                if (buffered != null) {
                    return buffered;
                }
            } catch (Exception ignored) {
                // Fall back to direct streaming command for legacy devices
            }

            // Fallback: direct command (CMD_USERTEMP_RRQ / CMD_ATTLOG_RRQ)
            byte[] reqPayload = (command == CMD_USERTEMP_RRQ) ? new byte[]{(byte) fct} : new byte[0];
            ZkPacket reply = sendCommand(command, reqPayload);
            if (reply.command == CMD_DATA || reply.command == CMD_ACK_DATA) {
                return reply.payload;
            }
            if (reply.command == CMD_PREPARE_DATA) {
                int expectedSize = reply.payload.length >= 4 ? readUInt32LE(reply.payload, 0) : 0;
                return receiveStreamedData(expectedSize);
            }
            return new byte[0];
        }

        private byte[] readWithBuffer(int command, int fct) throws IOException {
            byte[] cmdString = new byte[11];
            cmdString[0] = 0x01;
            cmdString[1] = (byte) (command & 0xFF);
            cmdString[2] = (byte) ((command >> 8) & 0xFF);
            cmdString[3] = (byte) (fct & 0xFF);

            ZkPacket reply = sendCommand(CMD_DATA_WRRQ, cmdString);
            if (reply.command == CMD_DATA || reply.command == CMD_ACK_DATA) {
                return reply.payload;
            }
            if (reply.command != CMD_ACK_OK || reply.payload.length < 5) {
                return null;
            }

            int totalSize = readUInt32LE(reply.payload, 1);
            if (totalSize <= 0) {
                try {
                    sendCommand(CMD_FREE_DATA, new byte[0]);
                } catch (Exception ignored) {
                }
                return new byte[0];
            }

            ByteArrayOutputStream allData = new ByteArrayOutputStream(totalSize);
            int maxChunk = useTcp ? 0xFF00 : 16384;
            int offset = 0;

            while (offset < totalSize) {
                int toRead = Math.min(maxChunk, totalSize - offset);
                ByteBuffer buf = ByteBuffer.allocate(8).order(ByteOrder.LITTLE_ENDIAN);
                buf.putInt(offset);
                buf.putInt(toRead);

                ZkPacket chunkReply = sendCommand(CMD_DATA_RDY, buf.array());
                if (chunkReply.command == CMD_DATA || chunkReply.command == CMD_ACK_DATA) {
                    allData.write(chunkReply.payload);
                    offset += chunkReply.payload.length;
                } else if (chunkReply.command == CMD_PREPARE_DATA) {
                    int chunkExpected = chunkReply.payload.length >= 4
                        ? readUInt32LE(chunkReply.payload, 0)
                        : toRead;
                    byte[] chunkBytes = receiveStreamedData(chunkExpected);
                    allData.write(chunkBytes);
                    offset += chunkBytes.length;
                    if (chunkBytes.length == 0) break;
                } else {
                    break;
                }
            }

            try {
                sendCommand(CMD_FREE_DATA, new byte[0]);
            } catch (Exception ignored) {
            }

            return allData.toByteArray();
        }

        private byte[] receiveStreamedData(int expectedSize) throws IOException {
            ByteArrayOutputStream out = new ByteArrayOutputStream(Math.max(expectedSize, 256));
            int safetyIterations = 0;
            while (safetyIterations++ < 10000) {
                ZkPacket pkt = receivePacket();
                if (pkt.command == CMD_DATA || pkt.command == CMD_ACK_DATA) {
                    out.write(pkt.payload);
                } else if (pkt.command == CMD_ACK_OK) {
                    break;
                } else if (pkt.command == CMD_ACK_ERROR) {
                    break;
                }
                if (expectedSize > 0 && out.size() >= expectedSize) {
                    // Consume trailing CMD_ACK_OK if sent over TCP/UDP
                    try {
                        ZkPacket ack = receivePacket();
                        if (ack.command == CMD_DATA) {
                            out.write(ack.payload);
                        }
                    } catch (Exception ignored) {
                    }
                    break;
                }
            }
            return out.toByteArray();
        }

        private ZkPacket sendCommand(int command, byte[] payload) throws IOException {
            replyId = (replyId + 1) & 0xFFFF;
            byte[] inner = createInnerPacket(command, sessionId, replyId, payload);

            if (useTcp) {
                byte[] wrapped = new byte[8 + inner.length];
                wrapped[0] = (byte) (TCP_MAGIC_1 & 0xFF);
                wrapped[1] = (byte) ((TCP_MAGIC_1 >> 8) & 0xFF);
                wrapped[2] = (byte) (TCP_MAGIC_2 & 0xFF);
                wrapped[3] = (byte) ((TCP_MAGIC_2 >> 8) & 0xFF);
                writeUInt32LE(wrapped, 4, inner.length);
                System.arraycopy(inner, 0, wrapped, 8, inner.length);
                tcpOut.write(wrapped);
                tcpOut.flush();
            } else {
                DatagramPacket dp = new DatagramPacket(inner, inner.length, udpAddr, port);
                udpSocket.send(dp);
            }

            return receivePacket();
        }

        private ZkPacket receivePacket() throws IOException {
            byte[] inner;
            if (useTcp) {
                byte[] tcpHeader = readFully(tcpIn, 8);
                int m1 = readUInt16LE(tcpHeader, 0);
                int m2 = readUInt16LE(tcpHeader, 2);
                if (m1 != TCP_MAGIC_1 || m2 != TCP_MAGIC_2) {
                    throw new IOException("Invalid ZKTeco TCP header");
                }
                int len = readUInt32LE(tcpHeader, 4);
                if (len < 8 || len > 4 * 1024 * 1024) {
                    throw new IOException("Invalid ZKTeco packet length: " + len);
                }
                inner = readFully(tcpIn, len);
            } else {
                byte[] buffer = new byte[65535];
                DatagramPacket dp = new DatagramPacket(buffer, buffer.length);
                udpSocket.receive(dp);
                if (dp.getLength() < 8) {
                    throw new IOException("Truncated UDP response");
                }
                inner = Arrays.copyOf(dp.getData(), dp.getLength());
            }

            int command = readUInt16LE(inner, 0);
            int sess = readUInt16LE(inner, 4);
            int rep = readUInt16LE(inner, 6);
            byte[] payload = Arrays.copyOfRange(inner, 8, inner.length);
            return new ZkPacket(command, sess, rep, payload);
        }

        private static byte[] readFully(InputStream in, int length) throws IOException {
            byte[] buf = new byte[length];
            int offset = 0;
            while (offset < length) {
                int read = in.read(buf, offset, length - offset);
                if (read == -1) {
                    throw new IOException("Connection closed by ZKTeco device");
                }
                offset += read;
            }
            return buf;
        }
    }

    private static byte[] stripDatasetLengthPrefix(byte[] raw) {
        if (raw == null || raw.length < 4) return new byte[0];
        int declared = readUInt32LE(raw, 0);
        if (declared > 0 && declared <= raw.length - 4) {
            return Arrays.copyOfRange(raw, 4, 4 + declared);
        }
        return Arrays.copyOfRange(raw, 4, raw.length);
    }

    private static JSArray parseUsers(byte[] raw) {
        JSArray arr = new JSArray();
        if (raw == null || raw.length < 28) return arr;

        byte[] data = stripDatasetLengthPrefix(raw);
        if (data.length < 28) data = raw;
        int recordSize = (data.length % 72 == 0) ? 72 : (data.length % 28 == 0 ? 28 : 72);

        for (int off = 0; off + recordSize <= data.length; off += recordSize) {
            int uid = readUInt16LE(data, off);
            String name;
            String userIdStr;

            if (recordSize == 72) {
                name = readNullTerminatedString(data, off + 11, 24);
                userIdStr = readNullTerminatedString(data, off + 48, 9);
            } else {
                name = readNullTerminatedString(data, off + 8, 8);
                int numericId = readUInt32LE(data, off + 24);
                userIdStr = numericId > 0 ? String.valueOf(numericId) : String.valueOf(uid);
            }

            if (userIdStr.isEmpty()) {
                userIdStr = String.valueOf(uid);
            }

            int parsedUserId = parsePositiveInt(userIdStr, uid);
            if (parsedUserId <= 0) continue;

            JSObject user = new JSObject();
            user.put("userId", parsedUserId);
            user.put("name", name.isEmpty() ? ("Employee #" + parsedUserId) : name);
            arr.put(user);
        }
        return arr;
    }

    private static JSArray parseAttendance(byte[] raw) {
        JSArray arr = new JSArray();
        if (raw == null || raw.length < 8) return arr;

        byte[] data = stripDatasetLengthPrefix(raw);
        if (data.length < 8) data = raw;
        int recordSize;
        if (data.length % 40 == 0) {
            recordSize = 40;
        } else if (data.length % 16 == 0) {
            recordSize = 16;
        } else if (data.length % 8 == 0) {
            recordSize = 8;
        } else {
            recordSize = 40;
        }

        for (int off = 0; off + recordSize <= data.length; off += recordSize) {
            int parsedUserId;
            long encodedTime;

            if (recordSize == 40) {
                int uid = readUInt16LE(data, off);
                String userIdStr = readNullTerminatedString(data, off + 2, 24);
                parsedUserId = parsePositiveInt(userIdStr, uid);
                encodedTime = readUInt32LELong(data, off + 27);
            } else if (recordSize == 16) {
                parsedUserId = readUInt32LE(data, off);
                encodedTime = readUInt32LELong(data, off + 4);
            } else {
                parsedUserId = readUInt16LE(data, off);
                encodedTime = readUInt32LELong(data, off + 4);
            }

            if (parsedUserId <= 0 || encodedTime <= 0) continue;

            String timestamp = decodeZkTime(encodedTime);
            if (timestamp == null) continue;

            JSObject punch = new JSObject();
            punch.put("userId", parsedUserId);
            punch.put("timestamp", timestamp);
            arr.put(punch);
        }
        return arr;
    }

    private static String decodeZkTime(long t) {
        int second = (int) (t % 60);
        t /= 60;
        int minute = (int) (t % 60);
        t /= 60;
        int hour = (int) (t % 24);
        t /= 24;
        int day = (int) (t % 31) + 1;
        t /= 31;
        int month = (int) (t % 12) + 1;
        t /= 12;
        int year = (int) (t + 2000);

        if (year < 2000 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) {
            return null;
        }
        return String.format(
            Locale.US,
            "%04d-%02d-%02dT%02d:%02d:%02d",
            year, month, day, hour, minute, second
        );
    }

    private static byte[] createInnerPacket(int command, int sessionId, int replyId, byte[] payload) {
        byte[] packet = new byte[8 + payload.length];
        writeUInt16LE(packet, 0, command);
        writeUInt16LE(packet, 2, 0);
        writeUInt16LE(packet, 4, sessionId);
        writeUInt16LE(packet, 6, replyId);
        System.arraycopy(payload, 0, packet, 8, payload.length);

        int checksum = computeChecksum(packet);
        writeUInt16LE(packet, 2, checksum);
        return packet;
    }

    private static int computeChecksum(byte[] buf) {
        int sum = 0;
        for (int i = 0; i < buf.length; i += 2) {
            if (i + 1 < buf.length) {
                sum += readUInt16LE(buf, i);
            } else {
                sum += (buf[i] & 0xFF);
            }
            if (sum > 0xFFFF) {
                sum = (sum & 0xFFFF) + (sum >>> 16);
            }
        }
        while (sum > 0xFFFF) {
            sum = (sum & 0xFFFF) + (sum >>> 16);
        }
        return (~sum) & 0xFFFF;
    }

    private static byte[] makeCommKey(int key, int sessionId) {
        long k = 0;
        for (int i = 0; i < 32; i++) {
            if ((key & (1 << i)) != 0) {
                k = (k << 1) | 1L;
            } else {
                k = k << 1;
            }
        }
        k += (sessionId & 0xFFFFL);
        byte[] b = new byte[4];
        b[0] = (byte) ((k & 0xFF) ^ 'Z');
        b[1] = (byte) (((k >> 8) & 0xFF) ^ 'K');
        b[2] = (byte) (((k >> 16) & 0xFF) ^ 'S');
        b[3] = (byte) (((k >> 24) & 0xFF) ^ 'O');

        // Swap 16-bit halves & apply ticks=50 mask (exact pyzk make_commkey)
        int h0 = ((b[2] & 0xFF) | ((b[3] & 0xFF) << 8));
        int h1 = ((b[0] & 0xFF) | ((b[1] & 0xFF) << 8));
        int ticks = 50;
        byte[] out = new byte[4];
        out[0] = (byte) ((h0 & 0xFF) ^ ticks);
        out[1] = (byte) (((h0 >> 8) & 0xFF) ^ ticks);
        out[2] = (byte) ticks;
        out[3] = (byte) (((h1 >> 8) & 0xFF) ^ ticks);
        return out;
    }

    private static String readNullTerminatedString(byte[] data, int offset, int maxLen) {
        int end = offset;
        int limit = Math.min(data.length, offset + maxLen);
        while (end < limit && data[end] != 0) {
            end++;
        }
        return new String(data, offset, end - offset, StandardCharsets.UTF_8).trim();
    }

    private static int parsePositiveInt(String str, int fallback) {
        try {
            String digits = str.replaceAll("[^0-9]", "");
            if (!digits.isEmpty()) {
                int v = Integer.parseInt(digits);
                if (v > 0) return v;
            }
        } catch (Exception ignored) {
        }
        return fallback;
    }

    private static int readUInt16LE(byte[] b, int off) {
        return (b[off] & 0xFF) | ((b[off + 1] & 0xFF) << 8);
    }

    private static int readUInt32LE(byte[] b, int off) {
        return (b[off] & 0xFF)
            | ((b[off + 1] & 0xFF) << 8)
            | ((b[off + 2] & 0xFF) << 16)
            | ((b[off + 3] & 0xFF) << 24);
    }

    private static long readUInt32LELong(byte[] b, int off) {
        return readUInt32LE(b, off) & 0xFFFFFFFFL;
    }

    private static void writeUInt16LE(byte[] b, int off, int v) {
        b[off] = (byte) (v & 0xFF);
        b[off + 1] = (byte) ((v >>> 8) & 0xFF);
    }

    private static void writeUInt32LE(byte[] b, int off, int v) {
        b[off] = (byte) (v & 0xFF);
        b[off + 1] = (byte) ((v >>> 8) & 0xFF);
        b[off + 2] = (byte) ((v >>> 16) & 0xFF);
        b[off + 3] = (byte) ((v >>> 24) & 0xFF);
    }
}
