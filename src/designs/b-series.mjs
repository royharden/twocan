
import { readFileSync, writeFileSync } from 'node:fs';
const versions = {
  b1: { name: 'Signal', label: '01 / SIGNAL', headline: 'Closer than<br>you think.', line: 'A private bridge between the devices already in your life.', theme: '#07151e', detail: 'Dark glass · luminous connections' },
  b2: { name: 'Postcard', label: '02 / POSTCARD', headline: 'From here.<br>To there.', line: 'A little less friction between the things you use every day.', theme: '#f8f3e8', detail: 'Warm paper · human-first transfer' },
  b3: { name: 'Dispatch', label: '03 / DISPATCH', headline: 'Send it.<br>Skip the detour.', line: 'Move a file or a thought across your screens without an account.', theme: '#172a59', detail: 'Bold blue · focused workspace' },
};
const diagram = '<div class="b-diagram" aria-hidden="true"><svg viewBox="0 0 520 248" fill="none"><defs><pattern id="b-grid" width="22" height="22" patternUnits="userSpaceOnUse"><path d="M22 0H0V22" class="b-grid"/></pattern></defs><rect x="0" y="0" width="520" height="248" fill="url(#b-grid)"/><circle cx="260" cy="122" r="88" class="b-orbit"/><circle cx="260" cy="122" r="114" class="b-orbit outer"/><path d="M132 122 C190 64 330 180 388 122" class="b-wire-shadow"/><path d="M132 122 C190 64 330 180 388 122" class="b-wire"/><path d="M132 122 C190 64 330 180 388 122" class="b-packets"/><g class="b-device one"><rect x="52" y="67" width="124" height="94" rx="18"/><rect x="64" y="79" width="100" height="59" rx="9" class="screen"/><path d="M98 150h32" class="b-detail"/><path d="M88 101h52M88 113h32" class="b-detail"/><circle cx="145" cy="113" r="5" class="b-ok"/></g><g class="b-device two"><rect x="351" y="52" width="77" height="140" rx="17"/><rect x="360" y="65" width="59" height="104" rx="10" class="screen"/><path d="M380 60h20M382 181h15M374 102h31M374 114h20" class="b-detail"/><circle cx="399" cy="131" r="5" class="b-ok"/></g><g class="b-node"><circle cx="260" cy="122" r="27"/><path d="m247 122 9 9 16-18" class="b-detail"/></g><text x="114" y="184" class="b-svg-text" text-anchor="middle">THIS DEVICE</text><text x="390" y="213" class="b-svg-text" text-anchor="middle">OTHER DEVICE</text><text x="260" y="42" class="b-svg-text" text-anchor="middle">ILLUSTRATIVE CONNECTION</text></svg></div>';
export function writeBSeries(baseHtml) {
  for (const [id, v] of Object.entries(versions)) {
    const nav = Object.entries(versions).map(([key, a]) => '<a href="/'+key+'"'+(key===id?' aria-current="page"':'')+'>'+key.toUpperCase()+' <span>'+a.name+'</span></a>').join('');
    const header = '<div class="b-preview"><span class="b-preview-label">DESIGN STUDY</span><nav aria-label="Design versions">'+nav+'</nav><a class="b-original" href="/">Original</a></div>';
    const hero = '<div class="b-hero"><div class="b-intro"><p class="b-kicker">'+v.label+' <span> / TWO DEVICES, ONE CONNECTION</span></p><h1>'+v.headline+'</h1><p class="b-tagline">'+v.line+'</p><div class="b-guide"><span class="b-step">01</span><p class="lead">Open <strong id="address"></strong> on both devices. Use the code from either one to connect. Then both can send and receive.</p></div></div>'+diagram+'</div>';
    const trust = '<aside class="b-trust" aria-label="How Twocan works"><div><span class="b-trust-icon" aria-hidden="true">01</span><strong>One-time codes</strong><small>Scan a QR or type six digits.</small></div><div><span class="b-trust-icon" aria-hidden="true">02</span><strong>Browser encryption</strong><small>Text and files are encrypted here.</small></div><div><span class="b-trust-icon" aria-hidden="true">03</span><strong>Direct when possible</strong><small>The app tells you which route it uses.</small></div></aside>';
    const safePrivacy = '<p>When a direct local route is available, transfers can go between devices. Otherwise they pass through the server while encrypted, and the page tells you which route it uses.</p>';
    let html=baseHtml
      .replace('<title>Twocan</title>', '<title>Twocan / '+v.name+'</title>')
      .replace('</head>','<meta name="theme-color" content="'+v.theme+'"><link rel="stylesheet" href="/b-series.css"></head>')
      .replace('<body>', '<body class="b-series '+id+'">')
      .replace('</header>',header+'</header>')
      .replace('class="mark" href="/"','class="mark" href="/'+id+'"')
      .replace(/<h1>Connect two devices<\/h1>\s*<p class="lead">[\s\S]*?<\/p>/,hero)
      .replace(/<h2>This device.s code<\/h2>/,'<span class="b-card-label">01 / SHARE</span><h2>This device’s code</h2>')
      .replace('<h2><label for="code-input">','<span class="b-card-label">02 / JOIN</span><h2><label for="code-input">')
      .replace('<details class="plain">',trust+'<details class="plain">')
      .replace(/<p>When both devices are on the same network,[\s\S]*?<\/p>/,safePrivacy)
      .replace('id="again" href="/"','id="again" href="/'+id+'"');
    if (!html.includes('id="address"') || !html.includes('b-hero') || !html.includes('b-series '+id)) throw new Error('B-series home markup changed; review template before building');
    writeFileSync('dist/'+id+'.html',html);
  }
  writeFileSync('dist/b-series.css',readFileSync('src/designs/b-series.css'));
}
