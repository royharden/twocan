import test from 'node:test';
import assert from 'node:assert/strict';
import { Handshake, HOST, JOIN } from '../src/crypto.js';
import { Link } from '../src/link.js';

// A server that doesn't play by the rules, with a real Link on the other end.
class FakeSocket {
  static last;
  readyState = 1;
  sent = [];
  constructor() {
    FakeSocket.last = this;
    queueMicrotask(() => this.onopen());
  }
  send(m) {
    this.sent.push(typeof m === 'string' ? JSON.parse(m) : JSON.parse(new TextDecoder().decode(m.subarray(1))));
  }
  close() {}
  say(m) {
    this.onmessage({ data: JSON.stringify(m) });
  }
  frame(m) {
    const body = new TextEncoder().encode(JSON.stringify(m));
    this.onmessage({ data: new Uint8Array([1, ...body]).buffer });
  }
}
globalThis.WebSocket = FakeSocket;
globalThis.location = { protocol: 'http:', host: 'test' };

async function offering(t) {
  const link = new Link();
  t.after(() => {
    link.destroy();
    clearInterval(link.beat);
    clearTimeout(link.beatWait);
  });
  let code;
  link.addEventListener('offer', (e) => (code = e.detail.code));
  link.offer();
  await new Promise((r) => setTimeout(r));
  const ws = FakeSocket.last;
  ws.say({ t: 'hosted', room: 'mine', plate: '42', ttl: 60000, token: 'x' });
  return { link, ws, code };
}

test('a server cannot use one code for a second guess', async (t) => {
  const { link, ws, code } = await offering(t);
  ws.say({ t: 'peer', via: 'code' });
  const wrong = code.slice(2) === '0000' ? '1111' : '0000';
  const guess = new Handshake(JOIN, { room: 'mine', via: 'code', secret: wrong });
  ws.frame(guess.onCommit(ws.sent.at(-1)));
  assert.equal(ws.sent.at(-1).h, 'open'); // this much tells the guesser whether it was right
  const before = ws.sent.length;
  ws.say({ t: 'peer', via: 'code' });
  assert.equal(ws.sent.length, before, 'a new handshake began on the same code');
  ws.frame({ h: 'wrong' });
  assert.equal(link.state, 'idle');
  assert.equal(link.digits, null);
});

test('a server cannot try a typed code twice either', async (t) => {
  const { link, ws } = await offering(t);
  link.join({ code: '170000' });
  assert.deepEqual(ws.sent.at(-1), { t: 'join', plate: '17' });
  ws.say({ t: 'joined', room: 'theirs', token: 'y' });
  const { hs } = link;
  ws.say({ t: 'joined', room: 'theirs', token: 'y' });
  ws.say({ t: 'peer', via: 'code' });
  assert.equal(link.hs, hs);
  assert.equal(link.role, JOIN);
});

test('being used wins over using, and a refusal keeps our code', async (t) => {
  const { link, ws } = await offering(t);
  const failed = [];
  link.addEventListener('failed', (e) => failed.push(e.detail));
  link.join({ code: '170000' });
  ws.say({ t: 'nope' });
  assert.deepEqual(failed, [{ why: 'nope', joining: true, standing: true }]);
  assert.equal(link.state, 'offering');
  assert.equal(ws.sent.some((m) => m.t === 'leave'), false);
  link.join({ code: '170000' });
  ws.say({ t: 'peer', via: 'code' });
  assert.equal(link.role, HOST);
  assert.equal(link.state, 'pairing');
});
