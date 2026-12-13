// Exercise the actual pinned decoder on a synthetic native-format archive.
// Runs only after build; does not read or send real Squeegee data.
import assert from 'node:assert/strict';
import SevenZip from '../dist/assets/vendor/sqg-7zip/7zz.es6.js';
import {ukBookingToday} from '../dist/assets/booking-date.js';
const asOf=ukBookingToday(),date=new Date(Date.parse(asOf+'T12:00:00Z')-86400000).toISOString().slice(0,10);
const id=n=>String(n).padStart(8,'0')+'-1111-4111-8111-111111111111';
const records=[];
for(let n=1;n<=3;n++){
 const customer=id(100+n),job=id(200+n);
 records.push({resourceType:'customers',_id:customer,state:'active',address:{addressDescription:'12 Synthetic Road BT20 4AA'},jobs:{[job]:{_id:job,customerId:customer,jobGroup:id(1),frequencyType:2,frequencyInterval:4}}});
 records.push({resourceType:'joboccurrences',_id:job+date,jobId:job,customerId:customer,status:1,isoDueDate:date});
}
const zip=await SevenZip({print:()=>{},printErr:()=>{}});
const name='data-'+asOf+'-12-00-00.json';
zip.FS.writeFile('/'+name,'[\n'+records.map(r=>JSON.stringify(r)).join(',\n')+'\n]');
zip.callMain(['a','-t7z','/synthetic.sqg','/'+name]);
const bytes=zip.FS.readFile('/synthetic.sqg');
globalThis.self={postMessage(message){if(message.type==='complete')result=message.result;else if(message.type==='error'){error=message.message;errorCode=message.code;}}};
let result,error,errorCode;
await import('../dist/assets/backup-round-worker.js');
await self.onmessage({data:{file:{name:'synthetic.sqg',size:bytes.byteLength,arrayBuffer:async()=>bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength)},cycleWeeks:4,groups:[{id:id(1),description:'Round 1'}]}});
assert.equal(error,undefined);
assert.equal(result?.rules?.length,1);
assert.equal(result.rules[0].sector,'BT20 4');
assert.equal(result.rules[0].evidence,3);
assert.ok(!JSON.stringify(result).includes('Synthetic Road'));
console.log('Synthetic native .sqg archive decoded and aggregate rules verified.');

result=undefined;error=undefined;errorCode=undefined;
await self.onmessage({data:{file:{name:'invalid.sqg',size:100,arrayBuffer:async()=>new ArrayBuffer(100)},cycleWeeks:4,groups:[{id:id(1),description:'Round 1'}]}});
assert.equal(errorCode,'BK01');assert.equal(result,undefined);
console.log('Invalid archive produces a specific privacy-safe diagnostic.');

const omitted=records.map(r=>r.resourceType==='customers'?{...r,jobs:Object.fromEntries(Object.entries(r.jobs).map(([key,j])=>[key,{...j,jobGroup:null}]))}:r);
zip.FS.writeFile('/'+name,'[\n'+omitted.map(r=>JSON.stringify(r)).join(',\n')+'\n]');
zip.callMain(['a','-t7z','/missing-groups.sqg','/'+name]);
const missingBytes=zip.FS.readFile('/missing-groups.sqg');
const liveAssignments=Array.from({length:3},(_,i)=>({customerId:id(101+i),jobId:id(201+i),groupId:id(1)}));
let requestedLive=false;result=undefined;error=undefined;
self.postMessage=message=>{
 if(message.type==='need-live-rounds'){
  requestedLive=true;
  void self.onmessage({data:{type:'live-rounds',ok:true,assignments:liveAssignments}});
 }else if(message.type==='complete')result=message.result;else if(message.type==='error')error=message.message;
};
await self.onmessage({data:{file:{name:'missing-groups.sqg',size:missingBytes.byteLength,arrayBuffer:async()=>missingBytes.buffer.slice(missingBytes.byteOffset,missingBytes.byteOffset+missingBytes.byteLength)},cycleWeeks:4,groups:[{id:id(1),description:'Round 1'}]}});
assert.equal(error,undefined);assert.equal(requestedLive,true);
assert.equal(result?.rules?.length,1);assert.equal(result.summary.liveResolved,3);
console.log('Native backup with missing group IDs reconciled locally using exact live assignments.');


// Exercise native current recurrence dates and town matching with no historical
// records. The live catalogue is synthetic and no assignment API is needed.
const currentRecords=records.filter(r=>r.resourceType==='customers').map(r=>({...r,address:{addressDescription:'12 Synthetic Road, Bangor, County Down, BT20 4AA'},jobs:Object.fromEntries(Object.entries(r.jobs).map(([key,j])=>[key,{...j,jobGroup:null,rounds:[{_id:id(1),description:'Round 1'}],date}]))}));
zip.FS.writeFile('/'+name,'[\n'+currentRecords.map(r=>JSON.stringify(r)).join(',\n')+'\n]');
zip.callMain(['a','-t7z','/current-town.sqg','/'+name]);
const townBytes=zip.FS.readFile('/current-town.sqg');
result=undefined;error=undefined;requestedLive=false;
await self.onmessage({data:{file:{name:'current-town.sqg',size:townBytes.byteLength,arrayBuffer:async()=>townBytes.buffer.slice(townBytes.byteOffset,townBytes.byteOffset+townBytes.byteLength)},cycleWeeks:4,areaMode:'town',groups:[{id:id(1),description:'Round 1'}]}});
assert.equal(error,undefined);assert.equal(requestedLive,false);
assert.equal(result.detectorVersion,4);assert.equal(result.areaMode,'town');
assert.equal(result.rules.length,1);assert.equal(result.rules[0].town,'bangor');assert.equal(result.rules[0].evidence,3);
assert.equal(result.summary.configuredJobs,3);assert.equal(result.summary.historyFallbackJobs,0);
console.log('Native current recurring jobs and town matching verified without historical visits or a live assignment request.');

// CI also exercises the real browser WorkerFS path and the same worker CSP
// as the published site, rather than testing only the Node fallback.
if(process.argv.includes('--browser')){
 const {createServer}=await import('node:http');
 const {spawn}=await import('node:child_process');
 const {readFile,mkdtemp,rm}=await import('node:fs/promises');
 const {tmpdir}=await import('node:os');
 const {join}=await import('node:path');
 const profile=await mkdtemp(join(tmpdir(),'bookingkit-chrome-'));
 let finish;
 const outcome=new Promise(resolve=>{finish=resolve;});
 const html='<!doctype html><meta charset="utf-8"><script type="module">'+
 'const report=result=>fetch("/result",{method:"POST",body:JSON.stringify(result)});'+
 'try {const blob=await (await fetch("/synthetic.sqg")).blob();const file=new File([blob],"synthetic.sqg");'+
 'const worker=new Worker("/assets/backup-round-worker.js",{type:"module"});'+
 'worker.onerror=()=>report({error:"Worker startup failed"});worker.onmessage=e=>{if(e.data.type==="error"||e.data.type==="complete"){report(e.data);worker.terminate();}};'+
 'worker.postMessage({file,cycleWeeks:4,groups:'+JSON.stringify([{id:id(1),description:'Round 1'}])+ '});}catch{report({error:"Browser setup failed"});}</script>';
 const server=createServer(async(req,res)=>{
  try{
   const path=new URL(req.url,'http://127.0.0.1').pathname;
   if(path==='/result'&&req.method==='POST'){
    let text='';for await(const chunk of req){text+=chunk;if(text.length>100000)throw Error('oversized result');}
    res.end('ok');finish(JSON.parse(text));return;
   }
   if(path==='/'){res.setHeader('Content-Type','text/html');res.end(html);return;}
   if(path==='/synthetic.sqg'){res.setHeader('Content-Type','application/octet-stream');res.end(Buffer.from(bytes));return;}
   if(!/^\/assets\/[a-zA-Z0-9_./-]+$/.test(path)||path.includes('..')){res.writeHead(404).end();return;}
   res.setHeader('Content-Type',path.endsWith('.wasm')?'application/wasm':'text/javascript');
   if(path==='/assets/backup-round-worker.js')res.setHeader('Content-Security-Policy',"default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self'; worker-src 'self'; object-src 'none'");
   res.end(await readFile(new URL('../dist'+path,import.meta.url)));
  }catch{res.writeHead(500).end();}
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const chrome=spawn('google-chrome',['--headless','--no-sandbox','--disable-dev-shm-usage','--disable-gpu','--no-first-run','--disable-background-networking','--user-data-dir='+profile,'http://127.0.0.1:'+server.address().port+'/'],{stdio:'ignore'});
 chrome.once('error',()=>finish({error:'Chrome unavailable'}));
 let timer;
 try{
  const response=await Promise.race([outcome,new Promise(resolve=>{timer=setTimeout(()=>resolve({error:'Browser worker timed out'}),45000);})]);
  assert.equal(response.type,'complete',JSON.stringify(response));
  assert.equal(response.result.rules.length,1);assert.equal(response.result.rules[0].evidence,3);
  console.log('Browser WorkerFS and deployed Content-Security-Policy verified with synthetic .sqg archive.');
 }finally{
  clearTimeout(timer);chrome.kill();server.closeAllConnections?.();await new Promise(resolve=>server.close(resolve));
  await rm(profile,{recursive:true,force:true,maxRetries:5,retryDelay:200}).catch(()=>{});
 }
}
