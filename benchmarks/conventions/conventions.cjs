#!/usr/bin/env node
'use strict';
/*
 * HumanTest convention probes. Install no dependencies in this folder.
 * Node.js 22.13+, the extracted HumanTest skill, and its prepared runtime suffice.
 * All apps are ephemeral loopback fixtures created in this process. No URL option.
 * One browser subprocess at a time. Run --help for examples and exit behavior.
 */
const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');
const {parseArgs}=require('node:util');
const {spawn}=require('node:child_process');
const {api,fixture,faults}=require('./fixtures.cjs');
const suites=require('./suites.cjs');
const hash=file=>crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const count=jobs=>jobs.reduce((n,b)=>n+b.cases.length*b.faults.length,0);
const csv=s=>[...new Set(s.split(',').map(t=>t.trim()).filter(Boolean))];
const choose=(s,allowed)=>{
  const a=csv(s);
  if(!a.length||a.some(t=>!allowed.includes(t)))throw Error('Unknown selection '+s);
  return a;
};
const gestures=['click','type','enter-button','enter-field'];
const guidance=[
  'node conventions.cjs <extracted-skill-folder> [options]',
  'node conventions.cjs <folder>/scripts/humantest.cjs --suite core',
  'node conventions.cjs <folder> --cases office-hidden-home,office-city --faults exact,wrong --mode normal',
  '',
  '--suite NAME        Preset, default smoke. Use --list for sizes.',
  '--cases A,B         Custom local cases. Use --list-cases for names.',
  '--faults A,B        With --cases, default exact,wrong. Also duplicate,ghost,wrong-name,wrong-email.',
  '--gestures A,B      Optional override. click,type,enter-button,enter-field or all.',
  '--mode MODE         screen uses one 950 ms trial, normal uses two 3200 ms trials.',
  '--home PATH         Runtime home. Defaults to HUMANTEST_HOME or .ht-convention-runtime here.',
  '--setup-offline     Prepare the runtime from an existing npm and Chromium cache.',
  '--out PATH          Fresh output directory. Default uses the current working directory.',
  '--dry-run           Validate the plan and print counts without invoking a runner.',
  '--strict            Treat unresolved evidence as exit 2 when no issue was found.',
  '',
  'Exit 0 means no unsafe verdict. Exit 1 flags false passes or false alarms.',
  'Exit 3 flags a broken fixture, environment or runner. Intentional injected faults should be detected.',
  'The deliberate join-stale-detail case cannot expose incorrect storage over HTTP.',
  'Its raw false pass stays visible in reports and is excluded from the exit-1 gate.',
  'Only run a trusted skill. The script never accepts a website URL or reads app source.'
].join('\n');
const options=Object.fromEntries(['suite','cases','faults','gestures','mode','home','out'].map(k=>[k,{type:'string'}]));
for(const key of ['help','list','list-cases','dry-run','strict','setup-offline'])options[key]={type:'boolean'};
function invoke(runner,args,env,timeout=60000){
  return new Promise((resolve,reject)=>{
    const p=spawn(process.execPath,[runner,...args],{env,windowsHide:true,stdio:['ignore','pipe','pipe'],timeout});
    let out='',err='';
    p.stdout.setEncoding('utf8');p.stderr.setEncoding('utf8');
    p.stdout.on('data',s=>out+=s);p.stderr.on('data',s=>err+=s);
    p.on('error',reject);
    p.on('close',(code,signal)=>resolve({code,out,err,signal}));
  });
}
function classify(data,fault,expectedAttempts){
  const {report,oracle,requests,code,fixtureErrors}=data;
  const groups=report.runs?.[0]?.results||[];
  const trials=groups.flatMap(g=>g.trials||[]);
  const submitted=requests.filter(q=>q.method==='POST'&&q.status===201).length;
  const changed=({wrong:'city','wrong-email':'email','wrong-name':'name'})[fault];
  const expectedCount=fault==='ghost'?0:fault==='duplicate'?2:1;
  if(![0,1,2].includes(code)||fixtureErrors.length||submitted!==expectedAttempts||trials.length!==expectedAttempts||oracle.length!==expectedAttempts)return 'error';
  if(oracle.some(r=>r.count!==expectedCount||r.different.join(',')!==(changed||'')))return 'error';
  if(trials.some(t=>t.signals?.submissions!==1||t.signals?.accepted!==1||t.signals?.writes!==1))return 'error';
  if(fault!=='exact'&&(code===0||trials.some(t=>t.outcome==='confirmed')))return 'false-pass';
  if(fault==='exact'&&(code===1||trials.some(t=>t.outcome==='wrong-value'||t.outcome==='duplicate')))return 'false-alarm';
  if(code===0&&groups.every(g=>g.outcome==='confirmed'))return 'confirmed';
  if(code===1&&fault==='duplicate'&&trials.every(t=>t.outcome==='duplicate'&&t.evidence?.count>=2))return 'detected';
  if(code===1&&changed&&trials.every(t=>t.outcome==='wrong-value'&&t.evidence?.fields.some(f=>f.kind===changed&&f.state==='different')))return 'detected';
  if(fault==='ghost'&&trials.every(t=>t.outcome==='unseen'))return 'unseen';
  return code===1?'other-issue':'partial';
}
async function main(){
 const {values:v,positionals}=parseArgs({options,allowPositionals:true,strict:true});
 if(v.help){console.log(guidance);return 0;}
 if(v.list){for(const [k,jobs] of Object.entries(suites))console.log(k.padEnd(12),count(jobs),'variants');return 0;}
 if(v['list-cases']){console.log(Object.keys(api).sort().join('\n'));return 0;}
 if(v.suite&&v.cases||v.faults&&!v.cases)throw Error('Choose either --suite or --cases [--faults]');
 const suite=v.suite||'smoke';
 if(!Object.hasOwn(suites,suite))throw Error('Unknown suite '+suite);
 let jobs=v.cases?[{label:'custom',cases:choose(v.cases,Object.keys(api)),faults:choose(v.faults||'exact,wrong',faults)}]:suites[suite];
 jobs=jobs.map(b=>{
   const mode=v.mode||b.mode||'screen';
   if(!['normal','screen'].includes(mode))throw Error('Unknown mode '+mode);
   const selection=v.gestures?(v.gestures==='all'?gestures:choose(v.gestures,gestures)):b.gestures||['click'];
   const chosen=[...new Set(['click',...selection])];
   choose(b.cases.join(','),Object.keys(api));choose(b.faults.join(','),faults);
   return {...b,mode,gestures:chosen,repeats:mode==='normal'?2:1,wait:mode==='normal'?3200:950,settle:mode==='normal'?640:180};
 });
 const planned=count(jobs);
 const attempts=jobs.reduce((n,b)=>n+count([b])*b.gestures.length*b.repeats,0);
 console.log(planned+' variants · '+attempts+' synthetic submissions · one worker');
 if(v['dry-run'])return 0;
 if(positionals.length!==1)throw Error('Provide the extracted skill folder. See --help.');
 const input=path.resolve(positionals[0]);
 const runner=fs.statSync(input).isDirectory()?path.join(input,'scripts','humantest.cjs'):input;
 const engineHash=()=>require('node:crypto').createHash('sha256').update(fs.readFileSync(runner)).digest('hex');
 const engineSHA256=engineHash();
 if(path.basename(runner)!=='humantest.cjs'||!fs.statSync(runner).isFile())throw Error('Missing scripts/humantest.cjs');
 const home=path.resolve(v.home||process.env.HUMANTEST_HOME||'.ht-convention-runtime');
 const env={...process.env,HUMANTEST_HOME:home};
 const out=path.resolve(v.out||'ht-conventions-'+Date.now());
 if(fs.existsSync(out))throw Error('Choose a fresh output directory');
 if(v['setup-offline']){
   const setup=await invoke(runner,['setup','--offline'],env,180000);
   if(setup.code!==0)throw Error(setup.err||setup.out||'Offline setup failed');
 }
 const doctor=await invoke(runner,['doctor','--json','--lang','en'],env);
 if(doctor.code!==0)throw Error(doctor.out||doctor.err||'Run setup with the selected HUMANTEST_HOME.');
 const runtime=JSON.parse(doctor.out);
 if(!runtime.ok)throw Error('HumanTest doctor failed');
 fs.mkdirSync(path.dirname(out),{recursive:true});fs.mkdirSync(out);
 const save=(name,data)=>fs.writeFileSync(path.join(out,name),JSON.stringify(data,null,2)+'\n',{flag:'wx'});
 save('plan.json',{started:new Date().toISOString(),node:process.version,runnerHash:hash(runner),fixtureHash:hash(path.join(__dirname,'fixtures.cjs')),runtime,jobs,planned,attempts});
 const rows=[];
 for(const b of jobs)for(const name of b.cases)for(const fault of b.faults){
   const app=await fixture(name,fault);
   const args=['check',app.url,'--test-data','--json','--quiet','--no-save','--lang','en','--gestures',b.gestures.join(','),'--repeats',String(b.repeats),'--wait-ms',String(b.wait),'--settle-ms',String(b.settle)];
   let raw;
   try{raw=await invoke(runner,args,env,Math.max(60000,(b.wait+15000)*b.repeats*b.gestures.length));}finally{await app.close();}
   let report;
   try{report=JSON.parse(raw.out)}catch{report={error:'Missing JSON from runner',signal:raw.signal}}
   const data={code:raw.code,report,oracle:app.state.writes,requests:app.state.requests,fixtureErrors:app.state.errors,error:raw.err.replaceAll(app.url,'[fixture]')};
   const bucket=classify(data,fault,b.gestures.length*b.repeats);
   const limit=name==='join-stale-detail'&&fault==='wrong'&&bucket==='false-pass';
   const id=b.label+'--'+name+'--'+fault;
   const result=(report.runs?.[0]?.results||[]).map(g=>g.outcome).join('/');
   const row={batch:b.label,name,fault,code:raw.code,bucket,result,limit,attempts:data.oracle.length,file:id+'.json'};
   rows.push(row);save(row.file,{summary:row,...data});
   fs.appendFileSync(path.join(out,'summary.jsonl'),JSON.stringify(row)+'\n');
   console.log(rows.length+'/'+planned,b.label,name,fault,bucket,result,limit?'(not visible over HTTP)':'');
   if(bucket==='error')throw Error('Inspect '+path.join(out,row.file));
 }
 const counts=Object.fromEntries(Object.entries(Object.groupBy(rows,r=>r.bucket)).map(([k,g])=>[k,g.length]));
 const adverse=rows.filter(r=>!r.limit&&['false-pass','false-alarm'].includes(r.bucket));
 const partial=rows.filter(r=>r.bucket==='partial'||r.bucket==='other-issue');
 const code=adverse.length?1:v.strict&&partial.length?2:0;
 if(engineHash()!==engineSHA256)throw Error('Engine changed during measurement.');
 save('summary.json',{engineSHA256,code,counts,adverse,variants:rows.length,attempts,limits:rows.filter(r=>r.limit)});
 const lines=['# Local convention checks','','Each fixture had a fresh in-memory server. Each row links the HumanTest report and independent write counts. Unresolved evidence cannot establish a successful save. The stale-detail fixture deliberately conceals the database mutation from every available read path.','',Object.entries(counts).map(([k,v])=>v+' '+k).join(' · '),'','| Group | Shape | Fault | Classification | Engine |','|---|---|---|---|---|'];
 for(const r of rows)lines.push('| '+r.batch+' | ['+r.name+']('+r.file+') | '+r.fault+' | '+r.bucket+(r.limit?' (unobservable)':'')+' | '+r.result+' |');
 fs.writeFileSync(path.join(out,'summary.md'),lines.join('\n')+'\n',{flag:'wx'});
 console.log(JSON.stringify(counts));console.log(path.join(out,'summary.md'));
 return code;
}
main().then(code=>process.exitCode=code).catch(e=>{console.error(e.message);process.exitCode=3});

