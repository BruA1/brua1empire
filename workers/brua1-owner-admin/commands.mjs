// Owner-only submission and readback. This module never executes instructions.
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const recipients=new Set(['boss','website_admin']);
const actions=new Set(['dashboard_review','dashboard_fix','status_report','direct_command']);
const columns='id, request_id AS requestId, recipient, action, instructions, status, created_at AS createdAt, updated_at AS updatedAt';
const readColumns='c.id, c.request_id AS requestId, c.recipient, c.action, c.instructions, c.status, c.created_at AS createdAt, c.updated_at AS updatedAt, r.result AS result, COALESCE(r.attempts,0) AS attempts';
const readFrom=' FROM os_commands c LEFT JOIN os_agent_runs r ON r.command_id=c.id';
const response=(r,status)=>({data:r,status});
const error=(message,status)=>response({error:message},status);
async function readBody(request){
 if(!/^application\/json(?:\s*;|$)/i.test(request.headers.get('Content-Type')||''))return null;
 if(Number(request.headers.get('Content-Length')||0)>10000||!request.body)return null;
 const reader=request.body.getReader();let size=0;const parts=[];
 try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>10000){await reader.cancel();return null;}parts.push(value);}
 const bytes=new Uint8Array(size);let i=0;for(const part of parts){bytes.set(part,i);i+=part.byteLength;}
 return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
 }catch{return null;}finally{reader.releaseLock();}
}
export async function commands(request,env,origin,now=Math.floor(Date.now()/1000)){
 const url=new URL(request.url),path=url.pathname;
 if(request.headers.get('Sec-Fetch-Site')==='cross-site')return error('Origin not allowed',403);
 if(request.method==='POST'&&request.headers.get('Origin')!==origin)return error('Origin not allowed',403);
 if(env.OS_COMMANDS_ENABLED!=='true'||!env.COMMAND_DB||env.COMMAND_DB===env.NETWORK_DB)return error('Command service unavailable',503);
 const db=env.COMMAND_DB;
 try{
 // Additive flag preserves the original action constraint and every existing command/event.
 const schema=await db.prepare('PRAGMA table_info(os_commands)').bind().all();
 const directReady=schema.results.some(c=>c.name==='direct_command');
 const publicColumns=directReady?columns.replace('recipient, action,','recipient, CASE WHEN direct_command=1 THEN \'direct_command\' ELSE action END AS action,'):columns;
 const publicReadColumns=directReady?readColumns.replace('c.action,','CASE WHEN c.direct_command=1 THEN \'direct_command\' ELSE c.action END AS action,'):readColumns;
 if(request.method==='GET'){
  // Keep queued commands readable during the additive migration; do not invent execution results.
  const runtime=await db.prepare("SELECT name FROM sqlite_master WHERE type=? AND name=?").bind("table","os_agent_runs").first();
  const projection=runtime?publicReadColumns:publicColumns;
  const source=runtime?readFrom:' FROM os_commands';
  if(path==='/api/commands'){
   const raw=url.searchParams.get('limit')??'50';if(!/^[1-9][0-9]?$|^100$/.test(raw)||Number(raw)>50)return error('Invalid limit',400);
   const rows=await db.prepare('SELECT '+projection+source+(runtime?' ORDER BY c.created_at DESC,c.id DESC LIMIT ?':' ORDER BY created_at DESC,id DESC LIMIT ?')).bind(Number(raw)).all();
   return response({commands:rows.results},200);
  }
  const id=path.slice('/api/commands/'.length);
  if(!UUID.test(id))return error('Not found',404);
  const row=await db.prepare('SELECT '+projection+source+(runtime?' WHERE c.id=?':' WHERE id=?')).bind(id).first();
  return row?response(row,200):error('Not found',404);
 }
 if(request.method!=='POST'||path!=='/api/commands')return error('Method not allowed',405);
 const body=await readBody(request);
 if(!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).sort().join(',')!=='action,instructions,recipient,requestId'||!recipients.has(body.recipient)||!actions.has(body.action)||typeof body.requestId!=='string'||!UUID.test(body.requestId)||typeof body.instructions!=='string')return error('Invalid command',400);
 const instructions=body.instructions.trim();
 if(!instructions||instructions.length>2000||/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(instructions)||/-----BEGIN |\b(?:Bearer\s+\S+|gh[pousr]_[A-Za-z0-9]+|sk-[A-Za-z0-9_-]{16,}|(?:password|api[_ -]?key|secret|token)\s*[:=]\s*\S+)/i.test(instructions))return error('Invalid command: do not include credentials',400);
 const isDirect=body.action==='direct_command';
 if(isDirect&&!directReady)return error('Direct command storage not ready',503);
 const requestId=body.requestId.toLowerCase();
 const find=()=>db.prepare('SELECT '+publicColumns+' FROM os_commands WHERE request_id=?').bind(requestId).first();
 const same=row=>row.recipient===body.recipient&&row.action===body.action&&row.instructions===instructions;
 const accepted=row=>response({id:row.id,status:row.status,createdAt:row.createdAt},202);
 const existing=await find();if(existing)return same(existing)?accepted(existing):error('Request ID conflict',409);
 const id=crypto.randomUUID();
 // Single statement rate gate and unique request key, so retries and concurrent inserts cannot duplicate work.
 const fields='id,request_id,recipient,action,instructions,status,created_at,updated_at';
 const values=[id,requestId,body.recipient,isDirect?'status_report':body.action,instructions,now,now];
 await db.prepare("INSERT INTO os_commands("+fields+(directReady?',direct_command':'')+") SELECT ?,?,?,?,?,'queued',?,?"+(directReady?',?':'')+" WHERE (SELECT count(*) FROM os_commands WHERE created_at>?)<10 ON CONFLICT(request_id) DO NOTHING").bind(...values,...(directReady?[isDirect?1:0]:[]),now-60).run();
 const row=await find();if(!row)return error('Too many commands; retry later',429);
 return same(row)?accepted(row):error('Request ID conflict',409);
 }catch{return error('Command service unavailable',503);}
}
