// Safe, aggregate-only diagnostics. Never include raw archive paths, parser
// exceptions or other text supplied by the archive in a user-facing message.
export const MAX_ARCHIVE=65000000,MAX_DATA=500000000;
export class BackupDiagnostic extends Error{
 constructor(code,message){super(message);this.code=code;}
}
const fail=(code,message)=>{throw new BackupDiagnostic(code,message);};
const mb=bytes=>(bytes/1000000).toFixed(1);
export function findBackupDataFile(lines){
 const members=[];let current=null;
 for(const raw of lines){
  for(const line of String(raw).split(/\r?\n/)){
   if(line.startsWith('Path = ')){if(current)members.push(current);current={name:line.slice(7)};}
   else if(current&&line.startsWith('Size = '))current.size=Number(line.slice(7));
   else if(current&&line.startsWith('Folder = '))current.folder=line.slice(9);
   else if(current&&line.startsWith('Encrypted = '))current.encrypted=line.slice(12);
  }
 }
 if(current)members.push(current);
 const candidates=members.filter(m=>/^data-\d{4}-\d{2}-\d{2}-\d{2}-\d{2}-\d{2}\.json$/.test(m.name)&&m.folder!=='+');
 if(candidates.length!==1)fail('BK04','Cannot find exactly one dated Squeegee data file in this archive. Export a fresh native .sqg backup.');
 const m=candidates[0];
 if(m.encrypted==='+')fail('BK04','This backup data file is encrypted. Use an unencrypted native Squeegee export.');
 if(!Number.isSafeInteger(m.size)||m.size<1)fail('BK04','The archive did not report a valid unpacked data size.');
 if(m.size>MAX_DATA)fail('BK05','The backup expands to '+mb(m.size)+' MB, above the 500 MB unpacked data limit. No data was imported.');
 return {name:m.name,size:m.size,asOf:m.name.slice(5,15)};
}
export const expandedSizeLabel=bytes=>mb(bytes)+' MB';
export function backupDiagnostic(stage,error){
 if(error instanceof BackupDiagnostic)return {code:error.code,message:error.message};
 const stages={
  file:['BK01','Could not read the selected .sqg file. Select it again from Downloads.'],
  decoder:['BK02','The local 7-Zip reader could not start. Refresh this page; if it still fails, try Chrome or a computer.'],
  list:['BK03','The backup could not be opened or listed. Export a fresh .sqg file and retry.'],
  metadata:['BK04','The backup has unsupported archive contents. Export a recent native .sqg backup.'],
  extract:['BK06','The backup could not be unpacked on this device. Try on a computer with more available memory.'],
  records:['BK07','The extracted file contains an unsupported or unreadable Squeegee data record. No data was imported.'],
  analysis:['BK08','Could not complete round detection from the extracted records. No saved scheduling rules were changed.']
 };
 const [code,message]=stages[stage]||stages.analysis;
 return {code,message};
}
