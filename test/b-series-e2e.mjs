import assert from 'node:assert/strict';
import { readFileSync, mkdirSync } from 'node:fs';
import { chromium } from 'playwright';
import { start } from '../server/index.mjs';
const remote = process.env.BASE_URL?.replace(/\/$/, '');
const app = remote ? null : await start({port:0, joinsPerMinute:100});
const base=remote || 'http://localhost:'+app.port;
const browser=await chromium.launch({channel:'msedge',headless:true});
const errors=[];
const newPage=async (width,height,mobile=false)=>{
  const c=await browser.newContext({viewport:{width,height},isMobile:mobile,hasTouch:mobile,acceptDownloads:true});
  const p=await c.newPage();p.on('pageerror',e=>errors.push(e.message));return p;
};
const waitCode=async p=>{await p.waitForFunction(()=>/^\d{6}$/.test(document.querySelector('#code').textContent) && !!document.querySelector('#qr svg'));return (await p.locator('#code').textContent()).trim()};
const shotRoot=process.env.SHOTS;
if(shotRoot)mkdirSync(shotRoot,{recursive:true});
try{
  for (const id of (process.env.DESIGNS || 'b1,b2,b3,b4,b5,b6').split(',')){
    const desktop=await newPage(1440,900);
    const mobile=await newPage(390,844,true);
    const r=await desktop.goto(base+'/'+id);
    assert.equal(r.status(),200);
    await desktop.waitForSelector('#home:not([hidden])');
    const code=await waitCode(desktop);
    await mobile.goto(base+'/'+id);
    await waitCode(mobile);
    for(const page of [desktop,mobile]){
      assert.ok(await page.locator('body.'+id).count());
      assert.ok(await page.locator('#code-input').isVisible());
      assert.ok(await page.locator('#qr svg').isVisible());
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
      assert.ok(await page.evaluate(()=>document.querySelector('#qr').getBoundingClientRect().bottom<=innerHeight),id+' QR below fold');
      assert.ok(await page.locator('.b-hero h1').isVisible());
      assert.equal(await page.locator('.b-preview nav a').count(),id==='b2'?6:5);
      if (['b4','b5','b6'].includes(id)) {
        assert.ok(await page.locator('.b-hero .b-diagram').isVisible());
        const anim = await page.locator('.b-hero .b-diagram').evaluate(el=>el.getAnimations({subtree:true}).some(a=>a.playState==='running'));
        assert.ok(anim, id+' signature motion is running');
      }
      await page.locator('#home details.plain summary').click();
      assert.ok(await page.getByText('The server does see that two devices paired', {exact:false}).isVisible());
      await page.locator('#home details.plain summary').click();
    }
    if(shotRoot){
      // Visual QA copies use invented digits rather than recording a real pairing code or QR.
      await desktop.locator('#code').evaluate(e=>{e.children[0].textContent='123';e.children[1].textContent='456'});
      await desktop.locator('#qr svg').evaluate(e=>e.style.visibility='hidden');
      await desktop.screenshot({path:shotRoot+'/'+id+'-desktop.png',fullPage:true});
      await mobile.locator('#code').evaluate(e=>{e.children[0].textContent='123';e.children[1].textContent='456'});
      await mobile.locator('#qr svg').evaluate(e=>e.style.visibility='hidden');
      await mobile.screenshot({path:shotRoot+'/'+id+'-mobile.png',fullPage:true});
      // Keep real in-memory code available for functional test; no logging.
    }
    await mobile.locator('#code-input').fill(code);
    await Promise.all([desktop.waitForSelector('#paired:not([hidden])'),mobile.waitForSelector('#paired:not([hidden])')]);
    await desktop.waitForFunction(()=>document.querySelector('#line').dataset.path!=='checking');
    assert.equal(await desktop.locator('#pictures').textContent(),await mobile.locator('#pictures').textContent());
    await desktop.locator('#text').fill('fixture text from preview');
    await desktop.locator('#send').click();
    await mobile.locator('#feed li.in',{hasText:'fixture text from preview'}).waitFor();
    await desktop.locator('#feed li.out',{hasText:'Delivered'}).waitFor();
    await mobile.locator('#files').setInputFiles({name:'fixture.txt',mimeType:'text/plain',buffer:Buffer.from('fixture bytes')});
    const got=desktop.locator('#feed li.in',{hasText:'fixture.txt'});
    await got.getByText('Save file').waitFor();
    const [dl]=await Promise.all([desktop.waitForEvent('download'),got.getByText('Save file').click()]);
    assert.equal(readFileSync(await dl.path(),'utf8'),'fixture bytes');
    await mobile.locator('#leave').click();
    await desktop.waitForSelector('#ended:not([hidden])');
    assert.equal(await desktop.locator('#again').getAttribute('href'),'/'+id);
    await desktop.close();await mobile.close();
    console.log('PASS '+id+' desktop/mobile, six-digit pair, matched verification pictures, text and file transfer, disconnect');
  }
  const reduced=await browser.newContext({reducedMotion:'reduce',viewport:{width:390,height:844}});
  const rp=await reduced.newPage();
  for(const id of ['b4','b5','b6']) {
    await rp.goto(base+'/'+id);
    await waitCode(rp);
    assert.equal(await rp.locator('.b-diagram').evaluate(el=>el.getAnimations({subtree:true}).length),0);
    assert.ok(await rp.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  }
  await reduced.close();
  const original=await newPage(1280,860);await original.goto(base+'/original');assert.equal(await original.locator('body.b-series').count(),0);assert.equal(await original.locator('header.top').count(),1);await original.close();
  assert.deepEqual(errors,[]);
  console.log('PASS previous homepage remains available at /original');
} finally {await browser.close();if(app)await app.close()}
