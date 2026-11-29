// Transactional mail only. Credentials stay in encrypted Worker secrets.
const endpoint="https://cpaas.zoho.com/v1.1/email",sender="brua1@brua1.com";
export async function sendZohoMail(env,{recipient,subject,text,reference,attachment},transport){
 const raw=typeof env.ZOHO_SEND_MAIL_TOKEN==="string"?env.ZOHO_SEND_MAIL_TOKEN.trim():"";
 const key=raw.replace(/^Zoho-enczapikey\s+/i,"");
 if(!key||/\s/.test(key)||key.length>4096)return {accepted:false,code:"ZOHO_KEY_MISSING_OR_INVALID"};
 if(!/^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/.test(recipient)||recipient.length>254||!/^[A-Za-z0-9_-]{1,100}$/.test(reference)||typeof subject!=="string"||/[\r\n]/.test(subject)||typeof text!=="string")throw Error("Invalid transactional message");
 const body={from:{address:sender,name:"BruA1"},to:[{email_address:{address:recipient}}],reply_to:[{address:sender}],subject,textbody:text,client_reference:reference,idempotency_key:reference,track_opens:false,track_clicks:false};
 if(attachment){
  const bytes=new TextEncoder().encode(attachment);
  if(bytes.length>200000)throw Error("Receipt attachment too large");
  let binary="";for(let i=0;i<bytes.length;i+=8192)binary+=String.fromCharCode(...bytes.subarray(i,i+8192));
  body.attachments=[{mime_type:"text/plain",name:"BruA1-Licensing-Agreement.txt",content:btoa(binary)}];
 }
 const doFetch=transport??((url,options)=>fetch(url,options));
 let r;try{r=await doFetch(endpoint,{method:"POST",redirect:"manual",headers:{Authorization:"Zoho-enczapikey "+key,"Content-Type":"application/json",Accept:"application/json"},body:JSON.stringify(body)});}catch{return {accepted:false,code:"ZOHO_NETWORK_UNCERTAIN"};}
 if(r.status>=300&&r.status<400)return {accepted:false,code:"ZOHO_REDIRECT_BLOCKED"};
 const data=await r.json().catch(()=>null);
 if(r.ok&&data?.message==="OK"&&Array.isArray(data.data)&&data.data.length===1&&data.data[0].code==="EM_104"&&typeof data.request_id==="string"&&data.request_id)return {accepted:true,code:"ZOHO_ACCEPTED"};
 const error=data?.error?.code||data?.code||data?.data?.error_code;
 if(error==="TM_7001")return {accepted:false,code:"ZOHO_DUPLICATE_REVIEW"};
 // Only documented, enumerated error codes leave this Worker; no response
 // messages, target values, credentials, recipient data or request bodies.
 const known=new Set(["SERR_157","SERR_156","SM_111","SM_113","SM_128","SM_133","SMI_115","AE_101","LE_101","LE_102","SM_101","SM_120","GE_102"]);
 const details=[...(Array.isArray(data?.error?.details)?data.error.details.slice(0,10):[]),...(Array.isArray(data?.data?.details)?data.data.details.slice(0,10):[])];
 const subcode=details.map(d=>d?.code).find(c=>known.has(c))||null;
 const providerCode=typeof error==="string"&&/^TM_\d{4}$/.test(error)?error:null;
 return {accepted:false,code:r.status===401||r.status===403?"ZOHO_AUTH_OR_SENDER_DENIED":providerCode||"ZOHO_REQUEST_NOT_VERIFIED",httpStatus:r.status,providerCode,subcode};
}
// Explicitly operator-authorized synthetic receipt. Fixed sender and recipient;
// no caller-supplied email, order, attachment, or access to private audio.
export async function probeZohoReceipt(env,reference,transport){
 if(env.PAYPAL_ENVIRONMENT!=="live"||env.LIVE_CHECKOUT_ENABLED!=="false"||env.LICENSE_ISSUANCE_ENABLED!=="false"||env.REAL_AUDIO_DELIVERY_ENABLED!=="false")return {accepted:false,code:"PRELAUNCH_GATE_NOT_LOCKED"};
 if(!/^brua1-receipt-qa-\d{13}$/.test(reference))throw Error("Invalid test reference");
 return sendZohoMail(env,{recipient:sender,subject:"BruA1 CPaaS automated receipt QA — "+reference,text:"This is an authorized test of the BruA1 automated purchase receipt service. No payment was made, no real license was issued, and no music is attached. Please confirm this message and the test attachment arrived.",reference,attachment:"BRUA1 TEST RECEIPT\nNo payment. No license. No audio.\nThis attachment verifies transactional email delivery."},transport);
}
