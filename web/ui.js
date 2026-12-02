'use strict';
const el = id => document.getElementById(id);
const locale = /^zh(?:-|$)/i.test(navigator.language || navigator.languages?.[0] || '') ? 'zh-CN' : 'en-US';
const strings = {
  'zh-CN': {
    brand:'魔法方块', tagline:'落块益智游戏', stats:'本局统计', gameArea:'游戏区', board:'魔法方块棋盘', sidebar:'方块预览与操作',
    score:'得分', level:'等级', lines:'消行', best:'最高分', next:'下一个', hold:'暂存', holdBlock:'暂存方块', keyboard:'键盘操作', touch:'触屏操作',
    move:'平移', left:'左移', right:'右移', rotate:'旋转', soft:'软降', drop:'直落', space:'空格', pauseShort:'暂停',
    soundOn:'开启音效', soundOff:'关闭音效', pause:'暂停游戏', resume:'继续游戏', start:'开始游戏', restart:'再来一局',
    restartShort:'重开一局', restartRound:'重开一局 (R)', statusRestart:'已重新开始。',
    readyRibbon:'经典挑战', readyMessage:'旋转缤纷方块，拼出你的魔法。', pausedRibbon:'中场休息', overRibbon:'本局回顾',
    paused:'已暂停', over:'游戏结束', roundScore:n=>`本局得分 · ${n}`, statusPaused:'游戏已暂停', statusOver:n=>`游戏结束，得分 ${n}`,
    externalPolicy:'在浏览器中打开', privacy:'隐私与数据', close:'关闭',
    noticeTitle:'游戏数据与隐私', noticeSummary:'对局进度、最高分和音效设置保存在本机。游戏无广告，无需注册。',
    noticePolicy:'阅读隐私政策与清单', policyTitle:'魔法方块隐私政策',
  },
  'en-US': {
    brand:'Magic Blocks', tagline:'A falling-block puzzle', stats:'Game stats', gameArea:'Game area', board:'Magic Blocks board', sidebar:'Block previews and controls',
    score:'Score', level:'Level', lines:'Lines', best:'Best score', next:'Next', hold:'Hold', holdBlock:'Hold block', keyboard:'Keyboard controls', touch:'Touch controls',
    move:'Move', left:'Move left', right:'Move right', rotate:'Rotate', soft:'Soft drop', drop:'Hard drop', space:'Space', pauseShort:'Pause',
    soundOn:'Turn sound on', soundOff:'Turn sound off', pause:'Pause game', resume:'Resume game', start:'Start game', restart:'Play again',
    restartShort:'Restart', restartRound:'Restart round (R)', statusRestart:'New round started.',
    readyRibbon:'Classic Challenge', readyMessage:'Spin colorful blocks and make a little magic.', pausedRibbon:'Take a Break', overRibbon:'Round Recap',
    paused:'Paused', over:'Game Over', roundScore:n=>`Round score · ${n}`, statusPaused:'Game paused', statusOver:n=>`Game over. Score: ${n}.`,
    externalPolicy:'Open in browser', privacy:'Privacy & data', close:'Close',
    noticeTitle:'Your game data', noticeSummary:'Your progress, best score and sound preference stay on this device. Play without an account or ads.',
    noticePolicy:'Read the privacy policy and disclosures', policyTitle:'Magic Blocks privacy policy',
  },
};
const t = strings[locale];
const number = new Intl.NumberFormat(locale);
function label(control, text) {
  control.setAttribute('aria-label', text);
  control.title = text;
}
function useIcon(control, name) {
  const icon = control.querySelector('use'), href = '#icon-' + name;
  if (icon.getAttribute('href') !== href) icon.setAttribute('href', href);
}
document.documentElement.lang = locale;
document.title = t.brand;
el('policy-document').title = t.policyTitle;
for (const node of document.querySelectorAll('[data-i18n]')) node.textContent = t[node.dataset.i18n];
for (const node of document.querySelectorAll('[data-label]')) node.setAttribute('aria-label', t[node.dataset.label]);
for (const node of document.querySelectorAll('[data-control]')) label(node, t[node.dataset.control]);

const colors = {
  I:['#cef8f7','#83d6da','#55adb9'], O:['#fff1b8','#eeca70','#c49a4d'], T:['#eed7ff','#c29be8','#a178c2'],
  J:['#d9e5ff','#98b3ef','#7192ce'], L:['#ffdebf','#efa882','#cf875e'], S:['#dcf5df','#9dd8ae','#69ad89'], Z:['#ffdced','#efa3c3','#d281a2'],
};
const prefix = 'nightblocks.v1.';
function read(key) { try { return localStorage.getItem(prefix + key); } catch { return null; } }
function write(key, value) { try { localStorage.setItem(prefix + key, value); } catch { /* Storage can be disabled in private webviews. */ } }
let game = new BlockGame(), mode = 'ready', timer, repeatTimer;
let best = Number(read('best')) || 0, sound = read('sound') === 'on';
const saved = read('match');
if (saved) {
  try { const restored = BlockGame.restore(JSON.parse(saved)); if (!restored.over) { game = restored; mode = 'paused'; } } catch { /* An obsolete save starts a new match. */ }
}
let audio, pendingTone;
const tones = new Map();
const playingTones = new Set();

function playTone(frequency) {
  const source = audio.createBufferSource();
  source.buffer = tones.get(frequency);
  source.connect(audio.destination);
  source.onended = () => {
    playingTones.delete(source);
    source.disconnect();
  };
  source.start();
  playingTones.add(source);
}

function prepareAudio() {
  try {
    if (!audio || audio.state === 'closed') {
      const Context = window.AudioContext || window.webkitAudioContext;
      if (!Context) return;
      audio = new Context({latencyHint:'interactive'});
      for (const frequency of [240, 360, 440, 660]) {
        const buffer = audio.createBuffer(1, Math.ceil(audio.sampleRate * .075), audio.sampleRate);
        const samples = buffer.getChannelData(0);
        for (let i = 0; i < samples.length; i++) {
          const t = i / audio.sampleRate;
          samples[i] = .045 * Math.sin(2*Math.PI*frequency*t) * Math.exp(-75*t);
        }
        tones.set(frequency, buffer);
      }
      audio.onstatechange = () => {
        if (audio.state !== 'running' || !pendingTone) return;
        const {frequency, time} = pendingTone;
        pendingTone = null;
        // A WebView can keep the context suspended until a later gesture.
        if (sound && !document.hidden && performance.now()-time < 80) playTone(frequency);
      };
    }
    if (audio.state !== 'running') audio.resume().catch(() => {});
  } catch { /* Audio can be unavailable in a WebView. */ }
}

function silence() {
  pendingTone = null;
  for (const source of playingTones) source.stop();
}

function beep(frequency) {
  if (!sound || document.hidden) return;
  if (!audio || audio.state === 'closed') prepareAudio();
  if (!audio || !tones.has(frequency)) return;
  pendingTone = null;
  if (audio.state === 'running') playTone(frequency);
  else pendingTone = {frequency, time:performance.now()};
}

function warmOnInput(event) {
  if (audio?.state === 'running' || document.hidden) return;
  if (sound || event.target.closest?.('#sound')) prepareAudio();
}
// Touch WebViews can grant audio activation on release, desktop shells on press.
for (const type of ['pointerdown','pointerup','keydown']) {
  window.addEventListener(type, warmOnInput, {capture:true, passive:true});
}
const tileCache = new Map();
function tile(ctx,x,y,size,type) {
  const key = size + type;
  let sprite = tileCache.get(key);
  if (!sprite) {
    sprite = document.createElement('canvas');
    sprite.width = sprite.height = size;
    const brush = sprite.getContext('2d'), [light,base,edge] = colors[type];
    const a=1.5, b=size-1.5, r=size/6;
    const fill=brush.createLinearGradient(0,a,0,b);
    fill.addColorStop(0,light);fill.addColorStop(.68,base);fill.addColorStop(1,base);
    brush.beginPath();brush.moveTo(a+r,a);brush.lineTo(b-r,a);brush.quadraticCurveTo(b,a,b,a+r);
    brush.lineTo(b,b-r);brush.quadraticCurveTo(b,b,b-r,b);brush.lineTo(a+r,b);
    brush.quadraticCurveTo(a,b,a,b-r);brush.lineTo(a,a+r);brush.quadraticCurveTo(a,a,a+r,a);brush.closePath();
    brush.fillStyle=fill;brush.fill();brush.strokeStyle=edge;brush.stroke();
    brush.lineCap='round';brush.strokeStyle='#ffffffa3';brush.beginPath();
    brush.moveTo(a+r,b*.18);brush.lineTo(b*.5,b*.18);brush.stroke();
    brush.strokeStyle=edge;brush.globalAlpha=.48;brush.beginPath();
    brush.moveTo(a+r,b-2);brush.lineTo(b-r,b-2);brush.stroke();
    tileCache.set(key,sprite);
  }
  ctx.drawImage(sprite,x,y);
}
function preview(id,type) {
  const c=el(id), ctx=c.getContext('2d');ctx.clearRect(0,0,c.width,c.height);
  if (!type) {ctx.fillStyle='#8ca69a';ctx.fillRect(56,34,16,2);return;}
  const pts=BlockGame.shape(type),size=24;
  const xs=pts.map(p=>p.x), ys=pts.map(p=>p.y), minX=Math.min(...xs), minY=Math.min(...ys);
  const left=(c.width-size*(1+Math.max(...xs)-minX))/2-minX*size;
  const top=(c.height-size*(1+Math.max(...ys)-minY))/2-minY*size;
  for(const p of pts)tile(ctx,left+p.x*size,top+p.y*size,size,type);
}
const field = el('field');
const cellSize = 32;
field.width = BlockGame.columns * cellSize;
field.height = BlockGame.rows * cellSize;
field.style.aspectRatio = BlockGame.columns + ' / ' + BlockGame.rows;
function drawBoard() {
  const ctx=field.getContext('2d'),size=cellSize;
  ctx.fillStyle='#f8f1fd';ctx.fillRect(0,0,field.width,field.height);
  ctx.strokeStyle='#e7d9f0';ctx.lineWidth=1;ctx.beginPath();
  for(let y=0;y<field.height;y+=size){ctx.moveTo(0,y+.5);ctx.lineTo(field.width,y+.5);}
  for(let x=0;x<field.width;x+=size){ctx.moveTo(x+.5,0);ctx.lineTo(x+.5,field.height);}ctx.stroke();
  if(mode==='ready')return;
  game.board.forEach((row,y)=>row.forEach((type,x)=>{if(type)tile(ctx,x*size,y*size,size,type);}));
  if(!game.over){
    game.cells().forEach(({x,y})=>tile(ctx,x*size,y*size,size,game.active.type));
  }
}
const padButtons = document.querySelectorAll('.pad button');
const privacyPanel = el('privacy-panel');
const firstNotice = el('first-notice');
const play = el('play');
const playHome = play.parentElement;
let privacyOpener;
function restorePlayButton() {
  if (play.parentElement !== playHome) playHome.append(play);
}
function showPrivacy(event) {
  if (mode === 'playing') pause();
  privacyOpener = event.currentTarget;
  // Reset navigation so the policy opens first after visiting support or licenses.
  el('policy-document').src = el('policy-external').href;
  privacyPanel.showModal();
}
function showFirstNotice() {
  if (read('privacyNotice') === '1') return;
  el('notice-action').append(play);
  firstNotice.showModal();
  play.focus({preventScroll:true});
}
function render() {
  drawBoard();preview('next',game.next(1)[0]);preview('held',game.held);
  el('score').textContent=number.format(game.score);el('lines').textContent=number.format(game.lines);
  el('level').textContent=String(game.level).padStart(2,'0');el('best').textContent=number.format(best);
  const overlay=el('overlay'), pauseButton=el('pause'), soundButton=el('sound');
  overlay.hidden=mode==='playing';overlay.dataset.mode=mode;
  el('restart').hidden = mode !== 'playing' && mode !== 'paused';
  el('reserve').disabled=mode!=='playing'||!game.canHold;
  pauseButton.disabled=mode==='ready'||mode==='over';pauseButton.dataset.paused=String(mode==='paused');
  useIcon(pauseButton,mode==='paused'?'play':'pause');label(pauseButton,mode==='paused'?t.resume:t.pause);
  soundButton.setAttribute('aria-pressed',String(sound));
  useIcon(soundButton,sound?'sound':'mute');label(soundButton,sound?t.soundOff:t.soundOn);
  padButtons.forEach(b=>b.disabled=mode!=='playing');
  if(mode!=='playing'){
    el('ribbon').textContent=t[mode+'Ribbon'];
    el('headline').textContent=mode==='ready'?t.brand:t[mode];
    el('message').textContent=mode==='ready'?t.readyMessage:t.roundScore(number.format(game.score));
    el('play-label').textContent=t[{ready:'start',paused:'resume',over:'restart'}[mode]];
  }
}
function persist() {
  if(mode==='ready')return;
  write('match',JSON.stringify(game.snapshot()));
  const previous=Math.max(best,Number(read('best'))||0);
  best=Math.max(previous,game.score);if(best>previous)write('best',String(best));
}
function stopRepeat(){clearTimeout(repeatTimer);}
function schedule(){
  clearTimeout(timer);if(mode!=='playing')return;
  timer=setTimeout(()=>{action('tick');schedule();},game.intervalMs);
}
function enterPlay(){
  mode='playing';beep(360);persist();render();schedule();el('board').focus({preventScroll:true});
}
function restartRound(){
  if(mode!=='playing' && mode!=='paused')return;
  stopRepeat();
  drag=null;
  silence();
  game=new BlockGame();
  enterPlay();
  el('status').textContent=t.statusRestart;
}
function start(){
  if(mode==='playing')return;
  if(firstNotice.open) firstNotice.close();
  restorePlayButton();
  if(read('privacyNotice')!=='1') write('privacyNotice','1');
  if(mode==='over')game=new BlockGame();
  enterPlay();
}
function pause(){
  silence();
  if(mode!=='playing')return;
  mode='paused';clearTimeout(timer);stopRepeat();persist();render();el('status').textContent=t.statusPaused;
}
function action(name){
  if(mode!=='playing')return;
  const oldLines=game.lines, piece=game.active.type;
  switch(name){
    case 'left':game.move(-1);break;case 'right':game.move(1);break;
    case 'turn':game.rotate(1);break;case 'back':game.rotate(-1);break;
    case 'soft':game.softDrop();break;case 'drop':game.hardDrop();break;
    case 'hold':game.hold();break;case 'tick':game.tick();break;default:return;
  }
  if(game.over){mode='over';clearTimeout(timer);stopRepeat();el('status').textContent=t.statusOver(number.format(game.score));}
  if(game.lines>oldLines)beep(660);else if(name==='drop'||name==='hold')beep(240);
  if(name==='drop'||name==='hold'||piece!==game.active.type)schedule();
  persist();render();
}
el('play').onclick=start;el('pause').onclick=()=>mode==='playing'?pause():start();
el('restart').onclick=restartRound;
el('sound').onclick=()=>{
  sound=!sound;
  if(sound){prepareAudio();beep(440);}else silence();
  write('sound',sound?'on':'off');render();
};
el('reserve').onclick=()=>action('hold');
el('privacy').onclick=showPrivacy;
el('notice-policy').onclick=showPrivacy;
firstNotice.addEventListener('close',restorePlayButton);
el('privacy-close').onclick=()=>privacyPanel.close();
el('policy-document').addEventListener('load', event => {
  const page = event.currentTarget.contentDocument;
  page?.addEventListener('keydown', key => {
    if (key.key === 'Escape' && privacyPanel.open) {
      key.preventDefault();
      privacyPanel.close();
    }
  });
});
privacyPanel.addEventListener('close',()=>privacyOpener?.focus({preventScroll:true}));
const keyActions = new Map([
  ['arrowleft','left'], ['left','left'], [37,'left'],
  ['arrowright','right'], ['right','right'], [39,'right'],
  ['arrowup','turn'], ['up','turn'], [38,'turn'],
  ['arrowdown','soft'], ['down','soft'], [40,'soft'],
  ['space','drop'], [' ','drop'], ['spacebar','drop'], [32,'drop'],
  ['keyc','hold'], ['c','hold'], [67,'hold'],
  ['keyz','back'], ['z','back'], [90,'back'],
  ['keyp','pause'], ['p','pause'], [80,'pause'],
  ['keyr','restart'], ['r','restart'], [82,'restart'],
  ['escape','pause'], ['esc','pause'], [27,'pause'],
]);
window.addEventListener('keydown', event => {
  if (firstNotice.open || privacyPanel.open || event.altKey || event.metaKey || event.ctrlKey || event.isComposing) return;
  const command = keyActions.get(event.code?.toLowerCase()) ||
    keyActions.get(event.key?.toLowerCase()) ||
    keyActions.get(event.keyCode || event.which);
  if (!command || (mode !== 'playing' && !(mode === 'paused' && ['pause','restart'].includes(command)))) return;
  if (command === 'drop' && event.target === el('restart')) return;
  event.preventDefault();
  event.stopPropagation();
  if (event.repeat && !['left','right','soft'].includes(command)) return;
  if (command === 'restart') {
    restartRound();
  } else if (command === 'pause') {
    if (mode === 'playing') pause();
    else start();
  } else {
    action(command);
  }
}, {capture:true});
document.querySelectorAll('.pad button').forEach(button=>{
  const act=button.dataset.act;
  button.onpointerdown=e=>{
    if(e.button!==0)return;e.preventDefault();stopRepeat();button.setPointerCapture(e.pointerId);action(act);
    if(['left','right','soft'].includes(act)){
      function repeat(){if(mode==='playing'){action(act);repeatTimer=setTimeout(repeat,85);}}
      repeatTimer=setTimeout(repeat,260);
    }
  };
  button.onlostpointercapture=stopRepeat;button.onpointercancel=stopRepeat;button.onpointerup=stopRepeat;
  button.onclick=e=>{if(e.detail===0)action(act);};
});
let drag=null;
const swipeDropDistance = 40;
el('field').onpointerdown=e=>{
  if(mode!=='playing'||!e.isPrimary||e.button!==0)return;
  el('board').focus({preventScroll:true});
  e.currentTarget.setPointerCapture(e.pointerId);
  drag={startX:e.clientX,x:e.clientX,y:e.clientY,moved:false};
};
el('field').onpointermove=e=>{
  if(!drag||!e.isPrimary)return;
  const step=field.getBoundingClientRect().width/BlockGame.columns;
  while(Math.abs(e.clientX-drag.x)>=step){const d=Math.sign(e.clientX-drag.x);action(d>0?'right':'left');drag.x+=d*step;drag.moved=true;}
  const dy=e.clientY-drag.y;
  if(dy>swipeDropDistance && dy>1.5*Math.abs(e.clientX-drag.startX)){
    drag=null;
    action('drop');
  }
};
el('field').onpointerup=e=>{
  if(!drag||!e.isPrimary)return;const dy=e.clientY-drag.y;
  if(dy>swipeDropDistance)action('drop');else if(!drag.moved&&Math.abs(dy)<14)action('turn');drag=null;
};
el('field').onpointercancel=()=>drag=null;
window.addEventListener('blur',pause);window.addEventListener('pagehide',pause);
document.addEventListener('visibilitychange',()=>{if(document.hidden)pause();});
render();
showFirstNotice();
