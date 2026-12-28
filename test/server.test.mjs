import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import WebSocket from 'ws';
import { addressKey, attachRooms } from '../server/rooms.mjs';

async function boot(t, options) {
  const server = createServer();
  await new Promise((r) => server.listen(0, r));
  const rooms = attachRooms(server, options);
  t.after(() => {
    rooms.close();
    server.close();
  });
  const { port } = server.address();
  const open = async (headers = {}) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, { origin: `http://127.0.0.1:${port}`, headers });
    const inbox = [];
    let wake;
    ws.on('message', (d, bin) => {
      inbox.push(bin ? d : JSON.parse(d));
      wake?.();
    });
    await new Promise((res, rej) => {
      ws.on('open', res);
      ws.on('error', rej);
    });
    return {
      ws,
      inbox,
      tell: (m) => ws.send(JSON.stringify(m)),
      async next() {
        const until = Date.now() + 2000;
        while (!inbox.length) {
          if (Date.now() > until) throw new Error('nothing arrived');
          await new Promise((r) => {
            wake = r;
            setTimeout(r, 100);
          });
        }
        return inbox.shift();
      },
    };
  };
  return { open, port, rooms };
}

async function pair(open) {
  const a = await open();
  a.tell({ t: 'host' });
  const offer = await a.next();
  const b = await open();
  b.tell({ t: 'join', plate: offer.plate });
  const joined = await b.next();
  assert.deepEqual(await a.next(), { t: 'peer', via: 'code' });
  return { a, b, offer, joined };
}

test('pairs by code and passes frames through untouched, both ways', async (t) => {
  const { open } = await boot(t);
  const { a, b } = await pair(open);
  a.ws.send(Buffer.from([2, 9, 9]));
  assert.deepEqual([...(await b.next())], [2, 9, 9]);
  b.ws.send(Buffer.from([2, 7]));
  assert.deepEqual([...(await a.next())], [2, 7]);
});

test('the server only ever hears the first two digits', async (t) => {
  const { open } = await boot(t);
  const a = await open();
  a.tell({ t: 'host' });
  assert.match((await a.next()).plate, /^\d\d$/);
});

test('a device showing its own code can use the other one', async (t) => {
  const { open, rooms } = await boot(t);
  const [a, b] = [await open(), await open()];
  a.tell({ t: 'host' });
  b.tell({ t: 'host' });
  const [mine, theirs] = [await a.next(), await b.next()];
  // Its own code and a dead one are refused, and cost it nothing.
  a.tell({ t: 'join', plate: mine.plate });
  assert.deepEqual(await a.next(), { t: 'nope' });
  a.tell({ t: 'join', room: 'nowhere' });
  assert.deepEqual(await a.next(), { t: 'nope' });
  assert.equal(rooms.plates.has(mine.plate), true);
  a.tell({ t: 'join', plate: theirs.plate });
  assert.equal((await a.next()).room, theirs.room);
  assert.deepEqual(await b.next(), { t: 'peer', via: 'code' });
  assert.deepEqual([...rooms.rooms.keys()], [theirs.room]);
  assert.equal(rooms.plates.size, 0);
});

test('two devices using each other\'s codes at once end up in one room', async (t) => {
  const { open, rooms } = await boot(t);
  const [a, b] = [await open(), await open()];
  a.tell({ t: 'host' });
  b.tell({ t: 'host' });
  const [ca, cb] = [await a.next(), await b.next()];
  a.tell({ t: 'join', plate: cb.plate });
  assert.equal((await a.next()).t, 'joined');
  b.tell({ t: 'join', plate: ca.plate }); // sent before it heard that its own was used
  assert.deepEqual(await b.next(), { t: 'peer', via: 'code' });
  b.tell({ t: 'hb' });
  assert.deepEqual(await b.next(), { t: 'hb' });
  assert.equal(rooms.rooms.size, 1);
  b.ws.send(Buffer.from([2, 5]));
  assert.deepEqual([...(await a.next())], [2, 5]);
});

test('a code works once', async (t) => {
  const { open } = await boot(t);
  const { offer } = await pair(open);
  const c = await open();
  c.tell({ t: 'join', plate: offer.plate });
  assert.deepEqual(await c.next(), { t: 'nope' });
  c.tell({ t: 'join', room: offer.room });
  assert.deepEqual(await c.next(), { t: 'nope' });
});

test('a code and its QR both expire', async (t) => {
  const { open, rooms } = await boot(t, { codeTtlMs: 80 });
  const a = await open();
  a.tell({ t: 'host' });
  const offer = await a.next();
  assert.deepEqual(await a.next(), { t: 'expired' });
  const b = await open();
  b.tell({ t: 'join', plate: offer.plate });
  assert.deepEqual(await b.next(), { t: 'nope' });
  b.tell({ t: 'join', room: offer.room });
  assert.deepEqual(await b.next(), { t: 'nope' });
  assert.equal(rooms.rooms.size, 0);
  assert.equal(rooms.plates.size, 0);
});

test('guessing is cut off per address', async (t) => {
  const { open } = await boot(t, { joinsPerMinute: 3 });
  const b = await open();
  for (let i = 0; i < 3; i++) {
    b.tell({ t: 'join', plate: '00' });
    assert.equal((await b.next()).t, 'nope');
  }
  b.tell({ t: 'join', plate: '00' });
  assert.equal((await b.next()).t, 'slow');
  // A new socket from the same address doesn't reset the count.
  const c = await open();
  c.tell({ t: 'join', plate: '00' });
  assert.equal((await c.next()).t, 'slow');
});

test('a made-up X-Real-IP is ignored unless a proxy is trusted', async (t) => {
  const { open } = await boot(t, { joinsPerMinute: 1 });
  const b = await open({ 'x-real-ip': '1.1.1.1' });
  b.tell({ t: 'join', plate: '00' });
  await b.next();
  const c = await open({ 'x-real-ip': '2.2.2.2' });
  c.tell({ t: 'join', plate: '00' });
  assert.equal((await c.next()).t, 'slow');
});

test('a dropped device can come back with its token, and nobody else can', async (t) => {
  const { open } = await boot(t);
  const { a, b, joined } = await pair(open);
  b.ws.close();
  assert.deepEqual(await a.next(), { t: 'away' });
  const thief = await open();
  thief.tell({ t: 'resume', room: joined.room, seat: 'join', token: 'wrong' });
  assert.deepEqual(await thief.next(), { t: 'gone' });
  const again = await open();
  again.tell({ t: 'resume', room: joined.room, seat: 'join', token: joined.token });
  assert.deepEqual(await again.next(), { t: 'resumed', peer: true });
  assert.deepEqual(await a.next(), { t: 'back' });
  a.ws.send(Buffer.from([2, 1]));
  assert.deepEqual([...(await again.next())], [2, 1]);
});

test('leaving ends it for both', async (t) => {
  const { open, rooms } = await boot(t);
  const { a, b } = await pair(open);
  b.tell({ t: 'leave' });
  assert.deepEqual(await a.next(), { t: 'left' });
  assert.equal(rooms.rooms.size, 0);
});

test('the amount relayed per pairing is capped', async (t) => {
  const { open } = await boot(t, { relayBytesPerRoom: 100 });
  const { a, b } = await pair(open);
  a.ws.send(Buffer.alloc(101, 2));
  assert.deepEqual(await b.next(), { t: 'full' });
});

test('other sites cannot use the server', async (t) => {
  const { port } = await boot(t);
  const status = await new Promise((resolve) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, { origin: 'https://evil.example' });
    ws.on('unexpected-response', (_, res) => resolve(res.statusCode));
    ws.on('error', () => {});
  });
  assert.equal(status, 403);
});

test('junk messages do no harm', async (t) => {
  const { open } = await boot(t);
  const a = await open();
  for (const m of [null, [], { t: 'constructor' }, { t: '__proto__' }, { t: 'join', plate: {} }, { t: 'resume' }]) a.tell(m);
  a.ws.send(Buffer.from([1, 2, 3]));
  a.tell({ t: 'hb' });
  let last;
  do last = await a.next();
  while (last.t !== 'hb');
});

test('IPv6 neighbours share one limit', () => {
  assert.equal(addressKey('2600:1:2:3:aaaa::1'), addressKey('2600:1:2:3:bbbb::2'));
  assert.notEqual(addressKey('2600:1:2:3::1'), addressKey('2600:1:2:4::1'));
  assert.equal(addressKey('::ffff:10.0.0.1'), '10.0.0.1');
});
