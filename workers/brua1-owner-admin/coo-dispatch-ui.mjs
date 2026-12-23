export const dispatchMarkup=`<section class="tile" id="coo-dispatch"><h3>COO Engine — approved cloud assignments</h3><p>Submit a new text-only assignment to the Approval Center. Only an exact approved, non-revoked revision can enter the engine. One open pilot per department. Existing inbox commands are not dispatched.</p><form id="coo-dispatch-form"><div class="controls"><label>Department<select id="coo-recipient"><option value="music_production">Music Production</option><option value="daily_affirmations">Daily Affirmations</option><option value="quality_control" disabled>QA &amp; Compliance</option><option value="music_theory" disabled>Music Theory Production</option><option value="publishing" disabled>Publishing &amp; Scheduling</option><option value="digital_asset" disabled>Digital Asset &amp; Rights</option><option value="amazon_kdp" disabled>Amazon KDP &amp; Affiliate</option><option value="audience" disabled>Audience Intelligence &amp; Analytics</option><option value="website_seo" disabled>Website &amp; SEO</option></select></label><label>New topic<input id="coo-topic" maxlength="300" required placeholder="Enter the exact target shown below"></label></div><p id="coo-format">Enter a new educational or affirmation topic.</p><div class="controls"><button id="coo-submit" type="submit" class="primary">Request CEO approval</button><button id="coo-refresh" type="button">Refresh dispatch receipts</button><a href="#approvals">Review approvals</a></div></form><p id="coo-notice" role="status" aria-live="polite"></p><div id="coo-receipts"></div></section>`;
export const dispatchScript=String.raw`
let cooPending=null,cooBusy=false,cooSeq=0;
const cooLabels={music_production:'Music Production',daily_affirmations:'Daily Affirmations',quality_control:'QA & Compliance',music_theory:"Music Theory Production",publishing:"Publishing & Scheduling",digital_asset:"Digital Asset & Rights",amazon_kdp:"Amazon KDP & Affiliate",audience:"Audience Intelligence & Analytics",website_seo:"Website & SEO"};
const cooFormats={music_production:'New educational topic',daily_affirmations:'New affirmation topic',quality_control:'Drive file ID: <ID>; SHA-256: <hash>',music_theory:'Writer task ID: <ID>; Drive file ID: <ID>; SHA-256: <hash>',publishing:'Metricool record ID: <ID>; Brand: music (or affirmations)',digital_asset:'Drive file ID: <ID>; SHA-256: <hash>',amazon_kdp:'ASIN: <10-character ASIN>',audience:'Date range: YYYY-MM-DD to YYYY-MM-DD',website_seo:'Public page: https://brua1.com/shop'};
function showCooFormat(){el('coo-format').textContent=cooFormats[el('coo-recipient').value]||''}
el('coo-recipient').addEventListener('change',showCooFormat);
async function loadCooDispatch(){
 const ticket=++cooSeq,box=el('coo-receipts');box.replaceChildren();
 try{
  const data=await commandRequest('/api/coo-dispatch');if(ticket!==cooSeq)return;
  if(!Array.isArray(data.assignments)||!Array.isArray(data.available_recipients))throw Error('Invalid feed');
  const select=el('coo-recipient');for(const option of select.options)option.disabled=!data.available_recipients.includes(option.value);
  if(select.selectedOptions[0]?.disabled)select.value=data.available_recipients[0]||'';
  showCooFormat();
  if(!data.assignments.length){box.textContent='No assignments recorded.';return}
  for(const a of data.assignments){
   const card=document.createElement('article');card.className='tile';
   const h=document.createElement('strong');h.textContent=(cooLabels[a.recipient]||'Unknown department')+' — '+a.topic;card.append(h);
   const p=document.createElement('p');
   const state=a.revoked_at!=null?('Revoked: '+(a.revocation_reason||'revoked')):a.decision==='approved'?(a.state==='offered'?'Offered; waiting for department claim':a.state?('Recorded receipt: '+a.state):'CEO approved; waiting for broker intake'):a.decision||'Awaiting CEO approval';
   p.textContent=state+(a.revoked_at==null&&a.state==='completed'?' · '+a.evidence_count+' evidence record(s) reported; QA not independently verified':'')+(a.received_at?' · receipt '+date(a.received_at)+' CT':'');card.append(p);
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
