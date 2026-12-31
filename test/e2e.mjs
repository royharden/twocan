// Two separate browser sessions using the real pages.
//   npm run e2e                                    starts its own server
//   BASE_URL=https://… node test/e2e.mjs           tests a deployed copy
//   PAGE=/a1                                       tests another design of the page
//   CHROME=/path/to/chrome                         uses that browser
//   MDNS=off                                       lets the browser show its private address,
//                                                  for machines with no mDNS (containers, CI)
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { start } from '../server/index.mjs';

const remote = process.env.BASE_URL?.replace(/\/$/, '');
const shots = process.env.SHOTS;
if (shots) mkdirSync(shots, { recursive: true });

const flags = ['--no-sandbox'];
if (process.env.MDNS === 'off') flags.push('--disable-features=WebRtcHideLocalIpsWithMdns');
const launch = (extra = []) =>
  chromium.launch({
    args: [...flags, ...extra],
    ...(process.env.CHROME ? { executablePath: process.env.CHROME } : {}),
    ...(process.env.BROWSER_PROXY ? { proxy: { server: process.env.BROWSER_PROXY } } : {}),
  });

const PHONE = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 };
const DESK = { viewport: { width: 1280, height: 860 } };

const app = remote ? null : await start({ port: 0, joinsPerMinute: 100 });
const base = remote || `http://localhost:${app.port}`;
const look = process.env.PAGE || '/';
const page0 = base + look;
// Two browser processes, so nothing is shared between the "devices".
const [one, two] = await Promise.all([launch(), launch()]);
const deaf = await launch(['--force-webrtc-ip-handling-policy=disable_non_proxied_udp']);

const problems = [];
let failed = 0;
async function device(browser, opts, init) {
  const ctx = await browser.newContext({ ...opts, acceptDownloads: true });
  // Some Windows Chromium builds ignore the UDP command-line policy. For a
  // deterministic fallback test, simulate a browser without WebRTC instead.
  if (browser === deaf && process.env.FORCE_RELAY === '1') {
    await ctx.addInitScript(() => Object.defineProperty(window, 'RTCPeerConnection', { value: undefined, configurable: true }));
  }
  if (init) await ctx.addInitScript(init);
  const page = await ctx.newPage();
  page.on('pageerror', (e) => problems.push(`page error: ${e.message}`));
  page.on('console', (m) => m.type() === 'error' && problems.push(`console: ${m.text()}`));
  return page;
}
const shot = (page, name) => shots && page.screenshot({ path: `${shots}/${name}.png`, fullPage: true });
const code = async (page) => {
  await page.waitForFunction(() => /^\d{6}$/.test(document.getElementById('code').textContent));
  return (await page.textContent('#code')).trim();
};
const typeCode = (page, digits) => page.locator('#code-input').pressSequentially(digits);
const paired = (...pages) => Promise.all(pages.map((p) => p.waitForSelector('#paired:not([hidden])', { timeout: 15000 })));
const route = (page, want) => page.waitForSelector(`#line[data-path="${want}"]`, { timeout: 15000 });
const row = (page, dir, text) => page.locator(`#feed li.${dir}`, { hasText: text });

async function byCode(a, b) {
  await a.goto(page0);
  await b.goto(page0);
  await typeCode(b, await code(a));
  await paired(a, b);
}
async function byQr(a, b) {
  await a.goto(page0);
  await code(a);
  const url = new URL(await a.getAttribute('#qr', 'data-url'));
  await b.goto(`${base}${url.pathname}${url.hash}`);
  await paired(a, b);
}
async function sendText(from, to, text) {
  await from.fill('#text', text);
  await from.click('#send');
  await row(to, 'in', text).waitFor();
  await row(from, 'out', text).getByText('Delivered').waitFor();
}
// Picked from disk, as a person would. Handing the browser the bytes takes 25 times their size in memory.
const desktop = mkdtempSync(join(tmpdir(), 'twocan-'));
process.on('exit', () => rmSync(desktop, { recursive: true, force: true }));
async function pick(page, name, body) {
  writeFileSync(join(desktop, name), body);
  await page.setInputFiles('#files', join(desktop, name));
}
/** A real drop from the desktop: the browser gets the paths, just as it does from a folder window. */
async function drop(page, files) {
  for (const [name, body] of files) writeFileSync(join(desktop, name), body);
  const cdp = await page.context().newCDPSession(page);
  const data = { items: [], files: files.map(([name]) => join(desktop, name)), dragOperationsMask: 1 };
  const drag = (type) => cdp.send('Input.dispatchDragEvent', { type, x: 300, y: 300, data });
  const zone = page.locator('#dropzone');
  await drag('dragEnter');
  // A hand holds still over the page for a moment, and the browser keeps reporting it until the drop.
  // Without that, a page still settling after pairing can move under the pointer and lose the drop.
  for (let i = 0; i < 10; i++) {
    await drag('dragOver');
    await page.waitForTimeout(50);
  }
  assert.ok(await zone.isVisible());
  await drag('drop');
  await zone.waitFor({ state: 'hidden' });
}
/** Runs something and returns every file it downloads, once that many are in. */
async function downloads(page, count, act) {
  const got = [];
  const add = (d) => got.push(d);
  page.on('download', add);
  await act();
  for (let i = 0; i < 100 && got.length < count; i++) await page.waitForTimeout(100);
  await page.waitForTimeout(700); // time for one too many to show up
  page.off('download', add);
  return Promise.all(got.map(async (d) => [d.suggestedFilename(), readFileSync(await d.path())]));
}
const same = (got, want) => {
  assert.deepEqual(got.map(([n]) => n).sort(), want.map(([n]) => n).sort());
  for (const [name, body] of want) assert.ok(got.find(([n]) => n === name)[1].equals(body), `${name} arrived changed`);
};
async function sendFile(from, to, name, body) {
  await pick(from, name, body);
  const got = row(to, 'in', name);
  await got.getByText('Save file').waitFor({ timeout: 60000 });
  const [dl] = await Promise.all([to.waitForEvent('download'), got.getByText('Save file').click()]);
  assert.equal(dl.suggestedFilename(), name);
  assert.ok(readFileSync(await dl.path()).equals(body), 'file arrived changed');
}

async function step(name, fn) {
  const t = Date.now();
  try {
    await fn();
    console.log(`ok    ${name} (${Date.now() - t} ms)`);
  } catch (e) {
    failed++;
    console.log(`FAIL  ${name}\n      ${e.message.split('\n').slice(0, 6).join('\n      ')}`);
  }
}
const only = process.env.ONLY;
const steps = [];
const run = (name, fn) => only && !name.includes(only) ? null : steps.push(() => step(name, fn));

const desk = () => device(one, DESK);
const desk2 = () => device(two, DESK);
const phone = () => device(two, PHONE);
const expectLocal = process.env.EXPECT_LOCAL !== 'no';

run('the main page shows the QR, the code and the box for the other code', async () => {
  for (const [kind, page] of [['desktop', await desk()], ['phone', await phone()]]) {
    await page.goto(page0);
    await code(page);
    assert.ok(await page.locator('#qr svg').isVisible());
    assert.ok(await page.locator('#code').isVisible());
    assert.ok(await page.locator('#code-input').isVisible());
    const below = await page.evaluate(() => document.getElementById('qr').getBoundingClientRect().bottom - innerHeight);
    assert.ok(below <= 0, `${kind}: the QR runs ${below} pixels past the first screen`);
    const wide = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    assert.ok(wide <= 0, `${kind} scrolls sideways by ${wide}`);
    await shot(page, `home-${kind}`);
    await page.close();
  }
});

for (const [how, pairUp] of [['code', byCode], ['QR link', byQr]]) {
  run(`pair by ${how}, then text and a file each way`, async () => {
    const [a, b] = [await desk(), await phone()];
    await pairUp(a, b);
    await a.waitForFunction(() => document.getElementById('line').dataset.path !== 'checking', null, { timeout: 15000 });
    const path = await a.getAttribute('#line', 'data-path');
    console.log(`      path: ${path}`);
    if (expectLocal) assert.equal(path, 'local');
    await route(b, path);
    assert.equal(await a.locator('#pictures').textContent(), await b.locator('#pictures').textContent());
    assert.equal(b.url(), page0, 'the key is still in the address bar');
    await sendText(a, b, 'hello from the computer\n<b>not html</b> 你好 🎈');
    await sendText(b, a, 'hello from the phone');
    await sendFile(a, b, 'big file.bin', randomBytes(3_000_000));
    await sendFile(b, a, 'résumé.pdf', randomBytes(400_000));
    await sendFile(b, a, 'empty.txt', Buffer.alloc(0));
    const how = path === 'local' ? 'over the local network' : 'through the server, encrypted';
    assert.equal(await b.locator('#feed li.in', { hasText: `Received ${how}` }).count(), 2);
    await shot(a, `paired-${path}-desktop`);
    await shot(b, `paired-${path}-phone`);
    await b.click('#leave');
    await a.waitForSelector('#ended:not([hidden])');
    await a.close();
    await b.close();
  });
}

run('twenty dropped files arrive, and Download all leaves out the ones already saved', async () => {
  const [a, b] = [await desk(), await desk2()];
  await byCode(a, b);
  const all = b.locator('#download-all');
  const batch = (n, from = 1) => Array.from({ length: n }, (_, i) => [`photo ${i + from}.jpg`, randomBytes(50_000 + i * 40_000)]);
  const first = batch(20);
  await drop(a, first);
  await all.getByText('Download all (20)').waitFor({ timeout: 60000 });
  await a.waitForFunction(() => document.querySelectorAll('#feed li.out .head').length === 20 && ![...document.querySelectorAll('#feed .who')].some((w) => !w.textContent.startsWith('Delivered')));
  await shot(b, 'download-all-before');

  // Two saved singly first: the button takes the other eighteen.
  for (const name of ['photo 3.jpg', 'photo 20.jpg']) {
    const line = b.locator('#feed li.in').filter({ has: b.getByText(name, { exact: true }) });
    same(await downloads(b, 1, () => line.getByText('Save file').click()), first.filter(([n]) => n === name));
    await line.getByText('Downloaded').waitFor();
  }
  await all.getByText('Download all (18)').waitFor();
  await shot(b, 'download-all-some-saved');
  same(await downloads(b, 18, () => all.click()), first.filter(([n]) => !['photo 3.jpg', 'photo 20.jpg'].includes(n)));
  await all.getByText('Download all 20 again').waitFor();
  assert.equal(await b.locator('#feed .saved').count(), 20);

  // More arrive while the first lot is still listed: only the new ones.
  const more = batch(5, 21);
  await drop(a, more);
  await all.getByText('Download all (5)').waitFor({ timeout: 30000 });
  same(await downloads(b, 5, () => all.click()), more);
  await all.getByText('Download all 25 again').waitFor();
  await shot(b, 'download-all-after');
  same(await downloads(b, 25, () => all.click()), [...first, ...more]);

  // It is still there after the other device leaves, and goes once the list is empty.
  await a.click('#leave');
  await b.waitForSelector('#ended:not([hidden])');
  await shot(b, 'download-all-ended');
  same(await downloads(b, 25, () => all.click()), [...first, ...more]);
  while (await b.locator('#feed li.in').count() > 1) await b.locator('#feed li.in').first().getByText('Clear', { exact: true }).click();
  assert.equal(await all.isVisible(), false);
  await a.close();
  await b.close();
});

run('on an iPhone the button saves one file per tap', async () => {
  const iphone = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.6 Mobile/15E148 Safari/604.1';
  const [a, b] = [await desk(), await device(two, { ...PHONE, userAgent: iphone })];
  await byCode(a, b);
  const files = [1, 2, 3].map((n) => [`note ${n}.txt`, randomBytes(2000)]);
  await drop(a, files);
  const next = b.locator('#download-all');
  for (const [i, file] of files.entries()) {
    await next.getByText(`Download next (${3 - i} left)`).waitFor({ timeout: 30000 });
    same(await downloads(b, 1, () => next.click()), [file]);
  }
  await next.getByText('All downloaded').waitFor();
  assert.ok(await next.isDisabled());
  await shot(b, 'download-next-phone');
  await a.close();
  await b.close();
});

run('when no direct path exists it says so and goes through the server', async () => {
  const [a, b] = [await desk(), await device(deaf, PHONE)];
  await byCode(a, b);
  await Promise.all([route(a, 'relay'), route(b, 'relay')]);
  assert.match(await a.textContent('#path-title'), /Through the server/);
  await sendText(a, b, 'the long way round');
  await sendFile(b, a, 'relay.bin', randomBytes(2_000_000));
  await row(a, 'in', 'relay.bin').getByText('through the server').waitFor();
  await shot(a, 'relay-desktop');
  await shot(b, 'relay-phone');

  // Turning on local-only stops both sides from using the server.
  await a.check('#local-only');
  await b.getByText('The other device asked for local network only').waitFor();
  await b.fill('#text', 'must not leave');
  await b.click('#send');
  await a.fill('#text', 'nor this');
  await a.click('#send');
  await a.waitForTimeout(1500);
  assert.equal(await row(a, 'in', 'must not leave').count(), 0);
  assert.equal(await row(b, 'in', 'nor this').count(), 0);
  await shot(b, 'local-only-blocked-phone');
  await a.uncheck('#local-only');
  await row(a, 'in', 'must not leave').waitFor();
  await row(b, 'in', 'nor this').waitFor();
  await a.close();
  await b.close();
});

run('a wrong code is refused and burns the code', async () => {
  const [a, b] = [await desk(), await phone()];
  await a.goto(page0);
  await b.goto(page0);
  const right = await code(a);
  const wrong = right.slice(0, 5) + ((Number(right[5]) + 1) % 10);
  await typeCode(b, wrong);
  await b.getByText('That code didn’t match').waitFor();
  await a.getByText('tried a code that didn’t match').waitFor();
  await shot(b, 'wrong-code-phone');
  const next = await code(a);
  assert.notEqual(next, right);
  await code(b); // the one who mistyped has a working code again too
  await typeCode(b, right);
  await b.locator('#type-note:not([hidden])').waitFor();
  assert.equal(await b.locator('#paired').isVisible(), false);
  // That try may have spent the newest code, so read it again.
  await a.waitForFunction(() => !document.getElementById('home').hidden);
  await a.waitForTimeout(500);
  await typeCode(b, await code(a));
  await paired(a, b);
  await a.close();
  await b.close();
});

run('either device can type the other one\'s code', async () => {
  const [a, b] = [await desk(), await phone()];
  await a.goto(page0);
  await b.goto(page0);
  await typeCode(a, await code(b));
  await paired(a, b);
  await sendText(a, b, 'the computer typed it');
  await sendText(b, a, 'and the phone answers');
  await a.close();
  await b.close();
});

run('both people typing at the same moment still connects', async () => {
  const [a, b] = [await desk(), await phone()];
  await a.goto(page0);
  await b.goto(page0);
  const [ca, cb] = [await code(a), await code(b)];
  await Promise.all([a.fill('#code-input', cb), b.fill('#code-input', ca)]);
  await paired(a, b);
  await sendText(a, b, 'crossed in the post');
  await sendText(b, a, 'and back');
  await a.close();
  await b.close();
});

run('typing your own code or a dead one leaves your code alone', async () => {
  const [a, b] = [await desk(), await phone()];
  await a.goto(page0);
  await b.goto(page0);
  const mine = await code(a);
  await typeCode(a, mine);
  await a.getByText('this device’s own code').waitFor();
  assert.equal(await code(a), mine);
  await shot(a, 'own-code-desktop');
  if (!remote) {
    // A deployed copy could have someone else's code behind any two digits.
    const used = new Set(app.rooms.plates.keys());
    const dead = Array.from({ length: 100 }, (_, i) => String(i).padStart(2, '0')).find((p) => !used.has(p));
    await typeCode(a, `${dead}1234`);
    await a.getByText('That code has run out, has been used').waitFor();
    assert.equal(await code(a), mine);
    await shot(a, 'refused-desktop');
  }
  await typeCode(b, mine);
  await paired(a, b);
  await a.close();
  await b.close();
});

if (look === '/') for (const v of ['/a1', '/a2', '/a3']) {
  run(`the design at ${v} has its first screen in order, and its QR leads back to it`, async () => {
    const [a, b] = [await desk(), await phone()];
    for (const page of [a, b]) {
      await page.goto(base + v);
      await code(page);
      const { below, wide } = await page.evaluate(() => ({
        below: document.getElementById('qr').getBoundingClientRect().bottom - innerHeight,
        wide: document.documentElement.scrollWidth - innerWidth,
      }));
      assert.ok(below <= 0, `the QR runs ${below} pixels past the first screen`);
      assert.ok(wide <= 0, `it scrolls sideways by ${wide}`);
    }
    const url = new URL(await a.getAttribute('#qr', 'data-url'));
    assert.equal(url.pathname, v);
    await b.goto('about:blank');
    await b.goto(`${base}${v}${url.hash}`);
    await paired(a, b);
    assert.equal(b.url(), base + v);
    await sendText(a, b, `hello from ${v}`);
    await a.close();
    await b.close();
  });
}

if (look === '/') run('devices on different designs still connect', async () => {
  for (const [x, y] of [['/', '/a1'], ['/a2', '/a3']]) {
    const [a, b] = [await desk(), await phone()];
    await a.goto(base + x);
    await b.goto(base + y);
    await typeCode(b, await code(a));
    await paired(a, b);
    assert.equal(await a.locator('#pictures').textContent(), await b.locator('#pictures').textContent());
    await sendText(a, b, `${x} to ${y}`);
    await sendText(b, a, `${y} to ${x}`);
    await a.close();
    await b.close();
  }
});

if (look === '/') run('the old /connect address leads to the main page', async () => {
  const [a, b] = [await desk(), await phone()];
  await b.goto(`${base}/connect`);
  assert.equal(b.url(), `${base}/`);
  await a.goto(page0);
  await code(a);
  const url = new URL(await a.getAttribute('#qr', 'data-url'));
  await b.goto('about:blank');
  await b.goto(`${base}/connect${url.hash}`); // the key survives the move
  await paired(a, b);
  await a.close();
  await b.close();
});

run('a code cannot be used twice', async () => {
  const [a, b, c] = [await desk(), await phone(), await phone()];
  await a.goto(page0);
  await b.goto(page0);
  const digits = await code(a);
  const url = new URL(await a.getAttribute('#qr', 'data-url'));
  await typeCode(b, digits);
  await paired(a, b);
  await c.goto(page0);
  await typeCode(c, digits);
  await c.getByText('That code has run out, has been used').waitFor();
  await c.goto('about:blank');
  await c.goto(`${base}${url.pathname}${url.hash}`);
  await c.getByText('That code has run out, has been used').waitFor();
  for (const p of [a, b, c]) await p.close();
});

run('an expired code is refused and a fresh one appears', async () => {
  const quick = remote ? null : await start({ port: 0, codeTtlMs: 2500 });
  const at = `${remote || `http://localhost:${quick.port}`}${look}`;
  const [a, b] = [await desk(), await phone()];
  await a.goto(at);
  await b.goto(at);
  const old = await code(a);
  const oldUrl = new URL(await a.getAttribute('#qr', 'data-url'));
  if (remote) console.log('      waiting out the real two minutes');
  await a.waitForFunction((o) => {
    const t = document.getElementById('code').textContent;
    return /^\d{6}$/.test(t) && t !== o;
  }, old, { timeout: 130000 });
  await b.goto('about:blank');
  await b.goto(`${at}${oldUrl.hash}`);
  await b.getByText('That code has run out').waitFor();
  if (old.slice(0, 2) !== (await code(a)).slice(0, 2)) {
    await typeCode(b, old);
    await b.getByText('That code has run out').waitFor();
  }
  await shot(b, 'expired-phone');
  await a.close();
  await b.close();
  await quick?.close();
});

if (!remote) {
  run('a local connection keeps working when the server goes away', async () => {
    if (!expectLocal) return;
    const own = await start({ port: 0 });
    const [a, b] = [await desk(), await phone()];
    await a.goto(`http://localhost:${own.port}${look}`);
    await b.goto(`http://localhost:${own.port}${look}`);
    await typeCode(b, await code(a));
    await Promise.all([route(a, 'local'), route(b, 'local')]);
    await own.close();
    await a.waitForTimeout(500);
    await sendText(a, b, 'no server needed now');
    await sendFile(b, a, 'after.bin', randomBytes(1_000_000));
    await a.close();
    await b.close();
    for (let i = problems.length; i--; ) if (/ERR_CONNECTION_REFUSED/.test(problems[i])) problems.splice(i, 1);
  });

  run('a device that drops off comes back by itself, mid-file too', async () => {
    const own = await start({ port: 0 });
    const at = `http://localhost:${own.port}${look}`;
    const [a, b] = [await desk(), await device(deaf, PHONE)];
    await a.goto(at);
    await b.goto(at);
    await typeCode(b, await code(a));
    await Promise.all([route(a, 'relay'), route(b, 'relay')]);
    const [room] = own.rooms.rooms.values();
    room.seats.join.ws.terminate();
    await a.getByText('Waiting for the other device').waitFor();
    await sendText(a, b, 'sent while you were away');
    await sendText(b, a, 'and I am back');
    const body = randomBytes(20_000_000);
    await pick(a, 'cut.bin', body);
    await row(b, 'in', 'cut.bin').getByText('Receiving').waitFor();
    room.seats.join.ws?.terminate();
    // It must end in one of two honest ways: whole, or marked failed on the sender.
    const said = await Promise.race([
      row(b, 'in', 'cut.bin').getByText('Save file').waitFor({ timeout: 45000 }).then(() => 'whole'),
      row(a, 'out', 'cut.bin').getByText('Not sent').waitFor({ timeout: 45000 }).then(() => 'failed'),
    ]);
    console.log(`      cut file: ${said}`);
    if (said === 'failed') {
      await row(a, 'out', 'cut.bin').getByText('Send again').click();
      await b.locator('#feed li.in', { hasText: 'cut.bin' }).getByText('Save file').waitFor({ timeout: 45000 });
    }
    await a.close();
    await b.close();
    await own.close();
  });

  run('a big file crosses in one piece', async () => {
    const [a, b] = [await desk(), await phone()];
    await byCode(a, b);
    await a.waitForFunction(() => document.getElementById('line').dataset.path !== 'checking', null, { timeout: 15000 });
    await sendFile(a, b, 'large.bin', randomBytes(49_000_000));
    await a.close();
    await b.close();
  });
}

// WORKERS=1 also helps on a slow machine. A deployed copy limits tries per address, so go gently there.
const workers = Number(process.env.WORKERS) || (remote ? 1 : 3);
await Promise.all(Array.from({ length: workers }, async () => {
  while (steps.length) await steps.shift()();
}));

await Promise.all([one.close(), two.close(), deaf.close()]);
await app?.close();
for (const p of new Set(problems)) console.log(`note  ${p}`);
console.log(failed ? `${failed} failed` : 'all passed');
process.exit(failed ? 1 : 0);
