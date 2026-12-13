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
