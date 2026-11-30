// Transport only: caller supplies an authorized execution function. No model or shell execution.
export async function runOne({origin,expectedOrigin,expectedRecipient,credential,execute,transport=fetch,now=()=>Math.floor(Date.now()/1000)}){
 if(typeof origin!=='string'||!/^https:\/\/[a-z0-9.-]+$/.test(origin)||origin!==expectedOrigin||!['boss','website_admin'].includes(expectedRecipient)||typeof credential!=='string'||!/^[A-Za-z0-9_-]{43,128}$/.test(credential)||typeof execute!=='function')throw Error('Invalid runner configuration');
 async function post(path,body){
  const response=await transport(origin+path,{method:'POST',redirect:'error',headers:{Authorization:'Bearer '+credential,'Content-Type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(15000)});
  if(!response.ok)throw Error('Gateway request failed: '+response.status);
  return response.json();
 }
 const {command}=await post('/claim',{});
 if(command===null)return {status:'idle'};
 if(!command||command.recipient!==expectedRecipient||!['dashboard_review','dashboard_fix','status_report'].includes(command.action)||typeof command.instructions!=='string'||!command.instructions.trim()||command.instructions.length>2000||!Number.isSafeInteger(command.leaseUntil)||command.leaseUntil<=now()||!Number.isSafeInteger(command.attempts)||command.attempts<1||command.attempts>3||! /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(command.id)||! /^[a-f0-9]{64}$/.test(command.leaseToken))throw Error('Invalid claimed command');
 const lease={id:command.id,leaseToken:command.leaseToken};
 const started=await post('/start',lease);
 if(started.status!=='in_progress'||started.id!==command.id||!Number.isSafeInteger(started.leaseUntil)||started.leaseUntil!==command.leaseUntil||started.leaseUntil<=now())throw Error('Start not confirmed');
 let outcome;
 try{outcome=await execute({id:command.id,recipient:command.recipient,action:command.action,instructions:command.instructions});}catch{outcome={status:'blocked',result:'Execution failed; review before retry.'};}
 if(!outcome||!['completed','blocked','failed','approval_required'].includes(outcome.status)||typeof outcome.result!=='string'||!outcome.result.trim()||outcome.result.length>4000)outcome={status:'blocked',result:'Invalid execution result; review required.'};
 if(command.leaseUntil<=now())throw Error('Execution lease expired; outcome unconfirmed');
 const finished=await post('/finish',{...lease,status:outcome.status,result:outcome.result});
 if(finished.id!==command.id||finished.status!==outcome.status)throw Error('Finish not confirmed');
 return {id:command.id,status:finished.status};
}
