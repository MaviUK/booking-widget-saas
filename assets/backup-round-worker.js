// Only the aggregate proposal is posted back to the dashboard.
// The archive, addresses, customer names and IDs never leave this worker.
import SevenZip from './vendor/sqg-7zip/7zz.es6.js';
import {makeRoundState,acceptRoundRecord,finishRoundAnalysis} from './backup-round-analysis.js';
const emit=(stage,percent)=>self.postMessage({type:'progress',stage,percent});
const MAGIC=[0x37,0x7a,0xbc,0xaf,0x27,0x1c],MAX_ARCHIVE=65000000,MAX_DATA=350000000;
function parseRow(line,state){
 let t=line.trim();if(!t||t==='['||t===']')return;
 if(t.startsWith('['))t=t.slice(1).trim();
 if(t.endsWith(','))t=t.slice(0,-1).trim();
 if(t&&t!==']')acceptRoundRecord(state,JSON.parse(t));
}
async function analyze(file,cycleWeeks,groups){
 if(!file||!/\.sqg$/i.test(file.name)||file.size<32||file.size>MAX_ARCHIVE)throw Error('Choose a .sqg backup under 65 MB.');
 emit('Loading the local backup reader',5);
 const bytes=new Uint8Array(await file.arrayBuffer());
 if(!MAGIC.every((v,i)=>bytes[i]===v))throw Error('This is not a Squeegee 7-Zip backup.');
 const lines=[];let listing=true;
 const zip=await SevenZip({locateFile:()=>new URL('./vendor/sqg-7zip/7zz.wasm',import.meta.url).href,print:l=>{if(listing&&lines.length<10000)lines.push(String(l));},printErr:()=>{}});
 const FS=zip.FS;FS.mkdir('/sqg-out');FS.writeFile('/private-backup.sqg',bytes);
 // List before extraction to reject oversized or unexpected archive members.
 const listResult=zip.callMain(['l','-slt','/private-backup.sqg']);
 if(typeof listResult==='number'&&listResult!==0)throw Error('Archive list failed.');
 listing=false;
 const members=[];let current=null;
 for(const l of lines.flatMap(x=>x.split(/\r?\n/))){
  if(l.startsWith('Path = ')){if(current)members.push(current);current={name:l.slice(7)};}
  else if(current&&l.startsWith('Size = '))current.size=Number(l.slice(7));
 }
 if(current)members.push(current);
 const candidates=members.filter(m=>/^data-\d{4}-\d{2}-\d{2}-\d{2}-\d{2}-\d{2}\.json$/.test(m.name));
 if(candidates.length!==1||!Number.isSafeInteger(candidates[0].size)||candidates[0].size<1||candidates[0].size>MAX_DATA)throw Error('Unsupported backup contents or extracted data exceeds 350 MB.');
 const {name,size}=candidates[0],asOf=name.slice(5,15),state=makeRoundState(asOf,cycleWeeks);
 emit('Reading active jobs and scheduled visits on this device',20);
 const extractResult=zip.callMain(['e','-y','/private-backup.sqg','-o/sqg-out',name]);
 if(typeof extractResult==='number'&&extractResult!==0)throw Error('Archive extract failed.');
 const pathname='/sqg-out/'+name,stat=FS.stat(pathname);
 if(stat.size!==size)throw Error('Backup extraction incomplete.');
 FS.unlink('/private-backup.sqg');
 const handle=FS.open(pathname,'r'),block=new Uint8Array(512*1024),decoder=new TextDecoder('utf-8',{fatal:true});
 let carry='',read=0,last=0;
 try{
  while(read<size){
   const count=FS.read(handle,block,0,Math.min(block.length,size-read));if(count<=0)throw Error('Backup ended early.');
   read+=count;carry+=decoder.decode(block.subarray(0,count),{stream:true});
   let pos;while((pos=carry.indexOf('\n'))>=0){parseRow(carry.slice(0,pos),state);carry=carry.slice(pos+1);}
   if(carry.length>10000000)throw Error('Backup record too large.');
   const progress=30+Math.floor(60*read/size);if(progress>=last+5){last=progress;emit('Detecting round and postcode-sector patterns',progress);}
  }
  carry+=decoder.decode();if(carry.trim())parseRow(carry,state);
 }finally{FS.close(handle);FS.unlink(pathname);}
 return finishRoundAnalysis(state,groups);
}
self.onmessage=async e=>{
 try{const {file,cycleWeeks,groups}=e.data||{};if(!Array.isArray(groups)||!groups.length)throw Error('Load your current Squeegee rounds first.');
  const result=await analyze(file,cycleWeeks,groups);self.postMessage({type:'complete',result});
 }catch{ // Never expose parse errors that could include private source text.
  self.postMessage({type:'error',message:'Could not analyse this backup. Use a recent .sqg file under 65 MB, with supported active jobs, and check the connected Squeegee rounds.'});
 }
};
