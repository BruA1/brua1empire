// Production review candidate; isolated from test secrets and public routes.
import {stripeProductEvent} from "./stripe-product-events.mjs";
import {stripeReleaseReady} from "./stripe-product-readiness.mjs";
const enc=new TextEncoder(),dec=new TextDecoder("utf-8",{fatal:true});
const reply=(status,data)=>Response.json(data,{status,headers:{"Cache-Control":"no-store"}});
export async function stripeProductWebhook(req,env,{now=Math.floor(Date.now()/1000),dispatch=stripeProductEvent}={}){
 if(new URL(req.url).pathname!=="/api/stripe/webhook")return null;
 if(!stripeReleaseReady(env))return reply(503,{error:"release_locked"});
 if(req.method!=="POST")return reply(405,{error:"method_not_allowed"});
 const secret=env.STRIPE_LIVE_WEBHOOK_SECRET;
 if(typeof secret!=="string"||!secret.startsWith("whsec_")||secret!==secret.trim())return reply(503,{error:"not_configured"});
 const header=req.headers.get("stripe-signature");
 if(!header)return reply(400,{error:"missing_signature"});
 const parts=header.split(",").map(p=>p.trim()),ts=parts.filter(p=>p.startsWith("t="));
 if(ts.length!==1||!/^\d{1,12}$/.test(ts[0].slice(2))||Math.abs(now-Number(ts[0].slice(2)))>300)return reply(400,{error:"invalid_signature"});
 const sigs=parts.filter(p=>p.startsWith("v1=")).map(p=>p.slice(3)).filter(x=>/^[0-9a-f]{64}$/i.test(x));
 if(!sigs.length)return reply(400,{error:"invalid_signature"});
 if(Number(req.headers.get("content-length"))>1048576)return reply(413,{error:"too_large"});
 const reader=req.body?.getReader();if(!reader)return reply(400,{error:"invalid_body"});
 const chunks=[];let n=0;for(;;){const {done,value}=await reader.read();if(done)break;n+=value.length;if(n>1048576){await reader.cancel();return reply(413,{error:"too_large"});}chunks.push(value);}
 const raw=new Uint8Array(n);let offset=0;for(const c of chunks){raw.set(c,offset);offset+=c.length;}
 const prefix=enc.encode(ts[0].slice(2)+"."),data=new Uint8Array(prefix.length+raw.length);data.set(prefix);data.set(raw,prefix.length);
 const key=await crypto.subtle.importKey("raw",enc.encode(secret),{name:"HMAC",hash:"SHA-256"},false,["verify"]);let valid=false;
 for(const hex of sigs){if(await crypto.subtle.verify("HMAC",key,Uint8Array.from(hex.match(/../g),x=>parseInt(x,16)),data)){valid=true;break;}}
 if(!valid)return reply(400,{error:"invalid_signature"});
 let e;try{e=JSON.parse(dec.decode(raw));}catch{return reply(400,{error:"invalid_json"});}
 if(e?.livemode!==true)return reply(400,{error:"live_mode_only"});
 return dispatch(e,env,{now});
}
