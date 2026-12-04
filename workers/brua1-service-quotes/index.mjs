import {quoteRoute} from './quote-route.mjs';
const sender='quotes@notify.brua1.com';
const recipient='brua1@brua1.com';
export async function notifyQuote(binding,data){
 const result=await binding.send({from:sender,to:recipient,subject:'BruA1 service inquiry '+data.reference,text:Object.entries(data).map(([k,v])=>k+': '+v).join('\r\n')});
 // Provider acceptance is not proof of mailbox delivery. Throw if no accepted message ID.
 if(typeof result?.messageId!=='string'||!result.messageId.trim())throw Error('Email acceptance not confirmed');
 return result.messageId;
}
export default {fetch(request,env){
 const notify=env.QUOTE_EMAIL?data=>notifyQuote(env.QUOTE_EMAIL,data):undefined;
 return quoteRoute(request,env,{notify});
}};
