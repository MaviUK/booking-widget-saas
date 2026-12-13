import test from 'node:test';
import assert from 'node:assert/strict';
import {findBackupDataFile,MAX_DATA,backupDiagnostic,BackupDiagnostic} from '../assets/backup-archive-safety.js';
const lines=size=>['Path = /sqg-in/private-backup.sqg','Type = 7z','----------','Path = data-2026-12-12-12-02-20.json','Size = '+size,'Encrypted = -','Folder = -'];
test('supports unpacked native files up to 500 MB without changing compressed limit',()=>{
 assert.equal(MAX_DATA,500000000);
 assert.deepEqual(findBackupDataFile(lines(420000000)),{name:'data-2026-12-12-12-02-20.json',size:420000000,asOf:'2026-12-12'});
 assert.equal(findBackupDataFile(lines(MAX_DATA)).size,MAX_DATA);
 assert.throws(()=>findBackupDataFile(lines(MAX_DATA+1000000)),e=>e.code==='BK05'&&e.message.includes('501.0 MB'));
});
test('invalid or ambiguous archive members and encrypted data are rejected',()=>{
 for(const l of [[],['Path = ../data-2026-12-12-12-02-20.json','Size = 100'],[...lines(100),...lines(100)],lines(-1),lines(100).map(x=>x==='Encrypted = -'?'Encrypted = +':x)]){
  assert.throws(()=>findBackupDataFile(l),e=>e.code==='BK04');
 }
});
test('diagnostics classify actual stages without disclosing raw exception details',()=>{
 const err=Error('private customer name / address or archive path');
 assert.equal(backupDiagnostic('decoder',err).code,'BK02');
 assert.equal(backupDiagnostic('list',err).code,'BK03');
 assert.equal(backupDiagnostic('extract',err).code,'BK06');
 assert.equal(backupDiagnostic('records',err).code,'BK07');
 assert.ok(!JSON.stringify(backupDiagnostic('records',err)).includes('private'));
 assert.deepEqual(backupDiagnostic('metadata',new BackupDiagnostic('BK05','Safe size diagnostic')),{code:'BK05',message:'Safe size diagnostic'});
});
