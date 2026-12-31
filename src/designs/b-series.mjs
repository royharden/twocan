
import { readFileSync, writeFileSync } from 'node:fs';
const versions = {
  b1: { name: 'Signal', label: '01 / SIGNAL', headline: 'Closer than<br> you think.', line: 'A private bridge between the devices already in your life.', theme: '#07151e', detail: 'Dark glass · luminous connections' },
  b2: { name: 'Postcard', label: '02 / POSTCARD', headline: 'From here.<br> To there.', line: 'A little less friction between the things you use every day.', theme: '#f8f3e8', detail: 'Warm paper · human-first transfer' },
  b3: { name: 'Dispatch', label: '03 / DISPATCH', headline: 'Send it.<br> Skip the detour.', line: 'Move a file or a thought across your screens without an account.', theme: '#172a59', detail: 'Bold blue · focused workspace' },
  b4: { name: 'Nova', label: '04 / NOVA', headline: 'Two screens.<br> One orbit.', line: 'One connection. Two screens. No sign-up in the way.', theme: '#171128', detail: 'Ultraviolet orbital exchange' },
  b5: { name: 'Pulse', label: '05 / PULSE', headline: 'Reach the<br> other side.', line: 'A direct local route when available. An encrypted relay when needed.', theme: '#071c1b', detail: 'Emerald radar and scanning light' },
  b6: { name: 'Switch', label: '06 / SWITCH', headline: 'Here. There.<br> Done.', line: 'Move whatever you need between the screens you already use.', theme: '#f1f4ff', detail: 'Kinetic cobalt modular design' },
};
const diagram = '<div class="b-diagram" aria-hidden="true"><svg viewBox="0 0 520 248" fill="none"><defs><pattern id="b-grid" width="22" height="22" patternUnits="userSpaceOnUse"><path d="M22 0H0V22" class="b-grid"/></pattern></defs><rect x="0" y="0" width="520" height="248" fill="url(#b-grid)"/><circle cx="260" cy="122" r="88" class="b-orbit"/><circle cx="260" cy="122" r="114" class="b-orbit outer"/><path d="M132 122 C190 64 330 180 388 122" class="b-wire-shadow"/><path d="M132 122 C190 64 330 180 388 122" class="b-wire"/><path d="M132 122 C190 64 330 180 388 122" class="b-packets"/><g class="b-device one"><rect x="52" y="67" width="124" height="94" rx="18"/><rect x="64" y="79" width="100" height="59" rx="9" class="screen"/><path d="M98 150h32" class="b-detail"/><path d="M88 101h52M88 113h32" class="b-detail"/><circle cx="145" cy="113" r="5" class="b-ok"/></g><g class="b-device two"><rect x="351" y="52" width="77" height="140" rx="17"/><rect x="360" y="65" width="59" height="104" rx="10" class="screen"/><path d="M380 60h20M382 181h15M374 102h31M374 114h20" class="b-detail"/><circle cx="399" cy="131" r="5" class="b-ok"/></g><g class="b-node"><circle cx="260" cy="122" r="27"/><path d="m247 122 9 9 16-18" class="b-detail"/></g><text x="114" y="184" class="b-svg-text" text-anchor="middle">THIS DEVICE</text><text x="390" y="213" class="b-svg-text" text-anchor="middle">OTHER DEVICE</text><text x="260" y="42" class="b-svg-text" text-anchor="middle">ILLUSTRATIVE CONNECTION</text></svg></div>';
const motionArt = {
  b4: '<div class="b-diagram b-nova-art" aria-hidden="true"><div class="nova-halo"></div><div class="nova-ring nova-r1"></div><div class="nova-ring nova-r2"></div><div class="nova-ring nova-r3"></div><div class="nova-device nova-left"><i></i><b>01</b><span>THIS DEVICE</span></div><div class="nova-device nova-right"><i></i><b>02</b><span>OTHER DEVICE</span></div><div class="nova-beam"></div><div class="nova-packet"><svg viewBox="0 0 30 30" fill="none"><rect x="7" y="4" width="16" height="22" rx="3"/><path d="M11 12h8m-8 5h8"/></svg></div><div class="nova-packet np2"><svg viewBox="0 0 30 30" fill="none"><rect x="5" y="7" width="20" height="16" rx="3"/><path d="m6 19 6-6 5 5 3-3 4 4"/></svg></div><div class="nova-core"><svg viewBox="0 0 40 40" fill="none"><rect x="10" y="17" width="20" height="15" rx="4"/><path d="M14 17v-4a6 6 0 0 1 12 0v4m-6 6v4"/></svg></div><span class="motion-caption">ILLUSTRATED EXCHANGE</span></div>',
  b5: '<div class="b-diagram b-pulse-art" aria-hidden="true"><div class="pulse-grid"></div><div class="pulse-radar"><div class="pulse-sweep"></div><div class="pulse-ring pr1"></div><div class="pulse-ring pr2"></div><div class="pulse-ring pr3"></div><div class="pulse-cross"></div><div class="pulse-dot pd-left"></div><div class="pulse-dot pd-right"></div><div class="pulse-dot pd-middle"></div><div class="pulse-wave pw1"></div><div class="pulse-wave pw2"></div></div><span class="pulse-tag pt-left">01 / THIS DEVICE</span><span class="pulse-tag pt-right">02 / OTHER DEVICE</span><span class="motion-caption">ILLUSTRATED ROUTE / NOT LIVE STATUS</span></div>',
  b6: '<div class="b-diagram b-switch-art" aria-hidden="true"><div class="switch-frame sf-left"><span>01 / FROM</span><div class="switch-paper"><i></i><i></i><i></i></div></div><div class="switch-frame sf-right"><span>02 / TO</span><div class="switch-paper"><i></i><i></i><i></i></div></div><div class="switch-track"><div class="switch-tile"><svg viewBox="0 0 40 40" fill="none"><path d="M7 20h26m-10-10 10 10-10 10"/></svg></div></div><span class="motion-caption">A LITTLE LESS BETWEEN YOU AND THERE.</span></div>',
};

export function writeBSeries(baseHtml) {
  for (const [id, v] of Object.entries(versions)) {
    const nav = Object.entries(versions).filter(([key])=>key!=='b2' || id==='b2').map(([key, a]) => '<a href="/'+key+'"'+(key===id?' aria-current="page"':'')+' aria-label="'+key.toUpperCase()+' '+a.name+'">'+key.toUpperCase()+' <span>'+a.name+'</span></a>').join('');
    const header = '<div class="b-preview"><span class="b-preview-label">DESIGN STUDY</span><nav aria-label="Design versions">'+nav+'</nav><a class="b-original" href="/original">Original</a></div>';
    const hero = '<div class="b-hero"><div class="b-intro"><p class="b-kicker">'+v.label+' <span> / TWO DEVICES, ONE CONNECTION</span></p><h1>'+v.headline+'</h1><p class="b-tagline">'+v.line+'</p><div class="b-guide"><span class="b-step">01</span><p class="lead">Open <strong id="address"></strong> on both devices. Use the code from either one to connect. Then both can send and receive.</p></div></div>'+(motionArt[id] || diagram)+'</div>';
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
