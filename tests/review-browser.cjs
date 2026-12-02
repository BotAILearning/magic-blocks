// Run against the built UGOS frontend, not a mockup. Optional: PLAYWRIGHT_CORE, CHROME_EXE.
const { chromium } = require(process.env.PLAYWRIGHT_CORE || '../build/browser/node_modules/playwright-core');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const http = require('node:http');
const {createHash} = require('node:crypto');
const root = path.resolve(__dirname, '..');
const dist = path.resolve(process.env.REVIEW_WWW || path.join(root, 'inner/dist'));
const metadata = require(path.join(dist, 'version.json'));
const publicChecks = require(path.join(root,'evidence','public-pages-'+metadata.fullVersion.slice(1)+'.json'));
const policyOnline=publicChecks.find(check=>check.url.endsWith('/privacy.html'))?.verified===true;
const prefix = '/apps/' + metadata.id + '/';
const results = [];
const resources = {};
const types = {'.html':'text/html; charset=utf-8', '.js':'text/javascript; charset=utf-8', '.css':'text/css', '.json':'application/json', '.svg':'image/svg+xml'};
const server = http.createServer(async (req, res) => {
  try {
    const route = new URL(req.url,'http://localhost').pathname;
    if (route === '/frame') return res.writeHead(200, {'Content-Type':types['.html']}).end(
      `<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><iframe name="magic-blocks-test" title="Game" style="position:fixed;inset:0;width:100%;height:100%;border:0" src="${prefix}index.html"></iframe>`);
    const icon = route === '/brand.svg';
    if (!icon && !route.startsWith(prefix)) return res.writeHead(404).end();
    const name = icon ? 'brand.svg' : route.slice(prefix.length);
    const file = icon ? path.join(root,'artwork/icon.svg') : path.resolve(dist,name);
    if (!icon && !file.startsWith(dist + path.sep)) return res.writeHead(404).end();
    const data = await fs.readFile(file);
    if (!icon) resources[name] = createHash('sha256').update(data).digest('hex');
    res.writeHead(200,{'Content-Type':types[path.extname(file)]}).end(data);
  } catch { res.writeHead(404).end(); }
});

async function snapshot(app) {
  return app.locator('#board').evaluate(() => JSON.parse(localStorage.getItem('nightblocks.v1.match')));
}

async function playSeveral(page, app, touch) {
  // Play through real keyboard/touch events; this just decides where to place each piece.
  const action = (key, name) => touch ? app.locator(`[data-act=${name}]`).tap() : page.keyboard.press(key);
  for (let i = 0; i < 14; i++) {
    const plan = await app.locator('#board').evaluate(() => {
      const current = JSON.parse(localStorage.getItem('nightblocks.v1.match'));
      let plan;
      for(let rot=0;rot<4;rot++) for(let x=-2;x<14;x++) {
        const sim = BlockGame.restore(current);
        for(let n=0;n<rot;n++) sim.rotate();
        while(sim.active.x!==x && sim.move(Math.sign(x-sim.active.x))) {}
        if(sim.active.x!==x) continue;
        const dx = x - (()=>{ const u=BlockGame.restore(current); for(let j=0;j<rot;j++)u.rotate(); return u.active.x; })();
        sim.hardDrop();
        const heights = Array.from({length:14},(_,col)=>{ const y=sim.board.findIndex(row=>row[col]); return y<0 ? 0 : 21-y; });
        let holes=0, height=0, uneven=0;
        for(let col=0;col<14;col++) {
          let found=false;
          for(let y=0;y<21;y++) { if(sim.board[y][col]) { if(!found)height+=21-y; found=true; } else if(found) holes++; }
          if(col) uneven += Math.abs(heights[col]-heights[col-1]);
        }
        const rank = 15 * (sim.lines-current.lines) - 3*holes - .55*height - .25*uneven - .025*(rot+Math.abs(dx));
        if(!plan || rank>plan.rank) plan={rank,rot,dx};
      }
      return plan;
    });
    for(let j=0;j<plan.rot;j++) await action('ArrowUp','turn');
    for(let j=0;j<Math.abs(plan.dx);j++) await action(plan.dx<0?'ArrowLeft':'ArrowRight',plan.dx<0?'left':'right');
    await action('Space','drop');
  }
}

(async () => {
  let browser, temp;
  const review = path.join(root, 'release', `review-${metadata.fullVersion.slice(1)}`);
  await fs.mkdir(path.join(root, 'evidence'), {recursive:true});
  const mkdir = name => fs.mkdir(path.join(review,name),{recursive:true});
  try {
    await Promise.all(['03-PC-Web','04-移动端','05-图标'].map(mkdir));
    await new Promise(resolve => server.listen(0,'127.0.0.1',resolve));
    const url = `http://127.0.0.1:${server.address().port}`;
    temp=await fs.mkdtemp(path.join(root,'evidence','chromium-'));
    process.env.TMP=process.env.TEMP=temp;
    browser = await chromium.launch({headless:true,artifactsDir:temp, executablePath:process.env.CHROME_EXE || 'C:/Program Files/Google/Chrome/Application/chrome.exe'});
    await fs.copyFile(path.join(root,'package/rootfs_common/icon.png'),path.join(review,'05-图标/魔法方块-256.png'));
    for (const [id, width,height,touch,dpr,locale,imageDir,embedded] of [
      ['desktop',1236,824,false,1.5,'zh-CN','03-PC-Web',true],
      ['mobile',375,812,true,3,'zh-CN','04-移动端',false],
      ['desktop-short',900,560,false,1,'zh-CN',null,true],
      ['mobile-small',320,568,true,1,'zh-CN',null,false],
      ['mobile-landscape',667,375,true,1,'zh-CN',null,false],
      ['english',1024,768,false,1,'en-US',null,true],
      ['english-fallback',1000,700,false,1,'de-DE',null,true],
    ]) {
      const context = await browser.newContext({viewport:{width,height},hasTouch:touch,isMobile:touch,deviceScaleFactor:dpr,locale});
      try {
        const page = await context.newPage(), errors=[], requests=[], remoteFrames=[];
        page.on('pageerror',e=>errors.push(e.message));
        page.on('response',r=>{if(r.url().startsWith(url+'/') && r.status()>=400)errors.push(r.status()+' '+r.url());});
        page.on('request',r=>{
          requests.push(r.url());
          if(!r.url().startsWith(url+'/')) remoteFrames.push({url:r.url(),frame:r.frame().url(),navigation:r.isNavigationRequest()});
        });
        await page.goto(url+(embedded?'/frame':prefix+'index.html'));
        const app = embedded ? page.frameLocator('iframe') : page;
        const play = app.locator('#play');
        await play.waitFor();
        const lang = await app.locator('html').getAttribute('lang');
        assert.equal(lang, locale==='zh-CN'?'zh-CN':'en-US');
        assert.match(await app.locator('body').innerText(),locale==='zh-CN'?/魔法方块/:/Magic Blocks/);
        assert.equal(await app.locator('[data-i18n=tagline]').textContent(), locale==='zh-CN'?'落块益智游戏':'A falling-block puzzle');
        assert.equal(await app.locator('#ribbon').textContent(),locale==='zh-CN'?'经典挑战':'Classic Challenge');
        const notice = app.locator('#first-notice');
        await notice.waitFor();
        assert.match(await notice.innerText(),locale==='zh-CN'?/保存在本机/:/stay on this device/i);
        assert(await notice.locator('#play').isVisible());
        const noticeBounds=await notice.boundingBox();
        assert(noticeBounds.x>=0&&noticeBounds.y>=0&&noticeBounds.x+noticeBounds.width<=width+1&&noticeBounds.y+noticeBounds.height<=height+1);
        const policyUrl='https://botailearning.github.io/magic-blocks/privacy.html',noticeLinks=[];
        async function openPolicy(selector, performClick) {
          const external=app.locator('#policy-external'),frame=app.locator('#policy-document');
          assert.equal(await external.getAttribute('href'),policyUrl);
          if(performClick){
            const requested=context.waitForEvent('request',req=>req.isNavigationRequest()&&req.url()===policyUrl);
            const initial=requests.length;
            await app.locator(selector).click();
            await requested;
            assert(await app.locator('#privacy-panel').isVisible());
            assert.equal(await frame.getAttribute('src'),policyUrl);
            if(policyOnline){
              const title=app.frameLocator('#policy-document').locator('h1:visible');
              await title.waitFor();
              assert.equal(await title.innerText(),locale==='zh-CN'?'魔法方块隐私政策':'Magic Blocks Privacy Policy');
            }
            await app.locator('#privacy-close').click();
            assert.equal(await app.locator('#privacy-panel').isVisible(),false);
            assert(requests.slice(initial).includes(policyUrl),'user-initiated policy request');
          }
          noticeLinks.push({selector,url:policyUrl,clicked:performClick,verifiedLiveHeading:performClick&&policyOnline});
        }
        assert.equal(await app.locator('#policy-document').getAttribute('src'),null);
        assert(requests.every(r=>r.startsWith(url+'/')),JSON.stringify(requests));
        await openPolicy('#notice-policy',id==='desktop'||id==='mobile'||id==='english');
        await page.bringToFront();
        await notice.locator('#play').focus();
        await page.keyboard.press('Escape');
        await notice.waitFor({state:'hidden'});
        const firstNotice=true;
        if(imageDir) await page.screenshot({path:path.join(review,imageDir,'01-游戏首页.png'),animations:'disabled'});
        await play.click();
        if(embedded){
          const telemetry=await app.locator('html').evaluate(()=>window.CloudWindow_?.userActionReporter?.started);
          assert.equal(telemetry,false,'named window SDK action reporter status');
        }
        if(id==='desktop-short')await context.setOffline(true);
        const before = await snapshot(app);
        if (touch) await app.locator('[data-act=left]').tap(); else await page.keyboard.press('ArrowLeft');
        assert.equal((await snapshot(app)).active.x,before.active.x-1);
        if (touch) await app.locator('#reserve').tap(); else await page.keyboard.press('c');
        assert.equal((await snapshot(app)).held,before.active.type);
        if(imageDir) await playSeveral(page,app,touch); else if(touch) await app.locator('[data-act=drop]').tap(); else await page.keyboard.press('Space');
        let state = await snapshot(app);
        assert(state.score > 0 && !state.over && state.board.flat().some(Boolean));
        const size=await app.locator('#field').evaluate(el=>{const r=el.getBoundingClientRect();return {width:r.width,height:r.height,bottom:r.bottom,scroll:document.documentElement.scrollWidth,scrollHeight:document.documentElement.scrollHeight,view:innerWidth,viewHeight:innerHeight};});
        assert(Math.abs(size.width/size.height-14/21)<0.005); assert(size.scroll<=size.view+1); assert(size.scrollHeight<=size.viewHeight+1,JSON.stringify(size));
        if(imageDir) await page.screenshot({path:path.join(review,imageDir,'02-对局实况.png'),animations:'disabled'});
        if(id==='mobile-small')await page.screenshot({path:path.join(root,'evidence','mobile-small-active-'+metadata.fullVersion+'.png')});
        if(touch) await app.locator('#pause').tap(); else await page.keyboard.press('p');
        assert.match(await app.locator('#headline').innerText(),locale==='zh-CN'?/暂停/:/Paused/i);
        assert.equal(await app.locator('#ribbon').textContent(),locale==='zh-CN'?'中场休息':'Take a Break');
        state = await snapshot(app);
        if(id==='desktop-short')await context.setOffline(false);
        await page.reload();
        await play.waitFor();
        assert.equal(await notice.isVisible(),false);
        await openPolicy('#privacy',id==='desktop'||id==='mobile');
        assert.deepEqual(await snapshot(app),state);
        await play.click();
        assert.equal(await app.locator('#overlay').isVisible(),false);
        assert.equal(Number((await app.locator('#best').innerText()).replace(/[^0-9]/g,'')),state.score);
        if(id==='desktop'||id==='mobile'){
          await openPolicy('#privacy',true);
          assert.match(await app.locator('#headline').innerText(),/暂停/);
          await play.click();
        }
        const restart=app.locator('#restart');
        assert.equal(await restart.innerText(),locale==='zh-CN'?'重开一局':'Restart');
        assert.equal(await restart.getAttribute('aria-keyshortcuts'),'R');
        const restartBounds=await restart.boundingBox();
        assert(restartBounds.x>=0&&restartBounds.y>=0&&restartBounds.x+restartBounds.width<=width+1&&restartBounds.y+restartBounds.height<=height+1);
        const restartIsClickable=await restart.evaluate(button=>{
          const rect=button.getBoundingClientRect();
          return button.contains(document.elementFromPoint(rect.left+rect.width/2,rect.top+rect.height/2));
        });
        assert(restartIsClickable);
        const restartTextFits=await restart.evaluate(button=>{
          const range=document.createRange();range.selectNodeContents(button);
          const rect=button.getBoundingClientRect(),text=range.getBoundingClientRect();
          return range.getClientRects().length===1&&text.left>=rect.left&&text.right<=rect.right;
        });
        assert(restartTextFits,'Restart text clipped or wrapping at '+width);
        const headerGap=await app.locator('.tools').evaluate(tools=>{
          const wordmark=document.querySelector('.wordmark').getBoundingClientRect();
          return tools.getBoundingClientRect().left-wordmark.right;
        });
        assert(headerGap>=0,'Overlapping title and controls at '+width);
        const bestScore=state.score;
        const settings=()=>app.locator('#board').evaluate(()=>['best','sound','privacyNotice'].map(k=>localStorage.getItem('nightblocks.v1.'+k)));
        await app.locator('#sound').click();
        const preferences=await settings();
        async function verifyRestart(phase){
          if(phase==='paused') {
            if(touch)await app.locator('#pause').tap(); else await page.keyboard.press('p');
            assert(await app.locator('#overlay').isVisible());
          }
          if(touch) await restart.tap();
          else if((id==='desktop')===(phase==='playing')) await page.keyboard.press('r');
          else await restart.click();
          assert.equal(await app.locator('#overlay').isVisible(),false);
          const fresh=await snapshot(app);
          assert.equal(fresh.score,0); assert.equal(fresh.lines,0); assert.equal(fresh.held,null);
          assert.equal(fresh.canHold,true); assert.equal(fresh.over,false);
          assert.equal(fresh.board.flat().some(Boolean),false);
          assert.equal(await app.locator('#level').innerText(),'01');
          assert.equal(Number((await app.locator('#best').innerText()).replace(/[^0-9]/g,'')),bestScore);
          assert.deepEqual(await settings(),preferences);
        }
        await verifyRestart('playing');
        if(touch)await app.locator('[data-act=soft]').tap(); else await page.keyboard.press('ArrowDown');
        assert((await snapshot(app)).score>0);
        await verifyRestart('paused');
        if(touch)await app.locator('[data-act=left]').tap(); else await page.keyboard.press('ArrowLeft');
        const restarted=await snapshot(app);
        await page.reload();
        await play.waitFor();
        assert.deepEqual(await snapshot(app),restarted);
        assert.deepEqual(await settings(),preferences);
        await play.click();
        assert.equal(await app.locator('#overlay').isVisible(),false);
        assert.deepEqual(errors,[]);
        assert(remoteFrames.every(r=>r.navigation?r.url===policyUrl:r.frame===policyUrl),JSON.stringify(remoteFrames));
        results.push({id,width,height,touch,dpr,locale,lang,embedded,score:state.score,lines:state.lines,board:size,firstNotice,reopenedNotice:true,noticeLinks,remoteFrames,resumed:true,restartedWhilePlaying:true,restartedWhilePaused:true,restartedMatchRestored:true,bestScoreRetained:bestScore,restartButton:{bounds:restartBounds,labelFits:restartTextFits,headerGap},errors});
      } finally { await context.close(); }
    }
    const output={version:metadata.fullVersion,packageUnderTest:process.env.REVIEW_UPK||null,browser:browser.version(),environment:'Local HTTP Chromium, direct and UGOS-style iframe; no physical devices',results,resources};
    await fs.writeFile(path.join(root,'evidence',`inner-${metadata.fullVersion}.json`),JSON.stringify(output,null,2));
    console.log(JSON.stringify(output));
  } finally { await browser?.close(); server.close(); server.closeAllConnections(); if(temp)await fs.rm(temp,{recursive:true,force:true}); }
})().catch(e=>{ console.error(e); process.exitCode=1; });
