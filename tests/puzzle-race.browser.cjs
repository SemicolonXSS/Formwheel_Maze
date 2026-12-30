const {chromium}=require('playwright'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),M=require('../mirror-twins.js');
const root=path.join(__dirname,'..'),url='https://maze.local/Formwheel_Maze/?fwGroupAuto=1&fwGroupGuest=code&fwGroupSide=';
const dirs=[[0,-1],[0,1],[-1,0],[1,0]];
const dirName=(dx,dy)=>dx===1?'right':dx===-1?'left':dy===1?'down':'up';
async function setup(browser,width,side){
 const page=await browser.newPage({viewport:{width,height:900},hasTouch:width<740}),errors=[];
 page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/*',async route=>{
  const p=new URL(route.request().url()).pathname;
  if(p==='/Formwheel_Maze/'||p==='/Formwheel_Maze/mirror-twins.js')return route.fulfill({status:200,contentType:p.endsWith('.js')?'application/javascript':'text/html; charset=utf-8',body:fs.readFileSync(path.join(root,p.endsWith('.js')?'mirror-twins.js':'index.html'))});
  if(p.endsWith('/form-playback.js'))return route.fulfill({status:200,contentType:'application/javascript',body:'window.FormPlayback={recorder(){window.replayOpened=true;return null},panel(){return null}}'});
  if(p.endsWith('/puzzle-race-group.mjs')||p.endsWith('/group-beta.js'))return route.fulfill({status:200,contentType:'application/javascript',body:'export {};'});
  return route.abort();
 });
 await page.goto(side?url+side:'https://maze.local/Formwheel_Maze/');
 await page.waitForSelector('#board .tile');
 return {page,errors};
}
const progress=page=>page.evaluate(()=>window.FormwheelPuzzleRace.getProgress());
const snapshot=page=>page.locator('#board').evaluate(b=>[...b.children].map(e=>e.className));
async function select(page,stage){
 assert.equal(await page.evaluate(i=>window.FormwheelPuzzleRace.setStage(i),stage),true);
 assert.equal(await page.locator('[data-d=right]').isDisabled(),true);
 assert.equal((await progress(page)).moves,0);
 assert.equal((await progress(page)).stage,stage);
}
async function analyzeNormal(page){
 return page.evaluate(()=>{
  const cells=Array.from(document.querySelector('#board').children);
  const n=Math.sqrt(cells.length);
  const from=cells.findIndex(c=>c.classList.contains('runner')),goal=cells.findIndex(c=>c.classList.contains('exit'));
  const dirs=[[0,-1,'up'],[0,1,'down'],[-1,0,'left'],[1,0,'right']],visited=new Set([from]),q=[[from,null]];
  const forbidden=c=>['wall','trap','ice','teleport'].some(type=>c.classList.contains(type));
  for(let i=0;i<q.length;i++){
   const [current,first]=q[i];if(current===goal)return first;
   for(const [dx,dy,name] of dirs){
    const x=current%n+dx,y=Math.floor(current/n)+dy,next=y*n+x;
    if(x<0||x>=n||y<0||y>=n||forbidden(cells[next])||visited.has(next))continue;
    visited.add(next);q.push([next,first||name]);
   }
  }
  return null;
 });
}
async function playNormalPair(a,b,stage){
 await Promise.all([select(a,stage),select(b,stage)]);
 assert.deepEqual(await snapshot(a),await snapshot(b),'same initial walls + traps for stage '+stage);
 const first=await analyzeNormal(a);assert.ok(first);
 const key={up:'ArrowUp',down:'ArrowDown',left:'ArrowLeft',right:'ArrowRight'};
 // Actual keyboard and programmatic pointer handlers can't move either player before sync.
 await a.keyboard.press(key[first]);
 await b.locator('[data-d='+first+']').evaluate(el=>el.click());
 assert.equal((await progress(a)).moves,0);assert.equal((await progress(b)).moves,0);
 assert.equal(await a.locator('#time').textContent(),'0.0');
 await Promise.all([a.evaluate(()=>window.FormwheelPuzzleRace.setLocked(false)),b.evaluate(()=>window.FormwheelPuzzleRace.setLocked(false))]);
 await a.keyboard.press(key[first]);await b.locator('[data-d='+first+']').tap();
 assert.equal((await progress(a)).moves,1);assert.equal((await progress(b)).moves,1);
 assert.deepEqual(await snapshot(a),await snapshot(b),'same first move');
 // Exercise native movement, trap-safe routes and deterministic bot effects to actual exit.
 for(let i=0;i<2500;i++){
  const pa=await progress(a),pb=await progress(b);assert.deepEqual(pa,pb);
  if(pa.won){assert.match(await a.locator('#status').textContent(),/미로 탈출 성공/);return}
  assert.equal(pa.failed,false);
  const name=await analyzeNormal(a);assert.ok(name,'safe path exists at actual turn '+i);
  await Promise.all([a,b].map(p=>p.locator('[data-d='+name+']').evaluate(el=>el.click())));
  assert.deepEqual(await snapshot(a),await snapshot(b),'same seeded bot interference after equal move');
 }
 throw Error('Normal Maze route did not end for stage '+stage);
}
(async()=>{
 const browser=await chromium.launch({headless:true,...(process.env.FORMWHEEL_CHROMIUM?{executablePath:process.env.FORMWHEEL_CHROMIUM,args:['--no-sandbox']}:{})});
 try{
  const [a,b,c,solo]=await Promise.all([setup(browser,1280,'host'),setup(browser,390,'guest'),setup(browser,320,'guest'),setup(browser,390)]);
  for(const p of[a,b,c]){assert.equal(await p.page.evaluate(()=>window.FormwheelPuzzleRace.stageCount),16);assert.equal(await p.page.locator('#mode').isDisabled(),true);assert.equal(await p.page.locator('#new').isDisabled(),true);assert.equal(await p.page.evaluate(()=>!!window.replayOpened),false);}
  assert.equal(await solo.page.evaluate(()=>window.FormwheelPuzzleRace),undefined);assert.equal(await solo.page.locator('#new').isDisabled(),false);
  for(let stage=0;stage<4;stage++)await playNormalPair(a.page,b.page,stage);
  for(let i=0;i<M.stages.length;i++){
   const s=M.stages[i],route=M.solution(s);
   for(const {page} of [a,b,c]){
    await select(page,i+4);
    assert.equal(await page.locator('#board').isVisible(),false);assert.equal(await page.locator('#mirror-area').isVisible(),true);
    assert.equal(await page.locator('#mirror-a .mirror-tile').count(),s.a.length**2);
    const first=dirName(...route[0]);await page.locator('[data-d='+first+']').evaluate(el=>el.click());assert.equal((await progress(page)).moves,0);
    await page.evaluate(()=>window.FormwheelPuzzleRace.setLocked(false));
    for(const [dx,dy] of route){await page.locator('[data-d='+dirName(dx,dy)+']').evaluate(el=>el.click())}
    const result=await progress(page);assert.equal(result.stage,i+4);assert.equal(result.won,true);assert.equal(result.moves,s.optimal);
    assert.equal(await page.locator('#mirror-next').isVisible(),false);
    await page.locator('#mirror-undo').evaluate(el=>el.click());assert.equal((await progress(page)).won,true);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
   }
  }
  // Invalid stage and unrelated solo page cannot change current group round.
  assert.equal(await a.page.evaluate(()=>window.FormwheelPuzzleRace.setStage(16)),false);
  assert.equal((await progress(a.page)).stage,15);
  for(const {page,errors} of [a,b,c,solo]){assert.deepEqual(errors,[]);await page.close();}
  console.log('PASS Maze 4 mirrored deterministic native race stages (desktop+phone), 12 MIRROR TWINS × 3 viewports, fail-closed controls and solo isolation');
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
