// Call only after existing owner authentication and origin validation.
export async function approvals(request,env,origin){
 const reply=(status,data)=>({status,data});
 if(env.OS_COMMANDS_ENABLED!=='true'||!env.COMMAND_DB||env.COMMAND_DB===env.NETWORK_DB)return reply(503,{error:'Approval storage unavailable'});
 if(request.headers.get('Sec-Fetch-Site')==='cross-site')return reply(403,{error:'Origin not allowed'});
 const db=env.COMMAND_DB;
 try{
 if(request.method==='GET'){
 // Pending decisions first, then urgency, then deterministic revision order.
 const url=new URL(request.url),raw=url.searchParams.get('page')??'1';
 if([...url.searchParams.keys()].some(k=>k!=='page')||url.searchParams.getAll('page').length>1||!/^([1-9][0-9]{0,3})$/.test(raw))return reply(400,{error:'Invalid approval page'});
 const page=Number(raw),offset=(page-1)*100;
 const rows=await db.prepare("SELECT r.id,r.revision,r.title,r.scope,r.created_at AS createdAt,d.decision,d.decided_at AS decidedAt, SUM(CASE WHEN d.decision IS NULL THEN 1 ELSE 0 END) OVER () AS pendingTotal, COUNT(*) OVER () AS total FROM os_approval_requests r LEFT JOIN os_approval_decisions d ON r.id=d.id AND r.revision=d.revision ORDER BY CASE WHEN d.decision IS NULL THEN 0 ELSE 1 END, CASE WHEN d.decision IS NULL AND r.scope LIKE 'Department: % | Priority: urgent | Source: %' THEN 0 WHEN d.decision IS NULL AND r.scope LIKE 'Department: % | Priority: high | Source: %' THEN 1 WHEN d.decision IS NULL AND r.scope LIKE 'Department: % | Priority: low | Source: %' THEN 3 ELSE 2 END,r.created_at DESC,r.id,r.revision LIMIT 100 OFFSET ?").bind(offset).all();
 const first=rows.results[0]??await db.prepare("SELECT COUNT(*) AS total, COALESCE(SUM(CASE WHEN d.decision IS NULL THEN 1 ELSE 0 END),0) AS pendingTotal FROM os_approval_requests r LEFT JOIN os_approval_decisions d ON r.id=d.id AND r.revision=d.revision").bind().first();
 const integrations=await db.prepare("SELECT r.id,r.revision,d.decision,d.decided_at AS decidedAt FROM os_approval_requests r LEFT JOIN os_approval_decisions d ON r.id=d.id AND r.revision=d.revision WHERE r.revision='v1' AND r.id IN ('central-brain','paypal','metricool','agent-execution')").bind().all();
 return reply(200,{page,pageSize:100,pendingTotal:first?.pendingTotal??0,total:first?.total??0,integrationApprovals:integrations.results,approvals:rows.results.map(({pendingTotal,total,...row})=>row)});
 }
 if(request.method!=='POST')return reply(405,{error:'Method not allowed'});
 if(request.headers.get('Origin')!==origin||!/^application\/json(?:;|$)/i.test(request.headers.get('Content-Type')||''))return reply(403,{error:'Origin or content type not allowed'});
 const reader=request.body?.getReader();if(!reader)return reply(400,{error:'Missing body'});
 let size=0;const parts=[];try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>4096){await reader.cancel();return reply(413,{error:'Body too large'});}parts.push(value);}}finally{reader.releaseLock();}
 const bytes=new Uint8Array(size);let offset=0;for(const part of parts){bytes.set(part,offset);offset+=part.length;}
 let data;try{data=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));}catch{return reply(400,{error:'Invalid JSON'});}
 if(!data||typeof data!=='object'||Array.isArray(data)||Object.keys(data).sort().join(',')!=='decision,id,revision'||!['approved','rejected','changes_requested'].includes(data.decision)||typeof data.id!=='string'||typeof data.revision!=='string'||! /^[a-zA-Z0-9_-]{1,128}$/.test(data.id)||! /^[a-zA-Z0-9_.-]{1,128}$/.test(data.revision))return reply(400,{error:'Invalid decision'});
 await db.prepare("INSERT INTO os_approval_decisions(id,revision,decision,decided_at) SELECT id,revision,?,? FROM os_approval_requests WHERE id=? AND revision=? ON CONFLICT(id,revision) DO NOTHING").bind(data.decision,Math.floor(Date.now()/1000),data.id,data.revision).run();
 const row=await db.prepare("SELECT decision,decided_at AS decidedAt FROM os_approval_decisions WHERE id=? AND revision=?").bind(data.id,data.revision).first();
 if(!row)return reply(404,{error:'Approval request not found'});
 if(row.decision!==data.decision)return reply(409,{error:'Revision already decided'});
 return reply(200,{id:data.id,revision:data.revision,...row});
 }catch{return reply(503,{error:'Approval storage unavailable'});}
}
