import {intake,verifySubmitted,sweepHandoffs} from './handoff.mjs';
import {storedProofVerifier} from './handoff-proof.mjs';
const q=(db,sql,...a)=>db.prepare(sql).bind(...a);
// Scheduled trusted worker drains bounded, data-only rows. The connector verifies private
// file bytes + metadata and writes proof rows, never grants, approvals, or completion events.
export async function reconcileHandoffs(db,now){
 await sweepHandoffs(db,now);
 const verify=storedProofVerifier(db,now);
 const control=await q(db,'SELECT enabled FROM cloud_coo_control WHERE singleton=1').first();
 if(control?.enabled!==1)return {accepted:0,verified:0,held:0};
 let accepted=0,verified=0,held=0;
 const inbox=(await q(db,"SELECT * FROM coo_handoff_intake_inbox WHERE status='received' AND received_at<=? ORDER BY received_at,id LIMIT 12",now).all()).results;
 for(const row of inbox){
  try{
   // Only exact independently verified artifact, current grant, and typed scope proceed.
   const x=await intake(db,{role:'coo_intake',authenticated:true,id:'verified-connector-bridge'},{grantId:row.grant_id,writer:row.writer,sourceTask:row.source_task,file:row.file_id,sha:row.sha256},verify,now);
   const r=await q(db,"UPDATE coo_handoff_intake_inbox SET status='accepted',result_id=?,checked_at=? WHERE id=? AND status='received'",x.id,now,row.id).run();
   accepted+=r.meta?.changes??0;
  }catch{
   // Brief verification lag is not a permanent failure. An expired/revoked grant
   // or evidence still unavailable after the allowed window is held; never fake a receipt.
   const g=await q(db,"SELECT g.expires_at,g.epoch,r.revoked_at,c.fresh_after FROM coo_handoff_grants g LEFT JOIN coo_handoff_revocations r ON r.grant_id=g.id JOIN cloud_coo_control c ON c.singleton=1 WHERE g.id=?",row.grant_id).first();
   if(!g||g.expires_at<=now||g.revoked_at!=null||g.epoch!==g.fresh_after||row.received_at+93600<=now){
    const r=await q(db,"UPDATE coo_handoff_intake_inbox SET status='held',checked_at=? WHERE id=? AND status='received'",now,row.id).run();held+=r.meta?.changes??0;
   }
  }
 }
 const submitted=(await q(db,"SELECT id FROM coo_handoff_jobs WHERE state='awaiting_verification' AND expires_at>? ORDER BY updated_at,id LIMIT 12",now).all()).results;
 for(const row of submitted){try{await verifySubmitted(db,{role:'coo_verifier',authenticated:true,id:'verified-connector-bridge'},row.id,verify,now);verified++;}catch{/* wait for exact independent proof; expiry sweeper closes */}}
 return {accepted,verified,held};
}
