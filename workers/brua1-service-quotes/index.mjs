import {EmailMessage} from 'cloudflare:email';
import {quoteRoute} from './quote-route.mjs';
const recipient='brua1@brua1.com';
export default {fetch(request,env){
 const sender=env.QUOTE_FROM;
 const notify=env.QUOTE_EMAIL&&typeof sender==='string'&&/^[A-Za-z0-9._+-]+@brua1\.com$/.test(sender)?async data=>{
  const body=Object.entries(data).map(([k,v])=>k+': '+v).join('\r\n');
  const encoded=btoa(String.fromCharCode(...new TextEncoder().encode(body))).match(/.{1,76}/g).join('\r\n');
  const raw=['From: '+sender,'To: '+recipient,'Subject: BruA1 service inquiry '+data.reference,'MIME-Version: 1.0','Content-Type: text/plain; charset=UTF-8','Content-Transfer-Encoding: base64','',encoded].join('\r\n');
  await env.QUOTE_EMAIL.send(new EmailMessage(sender,recipient,raw));
 }:undefined;
 return quoteRoute(request,env,{notify});
}};
