import {dispatchOwner} from "./coo-dispatch.mjs";
import {googleRealtime} from "./google-realtime.mjs";
import {authorized} from "./auth.mjs";
import {registry} from "./registry.mjs";
import {dashboard} from "./dashboard.mjs";
import {commands} from "./commands.mjs";
import {approvals} from "./approvals.mjs";
import {approvalIntake} from "./approval-intake.mjs";
import {centralBrain} from "./central-brain.mjs";
import {systemHealth} from "./system-health.mjs";
import {ownerInbox,communityOperations,hasOwnerInbox} from "./owner-inbox.mjs";
import {soundlabBetaAdmin} from "./soundlab-beta-admin.mjs";
const headers={"Cache-Control":"private, no-store, max-age=0","X-Content-Type-Options":"nosniff","Referrer-Policy":"no-referrer","X-Frame-Options":"DENY","X-Robots-Tag":"noindex, nofollow, noarchive","Permissions-Policy":"camera=(), microphone=(), geolocation=()","Cross-Origin-Resource-Policy":"same-origin"};
const json=(data,status=200)=>Response.json(data,{status,headers});
export async function route(request,env,opts={}){
 const url=new URL(request.url);
 // A single explicitly configured origin; never trust arbitrary host headers or wildcard workers.dev.
 const origin=env.OWNER_ADMIN_ORIGIN??"https://admin.brua1.com";
 if(typeof origin!=="string"||!/^https:\/\/(?:admin\.brua1\.com|brua1-owner-admin\.[a-z0-9-]+\.workers\.dev)$/.test(origin)||url.origin!==origin)return json({error:"Not found"},404);
 if(!await authorized(request,env,opts))return json({error:"Owner sign-in required"},403);
 if(url.pathname==="/api/soundlab-beta"){const result=await soundlabBetaAdmin(request,env,origin);return json(result.data,result.status);}
 if(url.pathname==="/api/google-realtime"){const result=await googleRealtime(request,env,opts.googleRealtime??{});return json(result.data,result.status);}
 if(url.pathname==="/api/coo-dispatch"){const result=await dispatchOwner(request,env,origin);return json(result.data,result.status);}
 if(url.pathname==="/api/owner-inbox"){const result=await ownerInbox(request,env,origin);return json(result.data,result.status);}
 if(url.pathname==="/api/community-operations"){const result=await communityOperations(request,env);return json(result.data,result.status);}
 if(url.pathname==="/api/commands"||url.pathname.startsWith("/api/commands/")){if(request.method==="POST"&&env.OS_OWNER_INBOX_ENABLED==="true")return json({error:"Use the current owner inbox for new commands"},405);if(request.method==="POST"&&env.COMMAND_DB){try{if(await hasOwnerInbox(env.COMMAND_DB))return json({error:"Use the current owner inbox for new commands"},405);}catch{return json({error:"Command service unavailable"},503);}}const result=await commands(request,env,origin);return json(result.data,result.status);}
 if(url.pathname==="/api/approval-intake"){const result=await approvalIntake(request,env,origin);return json(result.data,result.status);}
 if(url.pathname==="/api/approvals"){const result=await approvals(request,env,origin);return json(result.data,result.status);}
 if(url.pathname==="/api/system-health"){const result=await systemHealth(request,env);return json(result.data,result.status);}
 if(url.pathname==="/api/central-brain"){const result=await centralBrain(request,env,opts.brain??{});return json(result.data,result.status);}
 if(request.method!=="GET")return json({error:"Read-only dashboard"},405);
 if(url.pathname==="/"){const nonce=crypto.randomUUID();return new Response(dashboard(nonce),{headers:{...headers,"Content-Type":"text/html; charset=utf-8","Content-Security-Policy":"default-src 'none'; script-src 'nonce-"+nonce+"'; style-src 'nonce-"+nonce+"'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'"}});}
 if(url.pathname!=="/api/members")return json({error:"Not found"},404);
 if(request.headers.get("Sec-Fetch-Site")==="cross-site")return json({error:"Origin not allowed"},403);
 if(!env.NETWORK_DB)return json({error:"Registry unavailable"},503);
 try{const data=await registry(env.NETWORK_DB,url,Math.floor(Date.now()/1000));return data?json(data):json({error:"Invalid filters"},400)}catch{return json({error:"Registry unavailable"},503);}
}
export default {fetch:route};
