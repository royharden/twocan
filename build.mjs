import { build } from 'esbuild';
import { cpSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { basename } from 'node:path';
import { writeBSeries } from './src/designs/b-series.mjs';

rmSync('dist', { recursive: true, force: true });
mkdirSync('dist');

// Preserve the original page and B-series base; A1 is the canonical homepage.
// Each design still shares src/app.js. The root is emitted from the same A1 assets.
const pages = [
  { name: 'original', html: 'src/index.html', js: ['main', 'src/main.js'], css: ['style', 'src/style.css'] },
  ...readdirSync('src').filter((f) => /^a\d+$/.test(f)).map((v) => (
    { name: v, html: `src/${v}/index.html`, js: [v, `src/${v}/look.js`], css: [v, `src/${v}/style.css`] }
  )),
];

const { metafile } = await build({
  entryPoints: pages.flatMap((p) => [p.js, p.css]).map(([out, file]) => ({ in: file, out })),
  bundle: true,
  minify: true,
  format: 'esm',
  target: ['es2022', 'safari16'],
  outdir: 'dist',
  entryNames: '[name]-[hash]',
  assetNames: '[name]-[hash]',
  loader: { '.woff2': 'file' },
  legalComments: 'linked',
  metafile: true,
});

// Each output says which source file it was built from.
const built = Object.entries(metafile.outputs);
const from = (source) => basename(built.find(([, o]) => o.entryPoint === source)[0]);
const serverSees = readFileSync('src/server-sees.html', 'utf8').trim();
for (const p of pages) {
  const html = readFileSync(p.html, 'utf8')
    .replace('%JS%', from(p.js[1]))
    .replace('%CSS%', from(p.css[1]))
    .replace('%SERVER_SEES%', serverSees);
  if (p.name === 'original') {
    writeBSeries(html); // /b1 to /b6 still use the original page, not A1's structure
    writeFileSync('dist/original.html', html.replace('id="again" href="/"', 'id="again" href="/original"'));
  } else {
    writeFileSync(`dist/${p.name}.html`, html);
    if (p.name === 'a1') {
      // Pairing QR links use location.pathname; reconnect should stay on the entry route too.
      writeFileSync('dist/index.html', html.replace('id="again" href="/a1"', 'id="again" href="/"'));
    }
  }
}

cpSync('src/icon.svg', 'dist/icon.svg');
writeFileSync('dist/robots.txt', 'User-agent: *\nDisallow: /\n');

// The fonts are under the SIL Open Font License, which asks for its text to travel with them.
const fonts = Object.keys(JSON.parse(readFileSync('package.json', 'utf8')).devDependencies).filter((d) => d.startsWith('@fontsource'));
writeFileSync('dist/font-licences.txt', fonts.map((f) => `${f}\n\n${readFileSync(`node_modules/${f}/LICENSE`, 'utf8').trim()}\n`).join('\n\n'));
