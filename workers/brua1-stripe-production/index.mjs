// Locked production technical deployment. Activation requires a separately reviewed revision.
import {stripeProductRoute} from "../../fulfillment/stripe-product-routes.mjs";
const headers={"Cache-Control":"no-store","X-Content-Type-Options":"nosniff","Referrer-Policy":"no-referrer"};
const reply=(status,body)=>Response.json(body,{status,headers});
export default {async fetch(req,env){
 const u=new URL(req.url);
 if(u.origin!=="https://brua1.com")return reply(404,{error:"Not found"});
 if(u.pathname==="/api/stripe-product/health"&&req.method==="GET")return reply(200,{service:"brua1-stripe-production",status:"PRELAUNCH_LOCKED",paymentsEnabled:false,licenseIssuanceEnabled:false,privateDeliveryEnabled:false});
 // Defense in depth: even an accidental binding/variable change cannot activate this revision.
 const locked={...env,CHECKOUT_ROUTES_ENABLED:"false",LIVE_CHECKOUT_ENABLED:"false",LICENSE_ISSUANCE_ENABLED:"false",REAL_AUDIO_DELIVERY_ENABLED:"false"};
 try{return await stripeProductRoute(req,locked)||reply(404,{error:"Not found"});}catch{return reply(503,{error:"Commerce not open"});}
}};
