'use strict';
const {mkdir,writeFile,mkdtemp}=require('node:fs/promises');
const {join,resolve}=require('node:path');
const {tmpdir}=require('node:os');
const assert=require('node:assert/strict');
const {start,names}=require('./fixture.cjs');
const ht=require('../../skills/humantest/scripts/humantest.cjs');

const versions=['3.0.0-rc.21','3.0.0-rc.22','5.0.2','5.0.3'];
function check(id,app,run,options) {
  assert.equal(app.version,versions[names.indexOf(id)]);
  const repeats=options.repetitions;
  assert.equal(run.results.length,4);
  const profile=[];
  for(const g of run.results){
    const duplicate=id==='fluent-avant'&&g.gesture==='enter-field';
    const wrong=id==='masque-avant'&&g.gesture!=='type';
    const count=duplicate?2:1;
    assert.equal(g.trials.length,repeats);
    profile.push(g.outcome);
    assert.equal(g.outcome,duplicate?'duplicate':wrong?'wrong-value':'confirmed',JSON.stringify(g));
    for(const r of g.trials){
      assert.equal(r.signals.submissions,count);
      assert.equal(r.signals.accepted,count);
      assert.equal(r.evidence.level,'rest');
      assert.equal(r.evidence.collection,true);
      assert.equal(r.evidence.count,count);
      if(id.startsWith('masque')){
        for(const list of [r.transmission,r.evidence.fields]){
          assert.equal(list.find(f=>f.kind==='phone')?.state,wrong?'different':'equal');
          assert.equal(list.find(f=>f.kind==='email')?.state,'equal');
        }
      }
    }
  }
  assert.equal(app.count(),(id==='fluent-avant'?5:4)*repeats);
  return {name:app.name,version:app.version,observed:app.count(),outcomes:profile};
}

async function verify(browser,ht,short=false,onResult=()=>{}){
  const startTime=Date.now(),runs=[],measures=[];
  let options;
  for(const id of names){
    const app=await start(id);
    try{
      // Only a running URL and the time/repetition budget are passed to the runner.
      options=ht.optionsFor(app.url,short?{repetitions:1,settleMs:245,observationMs:1100}:{});
      const run=await ht.audit(browser,options);
      const measure=check(id,app,run,options);
      measures.push(measure);
      onResult(measure);
      runs.push({...run,kind:'demo',label:id});
    }finally{await app.close()}
  }
  return {measures,report:ht.buildReport(browser,runs,options,'fr',startTime)};
}

async function run(){
  const args=process.argv.slice(2);
  const short=args.includes('--quick');
  const path=args.find(a=>!a.startsWith('--'));
  if(args.length!==Number(short)+Number(!!path))throw Error('Expected [new-folder] [--quick]');
  const folder=path?resolve(path):await mkdtemp(join(tmpdir(),'ht-components-'));
  if(path)await mkdir(folder);
  const browser=await ht.openBrowser();
  try{
    const {measures,report}=await verify(browser,ht,short,m=>console.log(m.name,m.version,m.observed,m.outcomes.join(' ')));
    await writeFile(join(folder,'observations.json'),JSON.stringify(measures,null,2)+'\n',{flag:'wx'});
    await writeFile(join(folder,'report.json'),JSON.stringify(report,null,2)+'\n',{flag:'wx'});
    await writeFile(join(folder,'report.html'),ht.renderHtml(report),{flag:'wx'});
    console.log(join(folder,'report.html'));
  }finally{await browser.close()}
}
if(require.main===module)run().catch(e=>{console.error(e);process.exitCode=1});
module.exports={verify};
