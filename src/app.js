// The page's behaviour: codes, typing, pairing, sending and what is on screen. Every
// version of the page shares this file and only brings its own HTML and look.

import qrcode from 'qrcode-generator';
import { Link } from './link.js';
import { Transfers } from './transfers.js';

const $ = (id) => document.getElementById(id);
const MAX_OFFERS = 10; // stop minting codes after about 20 minutes with nobody joining
const CLEAR_TEXT_MS = 2 * 60_000;
const CLEAR_FILE_MS = 10 * 60_000;
const DOWNLOAD_GAP_MS = 300; // Chrome drops some when more than ten downloads start together

let link;
let transfers;
let offers = 0;
let fuseTimer;
let myCode = null; // the six digits on this screen, while they work

// What a version of the page can listen to, to draw things its own way. All optional.
//   state(name)       home, pairing, paired or ended is now showing
//   code(digits)      this device's six digits, or null when they stop working
//   fuse(left)        how much of the code's time is left, from 1 to 0
//   typed(digits)     what is in the box for the other device's code
//   refused(joining)  a pairing didn't work out
//   route(path)       checking, local, relay, or blocked when nothing may go through the server
//   item(item)        something being sent or received changed
let look = {};
const tell = (what, ...args) => look[what]?.(...args);

function show(id) {
  for (const s of document.querySelectorAll('main > section')) s.hidden = s.id !== id;
  tell('state', id);
}

function note(id, text) {
  $(id).textContent = text || '';
  $(id).hidden = !text;
}

const clock = (ms) => {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

const bytes = (n) => {
  if (n < 1000) return `${n} bytes`;
  const units = ['KB', 'MB', 'GB'];
  let i = -1;
  do {
    n /= 1000;
    i += 1;
  } while (n >= 1000 && i < 2);
  return `${n < 10 ? n.toFixed(1) : Math.round(n)} ${units[i]}`;
};

// -------------------------------------------------------------------- home

export function start(withLook = {}) {
  look = withLook;
  listen();
  newLink();
  $('address').textContent = location.host;
  $('fresh').onclick = () => {
    offers = 0;
    note('mine-note', '');
    nextOffer();
  };
  setupTyping();
  $('download-all').onclick = downloadAll;

  // A scanned QR code lands here with the room and key after the #.
  const m = location.hash.match(/^#([\w-]{20,24})\.([\w-]{20,24})$/);
  if (location.hash) history.replaceState(null, '', location.pathname); // keep the key out of history
  if (m) {
    show('pairing');
    link.join({ room: m[1], key: m[2] });
    return;
  }
  show('home');
  if (matchMedia('(pointer: fine)').matches) $('code-input').focus();
  nextOffer();
}

function stale(text, canRenew) {
  clearInterval(fuseTimer);
  myCode = null;
  tell('code', null);
  $('mine').classList.add('stale');
  $('fresh').hidden = !canRenew;
  $('countdown').textContent = text;
}

function nextOffer() {
  if (offers >= MAX_OFFERS || document.hidden) return stale('This code has run out.', true);
  stale('Getting a code…', false);
  offers += 1;
  link.offer();
}

function showOffer({ code, hash, ttl, lan }) {
  // A page opened as "localhost" would make a QR code that only works here.
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
  const origin = loopback && lan ? lan : location.origin;
  const url = `${origin}${location.pathname}${hash}`; // scanning opens this same version of the page
  $('address').textContent = new URL(origin).host;
  $('mine').classList.remove('stale');
  $('fresh').hidden = true;
  myCode = code;

  const qr = qrcode(0, 'M');
  qr.addData(url);
  qr.make();
  $('qr').replaceChildren(qrSvg(qr));
  $('qr').dataset.url = url;

  const [a, b] = $('code').children;
  a.textContent = code ? code.slice(0, 3) : '';
  b.textContent = code ? code.slice(3) : '';
  tell('code', code);
  const end = Date.now() + ttl;
  const tick = () => {
    const left = end - Date.now();
    tell('fuse', Math.max(0, left / ttl));
    $('fuse').style.transform = `scaleX(${Math.max(0, left / ttl)})`;
    $('countdown').textContent = code ? `Works once. New code in ${clock(left)}` : 'All codes are in use right now. The QR still works.';
  };
  clearInterval(fuseTimer);
  tick();
  fuseTimer = setInterval(tick, 250);
}

function qrSvg(qr) {
  const n = qr.getModuleCount();
  let d = '';
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (qr.isDark(y, x)) d += `M${x} ${y}h1v1h-1z`;
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', `0 0 ${n} ${n}`);
  svg.setAttribute('shape-rendering', 'crispEdges');
  const path = document.createElementNS(ns, 'path');
  path.setAttribute('d', d);
  path.setAttribute('fill', '#000');
  svg.append(path);
  return svg;
}

// ---------------------------------------------------- the other device's code

function setupTyping() {
  const input = $('code-input');
  input.oninput = () => {
    const d = input.value.replace(/\D/g, '').slice(0, 6);
    input.value = d.length > 3 ? `${d.slice(0, 3)} ${d.slice(3)}` : d;
    note('type-note', '');
    tell('typed', d);
    if (d.length === 6) $('code-form').requestSubmit();
  };
  $('code-form').onsubmit = (e) => {
    e.preventDefault();
    const code = input.value.replace(/\D/g, '');
    if (code.length !== 6) return note('type-note', 'The code is six digits.');
    if (code === myCode) {
      input.value = '';
      tell('typed', '');
      return note('type-note', 'That’s this device’s own code. Type the one showing on the other device.');
    }
    if (link.state === 'pairing') return;
    typing(true);
    link.join({ code });
  };
}

function typing(busy) {
  $('code-input').readOnly = busy;
  $('connect').disabled = busy;
  $('connect').textContent = busy ? 'Connecting…' : 'Connect';
}

// ----------------------------------------------------------------- pairing

// Our own code was used and it didn't work out.
const WHY_MINE = {
  wrong: 'Another device tried a code that didn’t match, so that code is gone. Here’s a new one.',
  timeout: 'The other device didn’t finish connecting. Here’s a new code.',
  lost: 'The other device dropped off before it connected. Here’s a new code.',
  slow: 'Too many codes were asked for from this network. Wait a minute, then show a new one.',
};

// We used the other device's code and it didn't work out.
const WHY_THEIRS = {
  nope: 'That code has run out, has been used, or was mistyped. Type the one showing on the other device now.',
  wrong: 'That code didn’t match. The other device is showing a new one, so type that.',
  timeout: 'The other device didn’t answer. Check that its page is still open, then try its new code.',
  lost: 'The connection dropped. Try the new code on the other device.',
  slow: 'Too many tries from this network. Wait a minute, then type the newest code.',
};

function newLink() {
  link = new Link();
  transfers = new Transfers(link);
  link.addEventListener('offer', (e) => showOffer(e.detail));
  link.addEventListener('expired', nextOffer);
  link.addEventListener('pairing', () => {
    clearInterval(fuseTimer);
    show('pairing');
  });
  link.addEventListener('server', (e) => {
    if (link.state === 'offering' && !e.detail.up) stale('Can’t reach the server. Trying again…', false);
    if (link.state === 'paired') showRoute();
  });
  link.addEventListener('failed', (e) => {
    const { why, joining, standing } = e.detail;
    show('home');
    typing(false);
    note('mine-note', joining ? '' : WHY_MINE[why] || WHY_MINE.lost);
    note('type-note', joining ? WHY_THEIRS[why] || WHY_THEIRS.lost : '');
    $('code-input').value = '';
    tell('typed', '');
    tell('refused', joining);
    if (joining) {
      offers = 0; // someone is here, so keep codes coming
      $('code-input').focus();
    } else if (why === 'slow') offers = MAX_OFFERS;
    if (!standing) nextOffer();
  });
  link.addEventListener('paired', (e) => showPaired(e.detail.pictures));
  link.addEventListener('route', showRoute);
  link.addEventListener('peer', showRoute);
  link.addEventListener('ended', (e) => showEnded(e.detail.why));
  transfers.addEventListener('item', (e) => showItem(e.detail));
  transfers.addEventListener('prefs', showRoute);
}

// ------------------------------------------------------------------ paired

function showPaired(pictures) {
  clearInterval(fuseTimer);
  show('paired');
  document.title = 'Twocan: connected';
  $('pictures').replaceChildren(
    ...pictures.map(([emoji, name]) => {
      const s = document.createElement('span');
      s.append(emoji, Object.assign(document.createElement('small'), { textContent: name }));
      return s;
    }),
  );
  const saved = localStorage.getItem('localOnly') === '1';
  $('local-only').checked = saved;
  if (saved) transfers.setLocalOnly(true);
  $('local-only').onchange = (e) => {
    localStorage.setItem('localOnly', e.target.checked ? '1' : '0');
    transfers.setLocalOnly(e.target.checked);
    showRoute();
  };
  $('try-local').onclick = () => link.tryLocal();
  $('leave').onclick = () => link.leave();
  setupComposer();
  showRoute();
}

const DIRECT = {
  title: 'Straight across your local network',
  text: 'What you send goes from one device to the other. It doesn’t pass through the server.',
};

function showRoute() {
  if (link.state !== 'paired') return;
  const { path, info } = link.route;
  const blocked = transfers.mustBeLocal && path !== 'local';
  const away = link.peerHere === false && path !== 'local';
  // When you run Twocan on your own computer, "the server" is on your network too.
  const ownServer = /^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)|\.local$/.test(location.hostname);
  let title;
  let text;
  if (path === 'local') ({ title, text } = DIRECT);
  else if (away) {
    title = 'Waiting for the other device';
    text = 'It went to sleep or lost its connection. Open its page again and it will pick up here.';
  } else if (path === 'checking') {
    title = 'Looking for a local connection…';
    text = 'You can already send. It goes out as soon as this is settled.';
  } else {
    title = blocked ? 'No local connection' : 'Through the server, encrypted';
    text = blocked
      ? 'Nothing will be sent until these devices can reach each other on the same network.'
      : ownServer
        ? 'These devices can’t reach each other directly, so what you send passes through your own server on this network. It can’t read it.'
        : 'These devices can’t reach each other directly, so what you send leaves your network. The server passes it on but can’t read it.';
  }
  $('line').dataset.path = away ? 'checking' : path;
  tell('route', away ? 'checking' : blocked && path === 'relay' ? 'blocked' : path);
  $('path-title').textContent = title;
  $('path-text').textContent = text;
  $('try-local').hidden = path !== 'relay' || away;
  note('local-note', transfers.theirLocalOnly && !transfers.localOnly ? 'The other device asked for local network only.' : '');

  const facts = [['Route', path === 'local' ? 'Device to device' : path === 'checking' ? 'Still looking' : 'Through the server']];
  if (info) {
    const end = (e) => `${e.address || 'address hidden by the browser'} (${e.type}, ${e.protocol.toUpperCase()})`;
    facts.push(['This device', end(info.mine)], ['Other device', end(info.theirs)]);
    if (info.rttMs != null) facts.push(['Round trip', `${info.rttMs} ms`]);
  }
  $('route-facts').replaceChildren(
    ...facts.flatMap(([k, v]) => [
      Object.assign(document.createElement('dt'), { textContent: k }),
      Object.assign(document.createElement('dd'), { textContent: v }),
    ]),
  );
}

function sendText(text) {
  if (!text) return;
  transfers.add({ type: 'text', text, blob: new Blob([text], { type: 'text/plain' }) });
}

const sendFiles = (list) => {
  for (const f of list) transfers.add({ type: 'file', name: f.name || 'file', blob: f });
};

function setupComposer() {
  const box = $('text');
  $('composer').onsubmit = (e) => {
    e.preventDefault();
    sendText(box.value);
    box.value = '';
    box.focus();
  };
  box.onkeydown = (e) => {
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) $('composer').requestSubmit();
  };
  $('pick').onclick = () => $('files').click();
  $('files').onchange = (e) => {
    sendFiles(e.target.files);
    e.target.value = '';
  };
  $('paste-send').hidden = !navigator.clipboard?.readText;
  $('paste-send').onclick = async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (text) sendText(text);
      else box.focus();
    } catch {
      box.focus();
      box.placeholder = 'Your browser blocked the clipboard. Paste here instead.';
    }
  };
  document.onpaste = (e) => {
    if (link.state !== 'paired' || !e.clipboardData?.files.length) return;
    e.preventDefault();
    sendFiles(e.clipboardData.files);
  };
  const hasFiles = (e) => link.state === 'paired' && e.dataTransfer?.types.includes('Files');
  document.ondragover = (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    $('dropzone').hidden = false;
  };
  document.ondragleave = (e) => {
    if (!e.relatedTarget) $('dropzone').hidden = true;
  };
  document.ondrop = (e) => {
    $('dropzone').hidden = true;
    if (!hasFiles(e)) return;
    e.preventDefault();
    sendFiles(e.dataTransfer.files);
  };
}

// ---------------------------------------------------------------- the feed

const rows = new Map();

function button(label, onclick, cls = '') {
  const b = Object.assign(document.createElement('button'), { type: 'button', textContent: label, onclick, className: cls });
  return b;
}

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}

const HOW = { local: 'over the local network', relay: 'through the server, encrypted' };

function showItem(item) {
  tell('item', item);
  let row = rows.get(item);
  // Progress alone only moves the bar, so buttons don't flicker under a finger.
  if (row && row.state === item.state && item.state === 'moving') {
    row.bar.value = item.moved;
    return;
  }
  if (!row) {
    row = { li: el('li', item.dir) };
    rows.set(item, row);
    $('feed').prepend(row.li);
  }
  row.state = item.state;
  const { li } = row;
  const out = item.dir === 'out';
  const head = el('div', 'head');
  const how = item.state === 'done' ? ` ${HOW[item.via]}` : '';
  const verb = { waiting: 'Waiting to send', moving: out ? 'Sending' : 'Receiving', done: (out ? 'Delivered' : 'Received') + how, failed: out ? 'Not sent' : 'Not received' }[item.state];
  head.append(el('span', 'who', verb), el('span', 'small', bytes(item.size)));
  const parts = [head];
  if (item.type === 'text') {
    if (item.text) parts.push(el('pre', '', item.text));
  } else parts.push(el('div', 'name', item.name));

  const foot = el('div', 'foot');
  if (item.state === 'moving') {
    row.bar = Object.assign(el('progress'), { max: Math.max(1, item.size), value: item.moved });
    row.bar.setAttribute('aria-label', 'Progress');
    parts.push(row.bar);
  }
  if (item.state === 'moving' || item.state === 'waiting') foot.append(button('Cancel', () => transfers.cancel(item)));
  if (item.state === 'failed') {
    parts.push(el('p', 'small bad', item.why));
    if (out && item.why !== 'Cancelled.' && link.state === 'paired') foot.append(button('Send again', () => transfers.retry(item)));
  }
  if (item.state === 'done' && !out) arrived(item, row, foot);
  if (foot.childNodes.length) parts.push(foot);
  li.replaceChildren(...parts);
  showAll();
}

function arrived(item, row, foot) {
  let url;
  if (item.type === 'text') {
    const b = button('Copy', async () => {
      b.textContent = (await copy(item.text)) ? 'Copied' : 'Select the text to copy it';
      setTimeout(() => (b.textContent = 'Copy'), 2000);
    }, 'primary');
    foot.append(b);
  } else {
    // Always download, never open: a received file can't run as part of this page.
    url = URL.createObjectURL(new Blob([item.blob], { type: 'application/octet-stream' }));
    const a = Object.assign(el('a', 'button primary', 'Save file'), { href: url, download: item.name || 'file' });
    // The browser doesn't say whether a download went through, so a file can always be saved again.
    a.onclick = () => {
      if (item.saved) return;
      item.saved = true;
      a.textContent = 'Save again';
      a.classList.remove('primary');
      a.after(el('span', 'small saved', 'Downloaded'));
      showAll();
    };
    row.save = a;
    foot.append(a);
  }
  const clears = Date.now() + (item.type === 'text' ? CLEAR_TEXT_MS : CLEAR_FILE_MS);
  const label = el('span', 'small');
  const timer = setInterval(tick, 1000);
  const remove = () => {
    clearInterval(timer);
    if (url) URL.revokeObjectURL(url);
    item.blob = null;
    item.text = '';
    rows.delete(item);
    row.li.remove();
    showAll();
  };
  function tick() {
    const left = clears - Date.now();
    label.textContent = `Clears in ${clock(left)}`;
    if (left <= 0) remove();
  }
  tick();
  const keep = button('Keep', () => {
    clearInterval(timer);
    label.remove();
    keep.remove();
  }, 'text');
  foot.append(button('Clear', remove), label, keep);
}

// iPhones and iPads don't take a run of downloads from one tap, so there each tap saves the next
// file. An iPad calls itself a Mac, but no Mac has a touch screen.
const oneByOne = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
let batch = null; // how far along Download all is, while it runs

/** Files that have arrived and are still listed: the ones not saved yet, or all of them. */
function toDownload() {
  const files = [...rows].filter(([item, row]) => row.save && item.state === 'done');
  const fresh = files.filter(([item]) => !item.saved);
  return { count: files.length, fresh: fresh.length, files: fresh.length ? fresh : files };
}

function showAll() {
  const { count, fresh } = toDownload();
  let label;
  if (batch) label = `Downloading ${batch.at} of ${batch.of}…`;
  else if (oneByOne) label = fresh ? `Download next (${fresh} left)` : 'All downloaded';
  else label = fresh ? `Download all (${fresh})` : `Download all ${count} again`;
  const b = $('download-all');
  b.textContent = label;
  b.disabled = Boolean(batch) || (oneByOne && !fresh);
  b.classList.toggle('primary', Boolean(batch) || fresh > 0);
  $('all').hidden = !batch && count < 2;
}

async function downloadAll() {
  if (batch) return;
  const { files } = toDownload();
  if (oneByOne) return files[0]?.[1].save.click();
  batch = { at: 0, of: files.length };
  if (files.length > 1) note('all-note', 'If your browser asks, let this site download several files.');
  for (const [item, row] of files) {
    batch.at += 1;
    showAll();
    if (rows.has(item)) row.save.click(); // it may have been cleared meanwhile
    if (batch.at < batch.of) await new Promise((r) => setTimeout(r, DOWNLOAD_GAP_MS));
  }
  batch = null;
  showAll();
}

async function copy(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // Plain http pages (a server on your own network) have no clipboard API.
    const t = el('textarea', 'hide');
    t.value = text;
    document.body.append(t);
    t.select();
    const ok = document.execCommand('copy');
    t.remove();
    return ok;
  }
}

function showEnded(why) {
  document.title = 'Twocan';
  const got = [...rows.keys()].some((i) => i.dir === 'in' && i.state === 'done');
  $('ended-text').textContent = {
    me: 'The other device has been disconnected too.',
    left: 'The other device disconnected, or was away for more than five minutes.',
    full: 'This pairing reached the 500 MB limit for sending through the server.',
  }[why] || '';
  show('ended');
  // Leave what arrived on screen: it may not have been copied or saved yet.
  if (got) $('ended').append($('inbox'));
}

// -------------------------------------------------------- coming and going

function listen() {
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) return;
    link.nudge();
    if (!$('fresh').hidden && !$('home').hidden && offers < MAX_OFFERS) nextOffer();
  });
  addEventListener('online', () => link.nudge());
  addEventListener('pagehide', (e) => {
    if (!e.persisted) link.destroy();
  });
  addEventListener('pageshow', (e) => {
    if (e.persisted) location.reload();
  });
  // The same tab can be sent to a second QR link; treat that as a fresh start.
  addEventListener('hashchange', () => location.reload());
}
