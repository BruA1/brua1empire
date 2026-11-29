// Verify the actual mapped private files in production without transmitting audio.
// This checks object identity, byte size and format signatures, not listening QA or rights.
import manifest from "./private-master-key-digests.json" with {type:"json"};
import {HELD_PRODUCTS} from "./paypal-payment-gates.mjs";
import {sha256} from "./production-checkout-service.mjs";
export function validAudioHeader(format,b){
 if(!(b instanceof Uint8Array)||b.length<12)return false;
 if(format==="wav")return String.fromCharCode(...b.slice(0,4))==="RIFF"&&String.fromCharCode(...b.slice(8,12))==="WAVE";
 if(format==="mp3")return String.fromCharCode(...b.slice(0,3))==="ID3"||(b[0]===255&&(b[1]&224)===224&&(b[1]&24)!==8&&(b[1]&6)!==0);
 return false;
}
// Stream actual production objects through Cloudflare's native incremental SHA-256.
// Node fixture tests use the bounded arrayBuffer fallback only.
export async function inspectAudioBytes(object,expectedSize){
 if(!Number.isSafeInteger(expectedSize)||expectedSize<2048||expectedSize>256*1024*1024)throw Error("Asset size outside QA bound");
 if(object.body&&typeof crypto.DigestStream==="function"){
  const digest=new crypto.DigestStream("SHA-256"),reader=object.body.getReader(),writer=digest.getWriter();
  const header=new Uint8Array(12);let count=0;
  const result=digest.digest;result.catch(()=>{});
  try{
   for(;;){
    const {done,value}=await reader.read();if(done)break;
    if(!(value instanceof Uint8Array)||count+value.byteLength>expectedSize)throw Error("Pilot file incomplete or wrong format");
    if(count<12)header.set(value.subarray(0,12-count),count);
    count+=value.byteLength;await writer.write(value);
   }
   await writer.close();
   if(count!==expectedSize)throw Error("Pilot file incomplete or wrong format");
   return {header,count,hash:Array.from(new Uint8Array(await result),b=>b.toString(16).padStart(2,"0")).join("")};
  }catch(e){try{await reader.cancel()}catch{}try{await writer.abort()}catch{}throw e}
  finally{reader.releaseLock();writer.releaseLock()}
 }
 if(expectedSize>48*1024*1024)throw Error("Streaming digest unavailable");
 const bytes=new Uint8Array(await object.arrayBuffer());
 if(bytes.byteLength!==expectedSize)throw Error("Pilot file incomplete or wrong format");
 return {header:bytes.slice(0,12),count:bytes.byteLength,hash:Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),b=>b.toString(16).padStart(2,"0")).join("")};
}

export async function auditPrivateAudio(env){
 if(env.LIVE_CHECKOUT_ENABLED!=="false"||env.CHECKOUT_ROUTES_ENABLED!=="false"||env.REAL_AUDIO_DELIVERY_ENABLED!=="false"||env.LICENSE_ISSUANCE_ENABLED!=="false")throw Error("Release lock required");
 const db=env.ORDERS_DB,bucket=env.INSTRUMENTAL_MASTERS;
 const rows=(await db.prepare("SELECT a.product_id,a.format,a.r2_object_key,a.size_bytes,p.sale_enabled FROM commerce_audio_assets a JOIN commerce_products p ON p.product_id=a.product_id").all()).results;
 if(rows.length!==72||new Set(rows.map(a=>a.product_id)).size!==36||rows.some(a=>a.sale_enabled!==0))throw Error("Unexpected inventory");
 const byId=new Map(manifest.assets.map(a=>[a.product_id+":"+a.format,a.key_sha256]));
 for(let i=0;i<rows.length;i+=8){
  await Promise.all(rows.slice(i,i+8).map(async a=>{
   if(await sha256(a.r2_object_key)!==byId.get(a.product_id+":"+a.format))throw Error("Private mapping mismatch");
   const head=await bucket.head(a.r2_object_key);
   if(!head||head.size!==a.size_bytes||head.size<2048)throw Error("Private size mismatch");
   const part=await bucket.get(a.r2_object_key,{range:{offset:0,length:12}});
   if(!part||!validAudioHeader(a.format,new Uint8Array(await part.arrayBuffer())))throw Error("Private format mismatch");
  }));
 }
 // No rights, listening, or sale flags are modified.
 return {verified:true,tracks:36,mp3:rows.filter(a=>a.format==="mp3").length,wav:rows.filter(a=>a.format==="wav").length,scope:"MAPPED_OBJECT_SIZE_AND_FORMAT_HEADER",paymentsEnabled:false,deliveryEnabled:false};
}

/** Full-object technical verification of the approved first pilot only.
 * No listening, ownership, customer delivery, legal or sale approval implied.
 * The existing admin nonce-protected caller may persist storage-only evidence.
 */
export async function verifyPilotPrivateStorage(env,{expected=manifest.assets,id="BRUA1-INS-0001"}={}){
 if(["LIVE_CHECKOUT_ENABLED","CHECKOUT_ROUTES_ENABLED","REAL_AUDIO_DELIVERY_ENABLED","LICENSE_ISSUANCE_ENABLED"].some(k=>env[k]!=="false"))throw Error("Release lock required");
 if(!/^BRUA1-INS-\d{4}$/.test(id)||HELD_PRODUCTS.includes(id)||expected.filter(a=>a.product_id===id).length!==2)throw Error("Track not in eligible manifest");
 const db=env.ORDERS_DB,bucket=env.INSTRUMENTAL_MASTERS;
 if(!db||!bucket)throw Error("Missing storage bindings");
 const p=await db.prepare("SELECT title,sale_enabled FROM commerce_products WHERE product_id=?").bind(id).first();
 if(!p?.title||p.sale_enabled!==0||(id==="BRUA1-INS-0001"&&p.title!=="108 in the Shade"))throw Error("Unexpected pilot");
 const rows=(await db.prepare("SELECT format,r2_object_key,size_bytes,content_sha256 FROM commerce_audio_assets WHERE product_id=? ORDER BY format").bind(id).all()).results;
 if(rows.length!==2||rows[0].format!=="mp3"||rows[1].format!=="wav")throw Error("Incomplete pilot mapping");
 const verified=[];
 for(const a of rows){
  const match=expected.filter(x=>x.product_id===id&&x.format===a.format);
  if(match.length!==1||await sha256(a.r2_object_key)!==match[0].key_sha256)throw Error("Pilot key mismatch");
  if(!Number.isSafeInteger(a.size_bytes)||a.size_bytes<2048||a.size_bytes>256*1024*1024)throw Error("Pilot exceeds bounded read size");
  const head=await bucket.head(a.r2_object_key);
  const object=await bucket.get(a.r2_object_key);
  if(!head||!object||head.size!==a.size_bytes||object.size!==head.size||!head.etag||object.etag!==head.etag)throw Error("Pilot object changed");
  const {header,count,hash}=await inspectAudioBytes(object,a.size_bytes);
  if(!validAudioHeader(a.format,header))throw Error("Pilot file incomplete or wrong format");
  if(a.format==="wav"&&new DataView(header.buffer,header.byteOffset,header.byteLength).getUint32(4,true)+8!==count)throw Error("WAV declared length mismatch");
  if(a.content_sha256&&a.content_sha256!==hash)throw Error("Pilot content changed from recorded hash");
  verified.push({...a,hash});
 }
 const [mp3,wav]=verified;
 // Both original mappings must still be present and sales locked in this single SQL statement.
 const condition="product_id=? AND ((format='mp3' AND r2_object_key=? AND size_bytes=? AND (content_sha256 IS NULL OR content_sha256=?)) OR (format='wav' AND r2_object_key=? AND size_bytes=? AND (content_sha256 IS NULL OR content_sha256=?)))";
 const args=[id,mp3.r2_object_key,mp3.size_bytes,mp3.hash,wav.r2_object_key,wav.size_bytes,wav.hash];
 const update=await db.prepare("UPDATE commerce_audio_assets SET private_r2_qa_pass=1,content_sha256=CASE format WHEN 'mp3' THEN ? ELSE ? END WHERE "+condition+" AND (SELECT COUNT(*) FROM commerce_audio_assets WHERE "+condition+")=2 AND EXISTS(SELECT 1 FROM commerce_products WHERE product_id=? AND sale_enabled=0)").bind(mp3.hash,wav.hash,...args,...args,id).run();
 if(update.meta?.changes!==2)throw Error("Pilot storage evidence write conflict");
 const readback=(await db.prepare("SELECT format,content_sha256,private_r2_qa_pass FROM commerce_audio_assets WHERE product_id=? ORDER BY format").bind(id).all()).results;
 if(readback.length!==2||readback.some((a,i)=>a.format!==verified[i].format||a.content_sha256!==verified[i].hash||a.private_r2_qa_pass!==1))throw Error("Pilot storage evidence readback failed");
 return {verified:true,files:2,scope:"FULL_OBJECT_READ_HASH_AND_FORMAT",storageQaRecorded:true,paymentsEnabled:false,deliveryEnabled:false};
}
