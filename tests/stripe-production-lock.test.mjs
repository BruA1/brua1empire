import test from "node:test";
import assert from "node:assert/strict";
import worker from "../workers/brua1-stripe-production/index.mjs";
test("Production technical release denies all commerce even if environment flags are accidentally changed",async()=>{
 const env=new Proxy({CHECKOUT_ROUTES_ENABLED:"true",LIVE_CHECKOUT_ENABLED:"true",LICENSE_ISSUANCE_ENABLED:"true",REAL_AUDIO_DELIVERY_ENABLED:"true"},{get(t,k){if(k==="ORDERS_DB"||k==="NETWORK_DB"||k==="INSTRUMENTAL_MASTERS")throw Error("Storage must not be touched");return t[k];}});
 const health=await worker.fetch(new Request("https://brua1.com/api/stripe-product/health"),env);assert.equal(health.status,200);assert.equal((await health.json()).paymentsEnabled,false);
 for(const path of ["offer","accept","begin","library","verify","document","audio"]){const r=await worker.fetch(new Request("https://brua1.com/api/stripe-product/"+path,{method:"POST",headers:{Origin:"https://brua1.com","X-BruA1-Request":"1","Content-Type":"application/json"},body:"{}"}),env);assert.equal(r.status,503,path);}
 assert.equal((await worker.fetch(new Request("https://brua1.com/api/stripe/webhook",{method:"POST",body:"{}"}),env)).status,503);
 assert.equal((await worker.fetch(new Request("https://example.invalid/api/stripe-product/health"),env)).status,404);
});
