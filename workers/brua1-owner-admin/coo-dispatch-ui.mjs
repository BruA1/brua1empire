export const dispatchMarkup=`<section class="tile" id="coo-dispatch"><h3>COO Engine — text-only pilot</h3><p>Submit a new text-only assignment to the Approval Center. Only an exact approved revision can enter the local engine. One open pilot per department. Existing inbox commands are not dispatched.</p><form id="coo-dispatch-form"><div class="controls"><label>Department<select id="coo-recipient"><option value="music_production">Music Production</option><option value="daily_affirmations">Daily Affirmations</option></select></label><label>New topic<input id="coo-topic" maxlength="300" required placeholder="A new topic, not a production command"></label></div><div class="controls"><button id="coo-submit" type="submit" class="primary">Request CEO approval</button><button id="coo-refresh" type="button">Refresh pilot receipts</button><a href="#approvals">Review approvals</a></div></form><p id="coo-notice" role="status" aria-live="polite"></p><div id="coo-receipts"></div></section>`;
export const dispatchScript=String.raw`
let cooPending=null,cooBusy=false,cooSeq=0;
const cooLabels={music_production:'Music Production',daily_affirmations:'Daily Affirmations'};
async function loadCooDispatch(){
 const ticket=++cooSeq,box=el('coo-receipts');box.replaceChildren();
 try{
  const data=await commandRequest('/api/coo-dispatch');if(ticket!==cooSeq)return;
  if(!Array.isArray(data.assignments))throw Error('Invalid feed');
  if(!data.assignments.length){box.textContent='No pilot assignments recorded.';return}
  for(const a of data.assignments){
   const card=document.createElement('article');card.className='tile';
   const h=document.createElement('strong');h.textContent=(cooLabels[a.recipient]||'Unknown department')+' — '+a.topic;card.append(h);
   const p=document.createElement('p');
   const state=a.decision==='approved'?(a.state==='offered'?'Approved in local ledger; waiting for claim':a.state?('Local ledger: '+a.state):'CEO approved; awaiting local import'):a.decision||'Awaiting CEO approval';
   p.textContent=state+(a.state==='completed'?' · '+a.evidence_count+' evidence record(s) reported; QA not independently verified':'')+(a.received_at?' · receipt '+date(a.received_at)+' CT':'');card.append(p);
   const id=document.createElement('small');id.textContent=a.id+' · revision '+a.revision;card.append(id);box.append(card);
  }
 }catch{if(ticket===cooSeq)box.textContent='COO dispatch unavailable. No delivery or empty queue inferred.'}
}
el('coo-dispatch-form').addEventListener('submit',async e=>{
 e.preventDefault();if(cooBusy)return;
 const topic=el('coo-topic').value.trim(),recipient=el('coo-recipient').value,signature=JSON.stringify([recipient,topic]);
 if(!topic)return;
 if(cooPending&&cooPending.signature!==signature){el('coo-notice').textContent='Prior request unconfirmed. Restore the original topic and department and retry.';return}
 if(!cooPending)cooPending={signature,requestId:crypto.randomUUID()};
 cooBusy=true;el('coo-submit').disabled=true;
 try{
  const response=await fetch('/api/coo-dispatch',{method:'POST',credentials:'same-origin',cache:'no-store',redirect:'error',headers:{'Content-Type':'application/json'},body:JSON.stringify({topic,recipient,requestId:cooPending.requestId})});
  if(response.status===400||response.status===409){cooPending=null;el('coo-notice').textContent='Request rejected: use a new topic and ensure no open pilot exists for this department.';return}
  if(!response.ok)throw Error('Unconfirmed');const result=await response.json();
  if(!result.assignment?.id)throw Error('Unconfirmed');
  cooPending=null;el('coo-topic').value='';el('coo-notice').textContent='Request recorded. Review and approve the exact revision in Approval Center; not yet dispatched.';
  await Promise.allSettled([loadCooDispatch(),loadApprovals()]);
 }catch{el('coo-notice').textContent='Request not confirmed. Refresh receipts and retry the original topic. One open pilot per department; use Approval Center to reject an unneeded pending request.'}
 finally{cooBusy=false;el('coo-submit').disabled=false}
});
el('coo-refresh').onclick=loadCooDispatch;
loadCooDispatch();
`;
