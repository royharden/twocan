// One pairing from start to finish: the socket to the server, the handshake, the
// attempt at a local connection, and the sealed channel that everything travels in.

import {
  HOST, JOIN, Handshake, Opener, Sealer, WrongSecret, checkPictures, newDigits, newLinkSecret,
} from './crypto.js';
import { describeRoute, isLocalCandidate, stripCandidates } from './local.js';

const HANDSHAKE = 1; // first byte of a frame sent through the server
const SEALED = 2;
const LOCAL_WAIT_MS = 8_000;
const HANDSHAKE_WAIT_MS = 15_000;
const enc = new TextEncoder();
const dec = new TextDecoder();

const KIND_JSON = 0;
const KIND_CHUNK = 1;

export class Link extends EventTarget {
  constructor() {
    super();
    this.role = null; // HOST when the other device used our code, JOIN when we used theirs
    this.standing = false; // true while our own code can still be used
    this.state = 'idle'; // idle, offering, pairing, paired, ended
    this.route = { path: 'checking', info: null };
    this.closed = false;
  }

  emit(type, detail) {
    this.dispatchEvent(new CustomEvent(type, { detail }));
  }

  // ------------------------------------------------------------ the socket

  #connect() {
    clearTimeout(this.retry);
    const ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`);
    ws.binaryType = 'arraybuffer';
    this.ws = ws;
    ws.onopen = () => {
      this.tries = 0;
      if (this.state === 'paired') this.#tell({ t: 'resume', room: this.room, seat: this.role, token: this.token });
      else this.onReady?.();
      clearInterval(this.beat);
      this.beat = setInterval(() => {
        this.#tell({ t: 'hb' });
        clearTimeout(this.beatWait);
        this.beatWait = setTimeout(() => ws.close(), 10_000);
      }, 20_000);
    };
    ws.onmessage = (e) => {
      if (this.ws !== ws) return;
      if (typeof e.data === 'string') this.#onServer(JSON.parse(e.data));
      else this.#onFrame(new Uint8Array(e.data));
    };
    ws.onclose = () => {
      if (this.ws !== ws) return;
      this.ws = null;
      this.standing = false; // the server drops an unused code with its socket
      clearInterval(this.beat);
      clearTimeout(this.beatWait);
      if (this.closed || this.state === 'ended') return;
      if (this.state === 'pairing') return this.#fail('lost');
      this.emit('server', { up: false });
      this.tries = (this.tries || 0) + 1;
      this.retry = setTimeout(() => this.#connect(), Math.min(1000 * 2 ** (this.tries - 1), 15_000));
    };
  }

  #tell(msg) {
    if (this.ws?.readyState !== 1) return false;
    this.ws.send(JSON.stringify(msg));
    return true;
  }

  /** Called when a phone wakes up or the network comes back. */
  nudge() {
    if (this.closed || this.state === 'ended' || this.ws) return;
    this.tries = 0;
    this.#connect();
  }

  // --------------------------------------------------------------- pairing

  /** Ask for a fresh code and QR to show on this device. */
  offer() {
    this.state = 'offering';
    this.joining = false;
    this.onReady = () => this.#tell({ t: 'host' });
    if (this.ws?.readyState === 1) this.onReady();
    else if (!this.ws) this.#connect();
  }

  /**
   * Use the other device's six-digit code, or the room and key from a QR link.
   * Our own code stays good until the server accepts theirs.
   */
  join({ code, room, key }) {
    this.state = 'pairing';
    this.joining = true;
    if (code) {
      // Only the first two digits go to the server. The last four stay here.
      this.via = 'code';
      this.secret = code.slice(2);
      this.onReady = () => this.#tell({ t: 'join', plate: code.slice(0, 2) });
    } else {
      this.via = 'link';
      this.secret = key;
      this.onReady = () => this.#tell({ t: 'join', room });
    }
    this.#armHandshakeTimer();
    if (this.ws?.readyState === 1) this.onReady();
    else if (!this.ws) this.#connect();
  }

  #armHandshakeTimer() {
    clearTimeout(this.pairTimer);
    this.pairTimer = setTimeout(() => this.#fail('timeout'), HANDSHAKE_WAIT_MS);
  }

  #onServer(m) {
    switch (m.t) {
      case 'hosted': {
        this.emit('server', { up: true });
        this.room = m.room;
        this.token = m.token;
        this.digits = newDigits(4);
        this.linkKey = newLinkSecret();
        this.standing = true;
        this.emit('offer', {
          code: m.plate ? m.plate + this.digits : null,
          hash: `#${m.room}.${this.linkKey}`,
          ttl: m.ttl,
          lan: m.lan,
        });
        break;
      }
      case 'expired':
        this.standing = false;
        if (this.state === 'offering') this.emit('expired');
        break;
      case 'peer': {
        // Someone used our code. It wins even if we were sending off theirs.
        if (!this.standing) break;
        const secret = m.via === 'code' ? this.digits : this.linkKey;
        this.joining = false;
        this.#spendSecrets();
        this.#shake(HOST, m.via, secret);
        this.#sayHandshake(this.hs.commit());
        break;
      }
      case 'joined': {
        if (!this.joining || !this.secret) {
          // Too late: we had given up waiting. Our own code went when this was accepted.
          if (this.state === 'offering') {
            this.standing = false;
            this.#tell({ t: 'leave' });
            this.emit('expired');
          }
          break;
        }
        const { via, secret } = this;
        this.room = m.room;
        this.token = m.token;
        this.#spendSecrets();
        this.#shake(JOIN, via, secret);
        break;
      }
      case 'nope':
        this.#fail('nope');
        break;
      case 'slow':
        this.#fail('slow');
        break;
      case 'full':
        this.#end('full');
        break;
      case 'left':
        if (this.state === 'paired') this.#end('left');
        else if (this.state === 'pairing') this.#fail('lost');
        break;
      case 'gone':
        // The server forgot us (it restarted, or we were away too long). A live
        // local connection doesn't need it.
        if (this.dc?.readyState === 'open') this.emit('server', { up: false });
        else this.#end('left');
        break;
      case 'away':
        if (this.state === 'pairing') this.#fail('lost');
        else {
          this.peerHere = false;
          this.emit('peer', { here: false });
        }
        break;
      case 'back':
      case 'resumed':
        this.emit('server', { up: true });
        this.peerHere = m.t === 'back' || m.peer;
        this.emit('peer', { here: this.peerHere });
        if (this.peerHere && this.route.path !== 'local') this.tryLocal();
        break;
      case 'hb':
        clearTimeout(this.beatWait);
        break;
    }
  }

  /**
   * A code or key goes into one handshake and is then forgotten, so a dishonest
   * server can't replay a message to get a second guess at it.
   */
  #spendSecrets() {
    this.standing = false;
    this.secret = this.digits = this.linkKey = null;
  }

  #shake(role, via, secret) {
    this.role = role;
    this.state = 'pairing';
    this.hs = new Handshake(role, { room: this.room, via, secret });
    this.#armHandshakeTimer();
    this.emit('pairing');
  }

  #sayHandshake(msg) {
    const body = enc.encode(JSON.stringify(msg));
    const frame = new Uint8Array(body.length + 1);
    frame[0] = HANDSHAKE;
    frame.set(body, 1);
    this.ws?.send(frame);
  }

  #onHandshake(bytes) {
    if (this.state !== 'pairing' || !this.hs) return;
    try {
      const m = JSON.parse(dec.decode(bytes));
      const want = { commit: JOIN, open: JOIN, share: HOST, done: HOST }[m.h];
      if (m.h === 'wrong') return this.#fail('wrong');
      if (want !== this.role) throw new WrongSecret('unexpected step');
      if (m.h === 'commit') this.#sayHandshake(this.hs.onCommit(m));
      if (m.h === 'share') this.#sayHandshake(this.hs.onShare(m));
      if (m.h === 'open') {
        this.#sayHandshake(this.hs.onOpen(m));
        this.#paired();
      }
      if (m.h === 'done') {
        this.hs.onDone(m);
        this.#paired();
      }
    } catch {
      this.#sayHandshake({ h: 'wrong' });
      this.#fail('wrong');
    }
  }

  #paired() {
    clearTimeout(this.pairTimer);
    const k = this.hs.keys;
    const [mine, theirs] = this.role === HOST ? ['Host', 'Join'] : ['Join', 'Host'];
    this.out = { relay: new Sealer(k['relay' + mine]), local: new Sealer(k['direct' + mine]) };
    this.in = { relay: new Opener(k['relay' + theirs]), local: new Opener(k['direct' + theirs]) };
    this.pictures = checkPictures(k.check);
    this.hs = null;
    this.state = 'paired';
    this.peerHere = true;
    this.emit('paired', { pictures: this.pictures });
    this.tryLocal();
  }

  #fail(why) {
    if (this.state !== 'pairing' && this.state !== 'offering') return;
    clearTimeout(this.pairTimer);
    this.hs = null;
    this.onReady = null; // a reconnect must not try the same code again
    this.secret = null;
    // When their code is refused, ours is still on screen and still good.
    this.state = this.standing ? 'offering' : 'idle';
    if (!this.standing) this.#tell({ t: 'leave' });
    this.emit('failed', { why, joining: this.joining, standing: this.standing });
    this.joining = false;
  }

  #end(why) {
    if (this.state === 'ended') return;
    this.state = 'ended';
    this.#dropLocal();
    clearTimeout(this.pairTimer);
    clearTimeout(this.localTimer);
    clearTimeout(this.retry);
    this.out = this.in = null;
    this.emit('ended', { why });
    this.closed = true;
    this.ws?.close();
  }

  leave() {
    if (this.state === 'paired') this.send({ k: 'bye' });
    this.#tell({ t: 'leave' });
    this.#end('me');
  }

  /** Close without telling anyone, for a page that is being replaced. */
  destroy() {
    this.closed = true;
    clearTimeout(this.retry);
    clearTimeout(this.pairTimer);
    this.ws?.close();
  }

  // -------------------------------------------------------- sealed messages

  get canRelay() {
    return this.ws?.readyState === 1 && Boolean(this.peerHere);
  }

  get localOpen() {
    return this.dc?.readyState === 'open' && this.route.path === 'local';
  }

  #sendPlain(plain, via) {
    if (!this.out) return false;
    if (via === 'local') {
      if (this.dc?.readyState !== 'open') return false;
      this.dc.send(this.out.local.seal(plain));
      return true;
    }
    if (!this.canRelay) return false;
    const sealed = this.out.relay.seal(plain);
    const frame = new Uint8Array(sealed.length + 1);
    frame[0] = SEALED;
    frame.set(sealed, 1);
    this.ws.send(frame);
    return true;
  }

  /** Small control messages use whichever way is open unless told otherwise. */
  send(msg, via = this.localOpen ? 'local' : 'relay') {
    const body = enc.encode(JSON.stringify(msg));
    const plain = new Uint8Array(body.length + 1);
    plain[0] = KIND_JSON;
    plain.set(body, 1);
    return this.#sendPlain(plain, via);
  }

  sendChunk(id, index, data, via) {
    const plain = new Uint8Array(9 + data.length);
    const v = new DataView(plain.buffer);
    plain[0] = KIND_CHUNK;
    v.setUint32(1, id);
    v.setUint32(5, index);
    plain.set(data, 9);
    return this.#sendPlain(plain, via);
  }

  #onFrame(bytes) {
    if (bytes[0] === HANDSHAKE) this.#onHandshake(bytes.subarray(1));
    else if (bytes[0] === SEALED) this.#onSealed(bytes.subarray(1), 'relay');
  }

  #onSealed(bytes, via) {
    if (this.state !== 'paired') return;
    let plain;
    try {
      plain = this.in[via].open(bytes);
    } catch {
      // Altered or replayed on the way. Drop it: the transfer it belonged to will
      // come up short and be reported as failed.
      return;
    }
    if (plain[0] === KIND_CHUNK) {
      const v = new DataView(plain.buffer, plain.byteOffset);
      return this.emit('chunk', { id: v.getUint32(1), index: v.getUint32(5), data: plain.slice(9), via });
    }
    const m = JSON.parse(dec.decode(plain.subarray(1)));
    if (m.k === 'rtc') this.#onSignal(m).catch(() => {});
    else if (m.k === 'bye') this.#end('left');
    else this.emit('message', { ...m, via });
  }

  // --------------------------------------------------- the local connection

  #setRoute(path, info = null) {
    this.route = { path, info };
    this.emit('route', this.route);
  }

  /** Starts (or restarts) the search for a direct path on this network. */
  tryLocal() {
    if (this.state !== 'paired') return;
    if (this.role === HOST) this.#startLocal((this.attempt || 0) + 1);
    else {
      this.#setRoute('checking');
      this.#armLocalTimer();
      this.send({ k: 'rtc', ask: true }, 'relay');
    }
  }

  #armLocalTimer() {
    clearTimeout(this.localTimer);
    this.localTimer = setTimeout(() => {
      if (this.route.path === 'checking') this.#setRoute('relay');
    }, LOCAL_WAIT_MS);
  }

  #dropLocal() {
    const { pc, dc } = this;
    this.pc = this.dc = null;
    clearTimeout(this.wobble);
    if (dc) dc.onclose = dc.onopen = dc.onmessage = null;
    if (pc) pc.onconnectionstatechange = pc.onicecandidate = pc.ondatachannel = null;
    pc?.close();
  }

  #newPeer(attempt) {
    this.#dropLocal();
    this.attempt = attempt;
    this.waiting = [];
    this.#setRoute('checking');
    this.#armLocalTimer();
    if (typeof RTCPeerConnection === 'undefined') return null;
    // No STUN or TURN server: nothing outside this network is asked for help.
    const pc = new RTCPeerConnection({ iceServers: [] });
    this.pc = pc;
    pc.onicecandidate = ({ candidate }) => {
      if (candidate && isLocalCandidate(candidate.candidate)) {
        this.send({ k: 'rtc', n: attempt, cand: candidate.toJSON() }, 'relay');
      }
    };
    pc.onconnectionstatechange = () => {
      clearTimeout(this.wobble);
      if (pc.connectionState === 'failed') this.#localLost();
      if (pc.connectionState === 'disconnected') this.wobble = setTimeout(() => this.#localLost(), 5_000);
    };
    return pc;
  }

  #localLost() {
    const was = this.route.path === 'local';
    this.#dropLocal();
    if (!was) return this.#setRoute('relay');
    this.emit('local-lost');
    if (this.canRelay) this.tryLocal();
    else this.#setRoute('relay');
  }

  #useChannel(dc) {
    this.dc = dc;
    dc.binaryType = 'arraybuffer';
    dc.onmessage = (e) => this.#onSealed(new Uint8Array(e.data), 'local');
    dc.onclose = () => this.#localLost();
    dc.onopen = async () => {
      const pc = this.pc;
      let info = null;
      // The chosen pair can take a moment to appear in the statistics.
      for (let i = 0; i < 10 && !info; i++) {
        info = await describeRoute(pc).catch(() => null);
        if (!info) await new Promise((r) => setTimeout(r, 100));
      }
      if (this.pc !== pc || this.dc !== dc || dc.readyState !== 'open') return;
      if (!info?.local) {
        this.#dropLocal();
        return this.#setRoute('relay');
      }
      clearTimeout(this.localTimer);
      this.#setRoute('local', info);
    };
  }

  async #startLocal(attempt) {
    const pc = this.#newPeer(attempt);
    if (!pc) return;
    this.#useChannel(pc.createDataChannel('twocan', { ordered: true }));
    await pc.setLocalDescription();
    this.send({ k: 'rtc', n: attempt, type: 'offer', sdp: stripCandidates(pc.localDescription.sdp) }, 'relay');
  }

  async #onSignal(m) {
    if (m.ask) {
      if (this.role === HOST && this.route.path !== 'local') this.tryLocal();
      return;
    }
    if (m.type === 'offer' && this.role === JOIN) {
      const pc = this.#newPeer(m.n);
      if (!pc) return;
      pc.ondatachannel = (e) => this.#useChannel(e.channel);
      await pc.setRemoteDescription({ type: 'offer', sdp: stripCandidates(m.sdp) });
      await pc.setLocalDescription();
      this.send({ k: 'rtc', n: m.n, type: 'answer', sdp: stripCandidates(pc.localDescription.sdp) }, 'relay');
      return this.#flushCandidates();
    }
    if (m.n !== this.attempt || !this.pc) return;
    if (m.type === 'answer' && this.role === HOST) {
      await this.pc.setRemoteDescription({ type: 'answer', sdp: stripCandidates(m.sdp) });
      return this.#flushCandidates();
    }
    // Check what the other device sends too, not only what this one gives out.
    if (m.cand && isLocalCandidate(m.cand.candidate)) {
      this.waiting.push(m.cand);
      if (this.pc.remoteDescription) await this.#flushCandidates();
    }
  }

  async #flushCandidates() {
    const list = this.waiting;
    this.waiting = [];
    for (const c of list) await this.pc?.addIceCandidate(c).catch(() => {});
  }
}
