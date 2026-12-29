import { build } from 'esbuild';
import { cpSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { basename } from 'node:path';
import { writeBSeries } from './src/designs/b-series.mjs';

rmSync('dist', { recursive: true, force: true });
mkdirSync('dist');

// The main page, then one page for each folder src/a1, src/a2 and so on. They all share src/app.js.
const pages = [
  { name: 'index', html: 'src/index.html', js: ['main', 'src/main.js'], css: ['style', 'src/style.css'] },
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
  writeFileSync(`dist/${p.name}.html`, html);
  if (p.name === 'index') writeBSeries(html); // /b1 to /b6 are the main page with another skin
}

cpSync('src/icon.svg', 'dist/icon.svg');
writeFileSync('dist/robots.txt', 'User-agent: *\nDisallow: /\n');

// The fonts are under the SIL Open Font License, which asks for its text to travel with them.
const fonts = Object.keys(JSON.parse(readFileSync('package.json', 'utf8')).devDependencies).filter((d) => d.startsWith('@fontsource'));
writeFileSync('dist/font-licences.txt', fonts.map((f) => `${f}\n\n${readFileSync(`node_modules/${f}/LICENSE`, 'utf8').trim()}\n`).join('\n\n'));
