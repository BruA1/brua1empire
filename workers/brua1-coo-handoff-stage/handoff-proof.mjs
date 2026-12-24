// Internal verification adapter. No request body is allowed to assert its own permissions,
// checksum or manifest. The authenticated COO bridge obtains actual bytes + permission facts.
const idOK=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{20,100}$/.test(x);
const encoder=new TextEncoder();
const digest=async b=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',b)),x=>x.toString(16).padStart(2,'0')).join('');
const q=(db,sql,...args)=>db.prepare(sql).bind(...args);
const reject=()=>{throw Error('Independent private Drive evidence missing or invalid')};
const MAX=512*1024, FRESH=3600;
export async function recordVerifiedFile(db,principal,fileId,readPrivateFile,now){
 if(principal?.authenticated!==true||principal.role!=='coo_verifier'||typeof principal.id!=='string'||!idOK(fileId)||typeof readPrivateFile!=='function')reject();
 const f=await readPrivateFile(fileId); // trusted server-side provider, not caller-supplied metadata
 if(f?.fileId!==fileId||f.private!==true||!['text/plain','application/json'].includes(f.mimeType)||!(f.bytes instanceof Uint8Array)||f.bytes.byteLength===0||f.bytes.byteLength>MAX)reject();
 const text=new TextDecoder('utf-8',{fatal:true}).decode(f.bytes);
 if(text.includes('\u0000'))reject();
 let manifest=null;
 if(f.mimeType==='application/json'){
  const value=JSON.parse(text);
  if(!value||typeof value!=='object'||Array.isArray(value))reject();
  // Only allow simple identity/evidence fields, never arbitrary directives.
  if(Object.hasOwn(value,'jobId')){
   if(typeof value.report!=='string'||value.report.trim().length<20||value.report.length>MAX)reject();
   const allowed=['jobId','packageId','stage','inputFile','inputSha','verdict'];
   manifest=Object.fromEntries(allowed.filter(k=>Object.hasOwn(value,k)).map(k=>[k,value[k]]));
   if(Object.values(manifest).some(x=>x!==null&&typeof x!=='string'))reject();
  }
 }
 const sha=await digest(f.bytes);
 await q(db,'INSERT INTO coo_handoff_verified_files VALUES(?,?,?,1,1,?,?) ON CONFLICT DO NOTHING',fileId,sha,now,principal.id,manifest===null?null:JSON.stringify(manifest)).run();
 return {fileId,sha256:sha,private:true,textOnly:true,manifest};
}
export function storedProofVerifier(db,now){
 return async(fileId)=>{
  if(!idOK(fileId))reject();
  const r=await q(db,'SELECT file_id,sha256,private,text_only,manifest FROM coo_handoff_verified_files WHERE file_id=? AND observed_at>? AND observed_at<=? AND observed_at=(SELECT MAX(b.observed_at) FROM coo_handoff_verified_files b WHERE b.file_id=coo_handoff_verified_files.file_id AND b.observed_at<=?) AND NOT EXISTS(SELECT 1 FROM coo_handoff_verified_files b WHERE b.file_id=coo_handoff_verified_files.file_id AND b.observed_at=coo_handoff_verified_files.observed_at AND b.sha256<>coo_handoff_verified_files.sha256) LIMIT 1',fileId,now-FRESH,now,now).first();
  if(!r)reject();return {fileId:r.file_id,sha256:r.sha256,private:r.private===1,textOnly:r.text_only===1,manifest:r.manifest?JSON.parse(r.manifest):null};
 };
}
