// Only the aggregate proposal is posted back to the dashboard.
// Backup contents and IDs never leave this worker. Current assignment IDs
// may be passed in by the owner dashboard for local reconciliation.
import SevenZip from './vendor/sqg-7zip/7zz.es6.js';
import {makeRoundState,acceptRoundRecord,finishRoundAnalysis,backupFresh,reconcileLiveGroups} from './backup-round-analysis.js?v=current-rota-v4';
import {MAX_ARCHIVE,BackupDiagnostic,findBackupDataFile,expandedSizeLabel,backupDiagnostic} from './backup-archive-safety.js';
const emit=(stage,percent)=>self.postMessage({type:'progress',stage,percent});
const MAGIC=[0x37,0x7a,0xbc,0xaf,0x27,0x1c];
let liveReply=null;
function requestLiveGroups(){return new Promise(resolve=>{liveReply=resolve;self.postMessage({type:'need-live-rounds'});});}
function parseRow(line,state){
 let t=line.trim();if(!t||t==='['||t===']')return;
 if(t.startsWith('['))t=t.slice(1).trim();
 if(t.endsWith(','))t=t.slice(0,-1).trim();
 if(t&&t!==']')acceptRoundRecord(state,JSON.parse(t));
}
async function analyze(file,cycleWeeks,groups,stage,areaMode){
 stage.name='file';
 if(!file||!/\.sqg$/i.test(file.name)||file.size<32||file.size>MAX_ARCHIVE)throw new BackupDiagnostic('BK01','Choose a native .sqg backup under 65 MB.');
 emit('Checking the selected backup',2);
 // Read only the signature on real devices; use arrayBuffer fallback for
 // synthetic test fixtures. Mount the File as read-only WORKERFS rather
 // than keeping a full compressed archive in JS and the decoder filesystem.
 const useMount=typeof FileReaderSync==='function'&&typeof Blob!=='undefined'&&file instanceof Blob;
 let bytes=useMount?null:new Uint8Array(await file.arrayBuffer());
 const signature=useMount?new Uint8Array(await file.slice(0,MAGIC.length).arrayBuffer()):bytes;
 if(!MAGIC.every((v,i)=>signature[i]===v))throw new BackupDiagnostic('BK01','The selected file does not have a native Squeegee 7-Zip archive signature.');
 stage.name='decoder';emit('Loading the local backup reader',5);
 const lines=[];let listing=true;
 const zip=await SevenZip({locateFile:()=>new URL('./vendor/sqg-7zip/7zz.wasm',import.meta.url).href,print:l=>{if(listing&&lines.length<10000)lines.push(String(l));},printErr:()=>{}});
 const FS=zip.FS;FS.mkdir('/sqg-in');FS.mkdir('/sqg-out');
 stage.name='list';emit('Opening archive and checking unpacked size',10);
 const archive='/sqg-in/private-backup.sqg';
 if(useMount)FS.mount(zip.WORKERFS,{blobs:[{name:'private-backup.sqg',data:file}]},'/sqg-in');
 else{FS.writeFile(archive,bytes);bytes=null;}
 const listResult=zip.callMain(['l','-slt',archive]);
 if(typeof listResult==='number'&&listResult!==0)throw Error('Archive list failed.');
 listing=false;stage.name='metadata';
 const {name,size,asOf}=findBackupDataFile(lines);
 lines.length=0;
 if(!backupFresh(asOf))throw new BackupDiagnostic('BK09','The backup date '+asOf+' is not within the past 28 days. Choose a current backup.');
 const state=makeRoundState(asOf,cycleWeeks,undefined,areaMode);
 stage.name='extract';emit('Unpacking '+expandedSizeLabel(size)+' locally — no upload',20);
 const extractResult=zip.callMain(['e','-y',archive,'-o/sqg-out',name]);
 if(typeof extractResult==='number'&&extractResult!==0)throw Error('Archive extract failed.');
 const pathname='/sqg-out/'+name,stat=FS.stat(pathname);
 if(stat.size!==size)throw Error('Backup extraction incomplete.');
 if(useMount)FS.unmount('/sqg-in');else FS.unlink(archive);
 stage.name='records';emit('Reading active jobs and scheduled visits',30);
 const handle=FS.open(pathname,'r'),block=new Uint8Array(512*1024),decoder=new TextDecoder('utf-8',{fatal:true});
 let carry='',read=0,last=30;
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
 stage.name='analysis';emit('Learning each round from the most recent rota cycle',95);
 if(!state.activeCustomers)throw new BackupDiagnostic('BK10','No active customer records were detected. Check that this is a complete backup from your connected Squeegee account.');
 let liveLookup='not_needed',liveAssignmentCount=0,liveCustomersWithJobs=0;
 if(state.missingGroupJobs>0){
  emit('Matching recurring job IDs to current Squeegee rounds',96);
  const reply=await requestLiveGroups();
  if(reply.ok===true&&Array.isArray(reply.assignments)&&reply.assignments.length<=100000){reconcileLiveGroups(state,reply.assignments);liveLookup='complete';liveAssignmentCount=reply.assignments.length;liveCustomersWithJobs=Number(reply.customersWithJobs)||0;}
  else liveLookup='unavailable';
 }
 const outcome=finishRoundAnalysis(state,groups);
 outcome.summary.liveLookup=liveLookup;outcome.summary.liveAssignmentCount=liveAssignmentCount;outcome.summary.liveCustomersWithJobs=liveCustomersWithJobs;
 return outcome;
}
self.onmessage=async e=>{
 if(e.data?.type==='live-rounds'){if(liveReply){const resolve=liveReply;liveReply=null;resolve(e.data);}return;}
 const stage={name:'file'};
 try{
  const {file,cycleWeeks,groups,areaMode='postcode'}=e.data||{};
  if(!Array.isArray(groups)||!groups.length)throw new BackupDiagnostic('BK11','No current Squeegee groups were loaded. Verify your connection first.');
  const result=await analyze(file,cycleWeeks,groups,stage,areaMode);self.postMessage({type:'complete',result});
 }catch(error){
  // Only fixed messages and numeric sizes/dates are returned. Never echo a
  // raw exception that could contain customer or archive data.
  const d=backupDiagnostic(stage.name,error);
  self.postMessage({type:'error',code:d.code,message:d.message});
 }
};
