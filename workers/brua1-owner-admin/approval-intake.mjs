// Authenticated owner intake. Shared persistence for a future separately authorized producer.
// No decision, publishing, payment, deployment or agent execution is performed here.
const departments=new Set(['qa','content','publishing','marketing','amazon','membership','development','operations']);
const priorities=new Set(['low','normal','high','urgent']);
const slug=/^[A-Za-z0-9_-]{1,80}$/;
const revision=/^[a-f0-9]{40}$|^[a-f0-9]{64}$/;
const sensitive=/-----BEGIN |\b(?:Bearer\s+\S+|gh[pousr]_[A-Za-z0-9]+|sk-[A-Za-z0-9_-]{16,}|(?:password|api[_ -]?key|secret|token)\s*[:=]\s*\S+)/i;
const text=(v,max)=>typeof v==='string'&&v.trim()===v&&v.length>0&&v.length<=max&&!/[\u0000-\u001f\u007f]/.test(v)&&!sensitive.test(v);
const result=(status,data)=>({status,data});
export async function storeRequest(db,data,now=Math.floor(Date.now()/1000)){
 if(!data||typeof data!=='object'||Array.isArray(data)||Object.keys(data).sort().join(',')!=='action,department,evidence,priority,revision,sourceId,title'||!departments.has(data.department)||!priorities.has(data.priority)||typeof data.sourceId!=='string'||!slug.test(data.sourceId)||typeof data.revision!=='string'||!revision.test(data.revision)||!text(data.title,160)||!text(data.action,500)||!text(data.evidence,800))return result(400,{error:'Invalid request: exact SHA, source ID, scope and evidence required'});
 const id='intake-'+data.department+'-'+data.sourceId.toLowerCase();
 const scope='Department: '+data.department+' | Priority: '+data.priority+' | Source: '+data.sourceId.toLowerCase()+' | Requested action: '+data.action+' | Evidence reference: '+data.evidence;
 // Immutable existing request; a changed scope for the same revision conflicts, never overwrites.
 const find=()=>db.prepare('SELECT id,revision,title,scope FROM os_approval_requests WHERE id=? AND revision=?').bind(id,data.revision).first();
 const same=row=>row.title===data.title&&row.scope===scope;
 const existing=await find();
 if(existing)return same(existing)?result(200,{id,revision:data.revision,recorded:true}):result(409,{error:'Request revision conflict'});
 await db.prepare('INSERT INTO os_approval_requests(id,revision,title,scope,created_at) SELECT ?,?,?,?,? WHERE (SELECT count(*) FROM os_approval_requests WHERE id LIKE ? AND created_at>?)<20 ON CONFLICT(id,revision) DO NOTHING').bind(id,data.revision,data.title,scope,now,'intake-%',now-60).run();
 const row=await find();
 if(!row)return result(429,{error:'Intake rate limit reached'});
 return same(row)?result(200,{id,revision:data.revision,recorded:true}):result(409,{error:'Request revision conflict'});
}
export async function approvalIntake(request,env,origin){
 if(request.method!=='POST')return result(405,{error:'Method not allowed'});
 if(request.headers.get('Origin')!==origin||request.headers.get('Sec-Fetch-Site')==='cross-site'||!/^application\/json(?:\s*;|$)/i.test(request.headers.get('Content-Type')||''))return result(403,{error:'Origin or content type not allowed'});
 if(env.OS_COMMANDS_ENABLED!=='true'||!env.COMMAND_DB||env.COMMAND_DB===env.NETWORK_DB)return result(503,{error:'Intake unavailable'});
 if(!request.body)return result(400,{error:'Missing request'});
 const reader=request.body.getReader();let size=0;const parts=[];
 try{
  while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>8192){await reader.cancel();return result(413,{error:'Body too large'});}parts.push(value);}
  const bytes=new Uint8Array(size);let offset=0;for(const p of parts){bytes.set(p,offset);offset+=p.byteLength;}
  let data;try{data=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));}catch{return result(400,{error:'Invalid JSON'});}
  return await storeRequest(env.COMMAND_DB,data);
 }catch{return result(503,{error:'Intake unavailable'});}finally{reader.releaseLock();}
}
