// Pairing and encryption.
//
// The two devices share a short secret that the server never receives: the last
// four digits of the typed code, or a 128-bit key carried in the QR link's
// #fragment. CPace (draft-irtf-cfrg-cpace, ristretto255 + SHA-512) turns that
// into a strong key. Anyone in the middle, the server included, gets one guess
// per code and a wrong guess is visible to both people.

import { ristretto255, ristretto255_hasher } from '@noble/curves/ed25519.js';
import { sha512, sha256 } from '@noble/hashes/sha2.js';
import { expand, extract } from '@noble/hashes/hkdf.js';
import { hmac } from '@noble/hashes/hmac.js';
import { concatBytes, utf8ToBytes, randomBytes } from '@noble/hashes/utils.js';
import { chacha20poly1305 } from '@noble/ciphers/chacha.js';

const DSI = utf8ToBytes('CPaceRistretto255');
const DSI_ISK = utf8ToBytes('CPaceRistretto255_ISK');
const HASH_BLOCK = 128; // SHA-512 input block size
const ORDER = ristretto255.Point.Fn.ORDER;

export const HOST = 'host';
export const JOIN = 'join';

// ---------------------------------------------------------------- encoding

export function b64(bytes) {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

export function unb64(str) {
  if (typeof str !== 'string' || !/^[A-Za-z0-9_-]*$/.test(str)) throw new Error('bad base64');
  const s = atob(str.replaceAll('-', '+').replaceAll('_', '/'));
  return Uint8Array.from(s, (c) => c.charCodeAt(0));
}

function prependLen(data) {
  const out = [];
  let n = data.length;
  do {
    out.push(n < 128 ? n : (n & 0x7f) | 0x80);
    n >>= 7;
  } while (n > 0);
  return concatBytes(Uint8Array.from(out), data);
}

const lvCat = (...parts) => concatBytes(...parts.map(prependLen));

// ------------------------------------------------------------------- CPace

export function generatorString(prs, ci, sid) {
  const pad = Math.max(0, HASH_BLOCK - 1 - prependLen(prs).length - prependLen(DSI).length);
  return lvCat(DSI, prs, new Uint8Array(pad), ci, sid);
}

export const generator = (prs, ci, sid) =>
  ristretto255_hasher.deriveToCurve(sha512(generatorString(prs, ci, sid)));

export function scalarFromBytes(le) {
  let n = 0n;
  for (let i = le.length - 1; i >= 0; i--) n = (n << 8n) | BigInt(le[i]);
  return n % ORDER;
}

function randomScalar() {
  for (;;) {
    const n = scalarFromBytes(randomBytes(64)); // 512 bits mod the order: no useful bias
    if (n !== 0n) return n;
  }
}

/** Multiply, refusing malformed points and the identity as the draft requires. */
export function scalarMultVfy(scalar, encoded) {
  const point = ristretto255.Point.fromBytes(encoded);
  const k = point.multiply(scalar);
  if (k.equals(ristretto255.Point.ZERO)) throw new Error('bad point');
  return k.toBytes();
}

export const isk = (sid, k, ya, ada, yb, adb) =>
  sha512(concatBytes(lvCat(DSI_ISK, sid, k), lvCat(ya, ada), lvCat(yb, adb)));

// ----------------------------------------------------------- the handshake
//
//   host -> join   commit = H(Ya, salt)      hides Ya until Yb is fixed
//   join -> host   Yb
//   host -> join   Ya, salt, tag             join checks the commit and the tag
//   join -> host   tag                       host checks the tag
//
// The tags prove both sides used the same secret. The commitment stops someone
// in the middle from searching for keys that make the check pictures match.

const CI = utf8ToBytes('twocan/1');
const ADA = utf8ToBytes('host');
const ADB = utf8ToBytes('join');

/** The secret is tagged with how it was shared, so a code can't stand in for a link. */
export const secretBytes = (via, secret) => utf8ToBytes(`${via}:${secret}`);

const commitment = (y, salt) => sha256(concatBytes(utf8ToBytes('twocan commit'), y, salt));

export function sameBytes(a, b) {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a[i] ^ b[i];
  return d === 0;
}

export class WrongSecret extends Error {}

export class Handshake {
  constructor(role, { room, via, secret }) {
    this.role = role;
    this.sid = utf8ToBytes(room);
    this.scalar = randomScalar();
    this.y = generator(secretBytes(via, secret), CI, this.sid).multiply(this.scalar).toBytes();
    this.salt = randomBytes(32);
    this.keys = null;
  }

  // host, step 1
  commit() {
    return { h: 'commit', c: b64(commitment(this.y, this.salt)) };
  }

  // join, step 2
  onCommit({ c }) {
    this.peerCommit = unb64(c);
    return { h: 'share', y: b64(this.y) };
  }

  // host, step 3
  onShare({ y }) {
    this.#derive(this.y, unb64(y), unb64(y));
    return { h: 'open', y: b64(this.y), s: b64(this.salt), t: b64(this.#tag('host')) };
  }

  // join, step 4
  onOpen({ y, s, t }) {
    const ya = unb64(y);
    if (!sameBytes(commitment(ya, unb64(s)), this.peerCommit)) throw new WrongSecret('commitment');
    this.#derive(ya, this.y, ya);
    if (!sameBytes(unb64(t), this.#tag('host'))) throw new WrongSecret('host tag');
    return { h: 'done', t: b64(this.#tag('join')) };
  }

  // host, step 5
  onDone({ t }) {
    if (!sameBytes(unb64(t), this.#tag('join'))) throw new WrongSecret('join tag');
  }

  #derive(ya, yb, theirs) {
    let k;
    try {
      k = scalarMultVfy(this.scalar, theirs);
    } catch {
      throw new WrongSecret('point');
    }
    this.scalar = 0n;
    const root = extract(sha512, isk(this.sid, k, ya, ADA, yb, ADB), utf8ToBytes('twocan/1 root'));
    const key = (label, n = 32) => expand(sha512, root, utf8ToBytes(label), n);
    this.keys = {
      confirmHost: key('confirm host'),
      confirmJoin: key('confirm join'),
      relayHost: key('relay from host'),
      relayJoin: key('relay from join'),
      directHost: key('direct from host'),
      directJoin: key('direct from join'),
      check: key('check pictures', 3),
    };
  }

  #tag(who) {
    const k = who === 'host' ? this.keys.confirmHost : this.keys.confirmJoin;
    return hmac(sha256, k, this.sid);
  }
}

// ----------------------------------------------------------- sealed frames

/** Encrypts frames as [8-byte counter][ciphertext + tag]. One per key. */
export class Sealer {
  constructor(key) {
    this.key = key;
    this.n = 0n;
  }
  seal(plain) {
    this.n += 1n;
    const nonce = new Uint8Array(12);
    new DataView(nonce.buffer).setBigUint64(4, this.n);
    return concatBytes(nonce.subarray(4), chacha20poly1305(this.key, nonce).encrypt(plain));
  }
}

/** Opens frames, refusing anything altered, replayed or out of order. */
export class Opener {
  constructor(key) {
    this.key = key;
    this.last = 0n;
  }
  open(frame) {
    const nonce = new Uint8Array(12);
    nonce.set(frame.subarray(0, 8), 4);
    const n = new DataView(nonce.buffer).getBigUint64(4);
    if (n <= this.last) throw new Error('replayed frame');
    const plain = chacha20poly1305(this.key, nonce).decrypt(frame.subarray(8));
    this.last = n;
    return plain;
  }
}

// ------------------------------------------------- secrets and the pictures

export const newLinkSecret = () => b64(randomBytes(16));

export function newDigits(count) {
  let out = '';
  while (out.length < count) {
    const [b] = randomBytes(1);
    if (b < 250) out += b % 10; // drop 250..255 so every digit is equally likely
  }
  return out;
}

export const PICTURES = [
  ['🐶', 'dog'], ['🐱', 'cat'], ['🦊', 'fox'], ['🐻', 'bear'], ['🐼', 'panda'], ['🐸', 'frog'], ['🐵', 'monkey'], ['🐔', 'chicken'],
  ['🐧', 'penguin'], ['🦆', 'duck'], ['🦉', 'owl'], ['🐝', 'bee'], ['🦋', 'butterfly'], ['🐌', 'snail'], ['🐢', 'turtle'], ['🐙', 'octopus'],
  ['🐳', 'whale'], ['🐘', 'elephant'], ['🦒', 'giraffe'], ['🌵', 'cactus'], ['🌲', 'tree'], ['🍄', 'mushroom'], ['🌻', 'sunflower'], ['🌙', 'moon'],
  ['⭐', 'star'], ['🔥', 'fire'], ['🌈', 'rainbow'], ['⛄', 'snowman'], ['🍎', 'apple'], ['🍌', 'banana'], ['🍇', 'grapes'], ['🍓', 'strawberry'],
  ['🍍', 'pineapple'], ['🥕', 'carrot'], ['🌽', 'corn'], ['🍞', 'bread'], ['🧀', 'cheese'], ['🍕', 'pizza'], ['🍩', 'donut'], ['🎂', 'cake'],
  ['☕', 'coffee'], ['⚽', 'football'], ['🏀', 'basketball'], ['🎲', 'die'], ['🎸', 'guitar'], ['🎺', 'trumpet'], ['🥁', 'drum'], ['🎨', 'paint'],
  ['🚲', 'bicycle'], ['🚗', 'car'], ['🚂', 'train'], ['🚀', 'rocket'], ['⛵', 'sailboat'], ['⚓', 'anchor'], ['🏠', 'house'], ['⏰', 'alarm clock'],
  ['💡', 'light bulb'], ['🔑', 'key'], ['🔨', 'hammer'], ['✂️', 'scissors'], ['☂️', 'umbrella'], ['🎁', 'gift'], ['🎈', 'balloon'], ['📌', 'pin'],
];

/** Four pictures (24 bits) that match only if both devices hold the same key. */
export function checkPictures([a, b, c]) {
  const bits = (a << 16) | (b << 8) | c;
  return [18, 12, 6, 0].map((s) => PICTURES[(bits >> s) & 63]);
}
