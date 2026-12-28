// The pairing server. It introduces two browsers and, when they can't reach each
// other directly, passes sealed frames between them. It never receives the last
// four digits of a code or a QR key, never opens a frame, and never logs one.

import { randomBytes } from 'node:crypto';
import { WebSocketServer } from 'ws';

const id = () => randomBytes(16).toString('base64url');

export const DEFAULTS = {
  codeTtlMs: 120_000, // a code or QR is good for two minutes, once
  resumeMs: 5 * 60_000, // a paired device that drops can come back for this long
  roomMaxMs: 12 * 60 * 60_000,
  maxFrame: 70_000,
  relayBytesPerRoom: 500 * 1024 * 1024,
  maxBuffered: 16 * 1024 * 1024,
  offersPerMinute: 30, // per address
  joinsPerMinute: 10, // per address
  codeJoinsPerMinute: 300, // everyone together, typed codes only
  socketsPerAddress: 40,
  pingMs: 25_000,
};

/** Counts events per key in one-minute windows. */
class Limiter {
  #hits = new Map();
  allow(key, max) {
    const now = Date.now();
    const h = this.#hits.get(key);
    if (!h || now - h.start > 60_000) {
      this.#hits.set(key, { start: now, n: 1 });
      return true;
    }
    h.n += 1;
    return h.n <= max;
  }
  sweep() {
    const now = Date.now();
    for (const [k, h] of this.#hits) if (now - h.start > 60_000) this.#hits.delete(k);
  }
}

/** IPv6 users hold a whole /64, so count those as one address. */
export function addressKey(ip = '') {
  if (ip.startsWith('::ffff:')) return ip.slice(7);
  if (!ip.includes(':')) return ip;
  const [head, tail] = ip.split('::');
  const h = head ? head.split(':') : [];
  const t = tail ? tail.split(':') : [];
  const full = tail === undefined ? h : [...h, ...Array(Math.max(0, 8 - h.length - t.length)).fill('0'), ...t];
  return full.slice(0, 4).join(':') + '::/64';
}

export function attachRooms(server, options = {}) {
  const cfg = { ...DEFAULTS, ...options };
  const rooms = new Map(); // room id -> room
  const plates = new Map(); // first two digits -> room, while its code is live
  const limiter = new Limiter();
  const sockets = new Map(); // address -> open sockets
  const wss = new WebSocketServer({ noServer: true, maxPayload: cfg.maxFrame, perMessageDeflate: false });

  const send = (ws, msg) => ws?.readyState === 1 && ws.send(JSON.stringify(msg));

  function freePlate(room) {
    if (room.plate && plates.get(room.plate) === room) plates.delete(room.plate);
    room.plate = null;
  }

  function closeRoom(room, note) {
    if (!rooms.delete(room.id)) return;
    freePlate(room);
    clearTimeout(room.expiry);
    clearTimeout(room.dropTimer);
    for (const seat of Object.values(room.seats)) {
      if (!seat.ws) continue;
      if (seat.ws.room === room) seat.ws.room = null;
      if (note) send(seat.ws, note);
    }
  }

  function newPlate() {
    const free = [];
    for (let i = 0; i < 100; i++) {
      const p = String(i).padStart(2, '0');
      if (!plates.has(p)) free.push(p);
    }
    return free.length ? free[randomBytes(1)[0] % free.length] : null;
  }

  const other = (ws) => (ws.room ? ws.room.seats[ws.seat === 'host' ? 'join' : 'host'] : null);

  const handlers = {
    host(ws) {
      if (ws.room) closeRoom(ws.room, ws.room.paired ? { t: 'left' } : null);
      if (!limiter.allow('offer ' + ws.addr, cfg.offersPerMinute)) return send(ws, { t: 'slow' });
      const room = {
        id: id(),
        plate: newPlate(), // null when all 100 are in use: the QR still works
        paired: false,
        relayed: 0,
        born: Date.now(),
        seats: { host: { ws, token: id() }, join: { ws: null, token: id() } },
      };
      rooms.set(room.id, room);
      if (room.plate) plates.set(room.plate, room);
      room.expiry = setTimeout(() => closeRoom(room, { t: 'expired' }), cfg.codeTtlMs);
      ws.room = room;
      ws.seat = 'host';
      send(ws, { t: 'hosted', room: room.id, plate: room.plate, ttl: cfg.codeTtlMs, token: room.seats.host.token, lan: cfg.lanOrigin });
    },

    join(ws, m) {
      // Already taken: the other person typed this device's code a moment sooner.
      if (ws.room?.paired) return;
      const byCode = typeof m.plate === 'string';
      if (!limiter.allow('join ' + ws.addr, cfg.joinsPerMinute)) return send(ws, { t: 'slow' });
      if (byCode && !limiter.allow('codes', cfg.codeJoinsPerMinute)) return send(ws, { t: 'slow' });
      const room = byCode ? plates.get(m.plate) : rooms.get(m.room);
      // A refusal leaves this device's own code standing.
      if (!room || room.paired || room === ws.room) return send(ws, { t: 'nope' });
      if (ws.room) closeRoom(ws.room);
      // One try per code: from here on nobody else can use it, right or wrong.
      room.paired = true;
      freePlate(room);
      clearTimeout(room.expiry);
      room.seats.join.ws = ws;
      ws.room = room;
      ws.seat = 'join';
      const via = byCode ? 'code' : 'link';
      send(ws, { t: 'joined', room: room.id, token: room.seats.join.token });
      send(room.seats.host.ws, { t: 'peer', via });
    },

    resume(ws, m) {
      const room = rooms.get(m.room);
      const seat = room?.paired && (m.seat === 'host' || m.seat === 'join') ? room.seats[m.seat] : null;
      if (ws.room || !seat || seat.token !== m.token) return send(ws, { t: 'gone' });
      if (seat.ws && seat.ws !== ws) {
        seat.ws.room = null;
        seat.ws.close();
      }
      seat.ws = ws;
      ws.room = room;
      ws.seat = m.seat;
      const peer = other(ws);
      if (peer.ws) clearTimeout(room.dropTimer);
      send(ws, { t: 'resumed', peer: Boolean(peer.ws) });
      send(peer.ws, { t: 'back' });
    },

    leave(ws) {
      if (ws.room) closeRoom(ws.room, { t: 'left' });
    },

    hb: (ws) => send(ws, { t: 'hb' }),
  };

  function relay(ws, data) {
    const peer = other(ws)?.ws;
    if (!ws.room?.paired || peer?.readyState !== 1) return;
    ws.room.relayed += data.length;
    if (ws.room.relayed > cfg.relayBytesPerRoom || peer.bufferedAmount > cfg.maxBuffered) {
      return closeRoom(ws.room, { t: 'full' });
    }
    peer.send(data, { binary: true });
  }

  wss.on('connection', (ws) => {
    ws.alive = true;
    ws.on('pong', () => (ws.alive = true));
    ws.on('error', () => {});
    ws.on('message', (data, binary) => {
      ws.alive = true;
      if (binary) return relay(ws, data);
      let m;
      try {
        m = JSON.parse(data);
      } catch {
        return ws.close(1003);
      }
      if (m && Object.hasOwn(handlers, m.t)) handlers[m.t](ws, m);
    });
    ws.on('close', () => {
      const left = (sockets.get(ws.addr) || 1) - 1;
      if (left > 0) sockets.set(ws.addr, left);
      else sockets.delete(ws.addr);
      const room = ws.room;
      if (!room) return;
      if (!room.paired) return closeRoom(room);
      room.seats[ws.seat].ws = null;
      send(other(ws).ws, { t: 'away' });
      clearTimeout(room.dropTimer);
      room.dropTimer = setTimeout(() => closeRoom(room, { t: 'left' }), cfg.resumeMs);
    });
  });

  server.on('upgrade', (req, socket, head) => {
    const refuse = (line) => socket.end(`HTTP/1.1 ${line}\r\nConnection: close\r\n\r\n`);
    let originHost = null;
    try {
      originHost = new URL(req.headers.origin).host;
    } catch {}
    if (req.url !== '/ws') return refuse('404 Not Found');
    // Only pages served by this server may use it.
    if (originHost !== req.headers.host) return refuse('403 Forbidden');
    const ip = (cfg.trustProxy && req.headers['x-real-ip']) || req.socket.remoteAddress;
    const addr = addressKey(String(ip));
    if ((sockets.get(addr) || 0) >= cfg.socketsPerAddress) return refuse('429 Too Many Requests');
    wss.handleUpgrade(req, socket, head, (ws) => {
      sockets.set(addr, (sockets.get(addr) || 0) + 1);
      ws.addr = addr;
      wss.emit('connection', ws);
    });
  });

  const tick = setInterval(() => {
    limiter.sweep();
    for (const ws of wss.clients) {
      if (!ws.alive) {
        ws.terminate();
        continue;
      }
      ws.alive = false;
      ws.ping();
    }
    for (const room of rooms.values()) {
      if (Date.now() - room.born > cfg.roomMaxMs) closeRoom(room, { t: 'left' });
    }
  }, cfg.pingMs);
  tick.unref();

  return {
    rooms,
    plates,
    close() {
      clearInterval(tick);
      for (const room of [...rooms.values()]) closeRoom(room);
      for (const ws of wss.clients) ws.terminate();
    },
  };
}
