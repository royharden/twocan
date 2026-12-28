import test from 'node:test';
import assert from 'node:assert/strict';
import { ristretto255 } from '@noble/curves/ed25519.js';
import * as c from '../src/crypto.js';

const hex = (b) => Buffer.from(b).toString('hex');
const un = (h) => Uint8Array.from(Buffer.from(h, 'hex'));
const txt = (s) => new TextEncoder().encode(s);

// Vectors from draft-irtf-cfrg-cpace, "CPace using group ristretto255 and hash SHA-512".
test('CPace matches the published test vectors', () => {
  const sid = un('7e4b4791d6a8ef019b936c79fb7f2c57');
  const ci = un('6f630b425f726573706f6e6465720b415f696e69746961746f72');
  assert.equal(c.generatorString(txt('Password'), ci, sid).length, 172);
  const g = c.generator(txt('Password'), ci, sid);
  assert.equal(hex(g.toBytes()), 'a6fc82c3b8968fbb2e06fee81ca858586dea50d248f0c7ca6a18b0902a30b36b');
  const ya = c.scalarFromBytes(un('da3d23700a9e5699258aef94dc060dfda5ebb61f02a5ea77fad53f4ff0976d08'));
  const yb = c.scalarFromBytes(un('d2316b454718c35362d83d69df6320f38578ed5984651435e2949762d900b80d'));
  const Ya = g.multiply(ya).toBytes();
  const Yb = g.multiply(yb).toBytes();
  assert.equal(hex(Ya), 'd40fb265a7abeaee7939d91a585fe59f7053f982c296ec413c624c669308f87a');
  assert.equal(hex(Yb), '08bcf6e9777a9c313a3db6daa510f2d398403319c2341bd506a92e672eb7e307');
  const K = 'e22b1ef7788f661478f3cddd4c600774fc0f41e6b711569190ff88fa0e607e09';
  assert.equal(hex(c.scalarMultVfy(ya, Yb)), K);
  assert.equal(hex(c.scalarMultVfy(yb, Ya)), K);
  assert.equal(
    hex(c.isk(sid, un(K), Ya, txt('ADa'), Yb, txt('ADb'))),
    '4c5469a16b2364c4b944ebc1a79e51d1674ad47db26e8718154f59faebfaa52d8346f30aa58377117eb20d527f2cbc5c76381f7fd372e89df8239f87f2e02ed1',
  );
});

function run(hostSecret, joinSecret, { via = 'code', tamper = (m) => m } = {}) {
  const h = new c.Handshake(c.HOST, { room: 'room', via, secret: hostSecret });
  const j = new c.Handshake(c.JOIN, { room: 'room', via, secret: joinSecret });
  const share = j.onCommit(tamper(h.commit()));
  const open = h.onShare(tamper(share));
  h.onDone(tamper(j.onOpen(tamper(open))));
  return [h, j];
}

test('matching secrets give both sides the same keys', () => {
  const [h, j] = run('1234', '1234');
  assert.deepEqual(h.keys, j.keys);
  assert.deepEqual(c.checkPictures(h.keys.check), c.checkPictures(j.keys.check));
  assert.notDeepEqual(h.keys.relayHost, h.keys.relayJoin);
});

test('a wrong code is refused before any key is accepted', () => {
  assert.throws(() => run('1234', '1235'), c.WrongSecret);
});

test('a code cannot stand in for a link secret', () => {
  const h = new c.Handshake(c.HOST, { room: 'r', via: 'link', secret: '1234' });
  const j = new c.Handshake(c.JOIN, { room: 'r', via: 'code', secret: '1234' });
  assert.throws(() => j.onOpen(h.onShare(j.onCommit(h.commit()))), c.WrongSecret);
});

test('a middleman who does not know the code is refused by both sides', () => {
  const host = new c.Handshake(c.HOST, { room: 'r', via: 'code', secret: '4821' });
  const join = new c.Handshake(c.JOIN, { room: 'r', via: 'code', secret: '4821' });
  const toHost = new c.Handshake(c.JOIN, { room: 'r', via: 'code', secret: '0000' });
  const toJoin = new c.Handshake(c.HOST, { room: 'r', via: 'code', secret: '0000' });
  const open = host.onShare(toHost.onCommit(host.commit()));
  assert.throws(() => toHost.onOpen(open), c.WrongSecret);
  assert.throws(() => host.onDone({ t: c.b64(new Uint8Array(32)) }), c.WrongSecret);
  const fakeOpen = toJoin.onShare(join.onCommit(toJoin.commit()));
  assert.throws(() => join.onOpen(fakeOpen), c.WrongSecret);
});

test('swapping the opened key after the commitment is refused', () => {
  const h = new c.Handshake(c.HOST, { room: 'r', via: 'code', secret: '1' });
  const other = new c.Handshake(c.HOST, { room: 'r', via: 'code', secret: '1' });
  const j = new c.Handshake(c.JOIN, { room: 'r', via: 'code', secret: '1' });
  const share = j.onCommit(h.commit());
  assert.throws(() => j.onOpen(other.onShare(share)), /commitment/);
});

test('identity and malformed points are refused', () => {
  assert.throws(() => c.scalarMultVfy(5n, ristretto255.Point.ZERO.toBytes()));
  assert.throws(() => c.scalarMultVfy(5n, new Uint8Array(32).fill(255)));
});

test('sealed frames refuse tampering, replay and reordering', () => {
  const key = new Uint8Array(32).fill(7);
  const s = new c.Sealer(key);
  const o = new c.Opener(key);
  const one = s.seal(txt('one'));
  const two = s.seal(txt('two'));
  const bad = two.slice();
  bad[12] ^= 1;
  assert.equal(new TextDecoder().decode(o.open(one)), 'one');
  assert.throws(() => o.open(one), /replayed/);
  assert.throws(() => o.open(bad));
  assert.equal(new TextDecoder().decode(o.open(two)), 'two');
  assert.throws(() => o.open(one), /replayed/);
});

test('codes are digits and there are 64 distinct pictures', () => {
  for (let i = 0; i < 200; i++) assert.match(c.newDigits(4), /^\d{4}$/);
  assert.equal(new Set(c.PICTURES.map((p) => p[0])).size, 64);
});
