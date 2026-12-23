const q=(db,sql,...args)=>db.prepare(sql).bind(...args);
export async function wakeSEO(env,now,send=fetch) {
 if(env.COO_SEO_WEBHOOK_ENABLED!=='true'||!env.COO_STAGE_DB||!env.COO_SEO_WEBHOOK_URL||!env.COO_SEO_WEBHOOK_KEY||!env.COO_SEO_WEBHOOK_HOST)return {state:'disabled'};
 let u;
 try {u=new URL(env.COO_SEO_WEBHOOK_URL)} catch {return {state:'invalid_configuration'}}
 if(u.protocol!=='https:'||u.hostname!==env.COO_SEO_WEBHOOK_HOST||u.port||u.username||u.password||u.hash||u.pathname==='/'||!/^[^\s\x00-\x1f]{16,2048}$/.test(env.COO_SEO_WEBHOOK_KEY))return {state:'invalid_configuration'};
 const db=env.COO_STAGE_DB;
 const row=await q(db,`INSERT INTO cloud_coo_webhook_outbox(task_id,revision,attempted_at,state,updated_at)
 SELECT t.id,t.revision,?,'attempting',? FROM cloud_coo_tasks t
 JOIN cloud_coo_live_pilot_allowlist a ON a.id=t.id AND a.revision=t.revision
 JOIN os_approval_decisions d ON d.id=t.id AND d.revision=t.revision AND d.decision='approved' AND d.decided_at=t.approved_at
 JOIN cloud_coo_control c ON c.singleton=1 AND c.enabled=1 AND c.fresh_after>0 AND t.approved_at>=c.fresh_after
 WHERE t.department='website_seo_management' AND t.state='offered' AND t.event_id=1 AND t.expires_at>? AND a.expires_at>=t.expires_at
 AND NOT EXISTS(SELECT 1 FROM cloud_coo_revocations v WHERE v.id=t.id)
 AND NOT EXISTS(SELECT 1 FROM cloud_coo_webhook_outbox o WHERE o.task_id=t.id)
 ORDER BY t.approved_at,t.id LIMIT 1 ON CONFLICT(task_id) DO NOTHING RETURNING task_id,revision`,now,now,now+120).first();
 if(!row)return {state:'no_task'};
 let state='ambiguous',status=null;
 try {
  const res=await send(u.href,{method:'POST',headers:{'Authorization':'Bearer '+env.COO_SEO_WEBHOOK_KEY,'Content-Type':'application/json'},body:JSON.stringify({task_id:row.task_id,revision:row.revision,source:'BruA1-COO'}),redirect:'error',signal:AbortSignal.timeout(10000)});
  status=res.status;state=status===200?'accepted':'rejected';
  try {await res.body?.cancel()} catch {}
 } catch {}
 await q(db,"UPDATE cloud_coo_webhook_outbox SET state=?,status_code=?,updated_at=? WHERE task_id=? AND revision=? AND state='attempting'",state,status,Math.floor(Date.now()/1000),row.task_id,row.revision).run();
 return {state,status};
}

