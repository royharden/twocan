# Twocan

Pass text and files between two devices. Open the same page on both. Each one shows a QR code and
six digits, with a box for the other one's digits. Scan or type the code from either device, and
both can then send and receive.

Live at https://twocan-production.up.railway.app

When the devices are on the same network, what you send goes straight from one to the other.
When they can't reach each other, it goes through the server, still encrypted, and the page
says so. Tick **Only send over the local network** to rule the server out for content.

## A1 homepage and design previews

The [homepage](https://2cansend.com/) uses A1: two tin cans in 3D, drawn with hand-written WebGL.
The previous simple homepage remains at [/original](https://2cansend.com/original). The same app,
with the same pairing and encryption, is available in all designs:

- [/a1](https://2cansend.com/a1): the same visual design as the homepage
- [/a2](https://2cansend.com/a2): a two-ink poster, printed live in dots
- [/a3](https://2cansend.com/a3): one piece of string that spells the code, then connects the cans

Each lives in its own folder, such as `src/a1`, and only decides how things look. `src/app.js` holds
the behaviour they share, so a device on one design can connect to a device on any other. To add
one, copy a folder to `src/a4` and build. B-series previews still use the original layout as their
base. The fonts are under the SIL Open Font License.

## How it works

1. The page asks the server for a room. The server picks the first two digits of the code.
   The browser makes up the last four, and a separate 128-bit key for the QR code, and tells
   the server neither. (The key sits after the `#` in the QR link, which browsers don't send.)
2. The other device uses that code and gives up its own. Both run CPace, a password-authenticated
   key exchange, over those last four digits or over the QR key. They end up with the same strong
   key only if they started from the same code. A wrong guess spends the code. If both people type
   each other's codes at once, the first to arrive wins and they still connect.
3. The browsers try to connect directly with WebRTC, using no STUN or TURN server. Only
   addresses on a local network are offered or accepted, and the page reads back the path the
   browser chose before it says "local".
4. Everything is encrypted with ChaCha20-Poly1305 on either path. If there is no direct path
   after eight seconds, the sealed pieces go through the server.

A code lasts two minutes and works once.

## What this protects, and what it doesn't

**The server can't read what you send.** It sees encrypted frames, or nothing when the path is
local. It doesn't store or log content, file names or codes.

**The server can't quietly sit in the middle.** Swapping keys means guessing: one try in 10,000
for a typed code, and practically none for a QR code. A failed try shows up as a failed pairing.
The four pictures under **Check this connection** match only if both ends hold the same key.

**You do have to trust whoever controls the page.** The encryption code is delivered by the
server each time you open the page. Someone who controls the server, the hosting account or this
repository could change that code to leak what you send. No website can protect you from that. Run
your own copy and that someone is you.

**The server does learn** that two addresses paired, when, and about how much went through it.
The hosting company can see the same.

**Someone who can see your screen** can use the code or QR before you do. You would notice,
because your own device then couldn't join.

**"Local" can include a VPN.** A VPN that gives both devices private addresses looks like a
local network to a browser.

The encryption uses the widely used `@noble` libraries, and the CPace code matches the draft
standard's published test vectors. Nobody independent has audited how it is put together here.

## Limits

- Pairing needs the server, so the hosted copy needs internet to pair even when the transfer is
  local. Once connected locally, it keeps working if the internet drops.
- Through the server: 100 MB per file and 500 MB per pairing. Locally: 2 GB per file, but a file is
  held in memory until you save it, so very large ones depend on the device.
- Guest Wi-Fi and some office networks stop devices from talking to each other. Then it uses the
  server.
- Rooms live in the server's memory, so run one copy of it. A restart ends pairings that go
  through the server.
- **Download all** saves each file separately, and leaves out the ones already downloaded. The browser
  may ask once to allow several downloads. A page can't see whether a download went through, so every
  file can be saved again while it is listed. iPhones and iPads don't take a run of downloads from
  one tap, so there the button saves the next file each time.
- Received text clears after 2 minutes and files after 10, unless you press Keep.

## Run it on your own network, with no internet

```sh
npm ci
npm run build
npm start
```

It prints an address such as `http://192.168.1.20:3000`. Open that on both devices. The page
itself then comes from your own computer, so nothing needs the internet. This is plain http:
content is still encrypted, but someone already tampering with your network could alter the page.

## Settings

| Variable | Meaning |
| --- | --- |
| `PORT` | Port to listen on. Default 3000. |
| `TRUST_PROXY` | Set to `1` behind a proxy that sets `X-Real-IP`. Railway is detected by itself. |
| `CODE_TTL_MS` | How long a code lasts. Default 120000. |

## Tests

```sh
npm test                                   # encryption, address filtering, server rules
npx playwright install chromium
npm run e2e                                # two separate browsers using the real pages
BASE_URL=https://… node test/e2e.mjs       # the same against a deployed copy
PAGE=/a1 npm run e2e                       # the same on another design
```
