// Text and files, cut into chunks and sent one at a time over a Link.

const CHUNK = 60_000; // stays under the 64 KB that every browser accepts
const WINDOW = 64; // chunks in flight, about 4 MB
const ACK_EVERY = 8;
export const RELAY_LIMIT = 100 * 1024 * 1024;
export const LOCAL_LIMIT = 2 * 1024 * 1024 * 1024;

let nextId = 1;

export class Transfers extends EventTarget {
  constructor(link) {
    super();
    this.link = link;
    this.queue = [];
    this.sending = null;
    this.incoming = new Map();
    this.localOnly = false;
    this.theirLocalOnly = false;
    link.addEventListener('message', (e) => this.#onMessage(e.detail));
    link.addEventListener('chunk', (e) => this.#onChunk(e.detail));
    link.addEventListener('route', () => this.pump());
    link.addEventListener('local-lost', () => this.#drop('local'));
    link.addEventListener('server', (e) => (e.detail.up ? this.pump() : this.#drop('relay')));
    link.addEventListener('peer', (e) => (e.detail.here ? this.pump() : this.#drop('relay')));
    link.addEventListener('ended', () => {
      this.#drop('local');
      this.#drop('relay');
      for (const item of this.queue.splice(0)) this.#fail(item, 'The connection closed before this was sent.');
    });
  }

  emit(item) {
    this.dispatchEvent(new CustomEvent('item', { detail: item }));
  }

  get mustBeLocal() {
    return this.localOnly || this.theirLocalOnly;
  }

  setLocalOnly(on) {
    this.localOnly = on;
    this.link.send({ k: 'prefs', localOnly: on });
    if (on && this.sending?.via === 'relay') this.cancel(this.sending);
    this.pump();
  }

  /** Which way the next item would go, or null while it has to wait. */
  #way() {
    if (this.link.state !== 'paired') return null;
    if (this.link.localOpen) return 'local';
    if (this.link.route.path === 'checking' || this.mustBeLocal) return null;
    return this.link.canRelay ? 'relay' : null;
  }

  add({ type, blob, name = '', text = '' }) {
    const item = {
      id: nextId++, dir: 'out', type, blob, name, text,
      size: blob.size, mime: blob.type || '', moved: 0, state: 'waiting', via: null, at: Date.now(),
    };
    this.queue.push(item);
    this.emit(item);
    this.pump();
    return item;
  }

  retry(item) {
    if (item.dir !== 'out' || item.state !== 'failed') return;
    Object.assign(item, { id: nextId++, state: 'waiting', moved: 0, why: null, via: null });
    this.queue.push(item);
    this.emit(item);
    this.pump();
  }

  cancel(item) {
    if (item.state === 'done' || item.state === 'failed') return;
    this.queue = this.queue.filter((q) => q !== item);
    if (item.state === 'moving') this.link.send({ k: 'cancel', id: item.id, of: item.dir === 'out' ? 'sender' : 'receiver' });
    if (item.dir === 'in') this.incoming.delete(item.id);
    this.#fail(item, 'Cancelled.');
  }

  #fail(item, why) {
    if (item.state === 'done' || item.state === 'failed') return;
    item.state = 'failed';
    item.why = why;
    item.parts = null;
    item.wake?.();
    this.emit(item);
  }

  /** A path went away: whatever was using it can't finish. */
  #drop(via) {
    const why = 'The connection dropped partway.';
    if (this.sending?.via === via) this.#fail(this.sending, why);
    for (const item of this.incoming.values()) {
      if (item.via !== via) continue;
      this.incoming.delete(item.id);
      this.#fail(item, why);
    }
  }

  async pump() {
    if (this.sending || !this.queue.length) return;
    const via = this.#way();
    if (!via) return;
    const item = this.queue.shift();
    const limit = via === 'local' ? LOCAL_LIMIT : RELAY_LIMIT;
    if (item.size > limit) {
      this.#fail(item, via === 'local' ? 'Files can be up to 2 GB.' : 'Through the server, files can be up to 100 MB. On the same network the limit is 2 GB.');
      return this.pump();
    }
    this.sending = item;
    try {
      await this.#push(item, via);
    } catch {
      this.#fail(item, 'This file could not be read.');
    }
    this.sending = null;
    this.pump();
  }

  async #push(item, via) {
    Object.assign(item, { via, state: 'moving', acked: 0 });
    this.emit(item);
    const going = () => item.state === 'moving';
    if (!this.link.send({ k: 'item', id: item.id, type: item.type, name: item.name, mime: item.mime, size: item.size }, via)) {
      return this.#fail(item, 'The connection dropped partway.');
    }
    const total = Math.ceil(item.size / CHUNK);
    for (let i = 0; i < total && going(); i++) {
      while (going() && i - item.acked >= WINDOW) await new Promise((r) => (item.wake = r));
      if (!going()) return;
      const data = new Uint8Array(await item.blob.slice(i * CHUNK, (i + 1) * CHUNK).arrayBuffer());
      if (!going()) return;
      if (!this.link.sendChunk(item.id, i, data, via)) return this.#fail(item, 'The connection dropped partway.');
    }
    if (!going()) return;
    this.link.send({ k: 'end', id: item.id }, via);
    while (going()) await new Promise((r) => (item.wake = r));
  }

  #onMessage(m) {
    const out = this.sending?.id === m.id ? this.sending : null;
    switch (m.k) {
      case 'item': {
        if (this.localOnly && m.via !== 'local') {
          // It was already on its way when this device asked for local only.
          this.link.send({ k: 'cancel', id: m.id, of: 'receiver' });
          return;
        }
        const item = {
          id: m.id, dir: 'in', type: m.type === 'text' ? 'text' : 'file', name: String(m.name || ''), mime: String(m.mime || ''),
          size: Number(m.size) || 0, moved: 0, next: 0, parts: [], loose: 0, state: 'moving', via: m.via, at: Date.now(),
        };
        if (item.size > LOCAL_LIMIT) return;
        this.incoming.set(item.id, item);
        this.emit(item);
        break;
      }
      case 'end': {
        const item = this.incoming.get(m.id);
        if (!item) return;
        this.incoming.delete(item.id);
        if (item.moved !== item.size) {
          this.link.send({ k: 'cancel', id: item.id, of: 'receiver' });
          return this.#fail(item, 'Part of this went missing on the way.');
        }
        item.blob = new Blob(item.parts, { type: item.mime });
        item.parts = null;
        this.link.send({ k: 'done', id: item.id });
        this.#arrived(item);
        break;
      }
      case 'ack':
        if (!out) return;
        out.acked = m.n;
        out.moved = Math.min(out.size, m.n * CHUNK);
        out.wake?.();
        this.emit(out);
        break;
      case 'done':
        if (!out) return;
        out.moved = out.size;
        out.state = 'done';
        out.wake?.();
        this.emit(out);
        break;
      case 'cancel': {
        if (m.of === 'receiver') {
          if (out) this.#fail(out, 'The other device stopped this.');
          return;
        }
        const item = this.incoming.get(m.id);
        this.incoming.delete(m.id);
        if (item) this.#fail(item, 'The other device cancelled this.');
        break;
      }
      case 'prefs':
        this.theirLocalOnly = Boolean(m.localOnly);
        this.dispatchEvent(new CustomEvent('prefs'));
        this.pump();
        break;
    }
  }

  async #arrived(item) {
    if (item.type === 'text') item.text = await item.blob.text();
    item.state = 'done';
    this.emit(item);
  }

  #onChunk({ id, index, data, via }) {
    const item = this.incoming.get(id);
    if (!item || item.via !== via || index !== item.next) return;
    item.next += 1;
    item.moved += data.length;
    if (item.moved > item.size) {
      this.incoming.delete(id);
      return this.#fail(item, 'This was bigger than it claimed to be.');
    }
    item.parts.push(data);
    item.loose += data.length;
    if (item.loose > 8 * 1024 * 1024) {
      // Fold into a Blob so the browser can keep large files on disk.
      item.parts = [new Blob(item.parts)];
      item.loose = 0;
    }
    if (item.next % ACK_EVERY === 0) {
      this.link.send({ k: 'ack', id, n: item.next });
      this.emit(item);
    }
  }
}
