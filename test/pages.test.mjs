import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';

const at = (path) => new URL(`../${path}`, import.meta.url);
const versions = readdirSync(at('src')).filter((f) => /^a\d+$/.test(f));
const app = readFileSync(at('src/app.js'), 'utf8');

// Every design has its own markup but runs the same code, so it has to bring every part.
for (const file of ['src/index.html', ...versions.map((v) => `src/${v}/index.html`)]) {
  test(`${file} has everything the app looks for`, () => {
    const html = readFileSync(at(file), 'utf8');
    const ids = [...html.matchAll(/ id="([\w-]+)"/g)].map((m) => m[1]);
    assert.equal(new Set(ids).size, ids.length, 'an id is used twice');
    for (const [, id] of app.matchAll(/\$\('([\w-]+)'\)/g)) assert.ok(ids.includes(id), `#${id} is missing`);
    assert.doesNotMatch(html, / style=|<style|<script(?![^>]* src=)/, 'the security policy blocks inline code and styles');
  });
}

test('each design has its own address', { skip: !existsSync(at('dist/index.html')) && 'build first' }, async () => {
  const { start } = await import('../server/index.mjs');
  const server = await start({ port: 0 });
  const get = (path) => fetch(`http://127.0.0.1:${server.port}${path}`, { redirect: 'manual' });
  for (const v of versions) {
    const page = await get(`/${v}`);
    assert.equal(page.status, 200);
    assert.match(page.headers.get('content-security-policy'), /default-src 'none'; script-src 'self'; style-src 'self'/);
    const html = await page.text();
    assert.match(html, new RegExp(`src="/${v}-`));
    for (const [, file] of html.matchAll(/(?:src|href)="(\/[^"]+\.(?:js|css|svg))"/g)) assert.equal((await get(file)).status, 200, file);
    const slash = await get(`/${v}/`);
    assert.equal(slash.headers.get('location'), `/${v}`);
  }
  const home = await get('/');
  assert.equal(home.status, 200);
  const root = await home.text();
  const a1 = await (await get('/a1')).text();
  assert.match(root, /id="stage"/);
  assert.match(root, /id="download-all"/);
  assert.match(root, /id="again" href="\/"/);
  assert.equal(root, a1.replace('id="again" href="/a1"', 'id="again" href="/"'));
  const original = await get('/original');
  assert.equal(original.status, 200);
  const originalHtml = await original.text();
  assert.match(originalHtml, /class="top"/);
  assert.doesNotMatch(originalHtml, /id="stage"/);
  assert.match(originalHtml, /id="again" href="\/original"/);
  assert.equal((await get('/original/')).headers.get('location'), '/original');
  for (const v of ['b1', 'b2', 'b3', 'b4', 'b5', 'b6']) {
    const page = await get(`/${v}`);
    assert.equal(page.status, 200);
    const html = await page.text();
    assert.match(html, /class="b-hero"/);
    assert.doesNotMatch(html, /id="stage"/);
    assert.match(html, /class="b-original" href="\/original"/);
    assert.match(html, /id="download-all"/);
  }
  assert.equal((await get('/a99')).status, 404);
  assert.equal((await get('/a1.js')).status, 404);
  await server.close();
});
