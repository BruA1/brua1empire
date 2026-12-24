// Trusted connector adapter. Provider functions execute on the COO-side verified
// integration, never as bot-callable methods or from arbitrary URLs.
const mimeTypes=new Set(['text/plain','application/json']);
const idOK=id=>typeof id==='string'&&/^[A-Za-z0-9_-]{20,100}$/.test(id);
const hashOK=s=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s);
const MAX=512*1024;
const sha=async b=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',b)),x=>x.toString(16).padStart(2,'0')).join('');
const fail=()=>{throw Error('Private Drive source not verified')};
function safe(m,id){
 return m?.id===id&&mimeTypes.has(m.mime_type)&&m.shared===false&&!m.drive_id&&m.source_visibility_status==='permission_metadata_available'&&Array.isArray(m.permissions)&&m.permissions.length===1&&m.permissions[0].type==='user'&&m.permissions[0].role==='owner'&&hashOK(m.sha256_checksum)&&typeof m.modified_time==='string'&&Number.isSafeInteger(Number(m.size))&&Number(m.size)>0&&Number(m.size)<=MAX
}
export function connectorReader({getMetadata,readBytes}){
 if(typeof getMetadata!=='function'||typeof readBytes!=='function')fail();
 return async id=>{
  if(!idOK(id))fail();
  const before=await getMetadata(id);if(!safe(before,id))fail();
  // readBytes binds identity at the connector; returned content must be raw same-version bytes.
  const actual=await readBytes(id);
  if(actual?.id!==id||actual.mimeType!==before.mime_type||!(actual.bytes instanceof Uint8Array)||actual.bytes.byteLength!==Number(before.size)||await sha(actual.bytes)!==before.sha256_checksum)fail();
  const after=await getMetadata(id);
  if(!safe(after,id)||after.sha256_checksum!==before.sha256_checksum||after.modified_time!==before.modified_time||after.size!==before.size||after.mime_type!==before.mime_type)fail();
  return {fileId:id,bytes:actual.bytes,mimeType:before.mime_type,private:true};
 };
}
