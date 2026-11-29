import test from "node:test";import assert from "node:assert/strict";import {provisionNetworkPlans,verifyPlan,PLANS,auditActiveNetworkPlans} from "../fulfillment/network-paypal-plans.mjs";
const env={PAYPAL_ENVIRONMENT:"live",LIVE_CHECKOUT_ENABLED:"false",CHECKOUT_ROUTES_ENABLED:"false",NETWORK_SUBSCRIPTION_ENROLLMENT_ENABLED:"false",PAYPAL_CLIENT_ID:"fixture",PAYPAL_CLIENT_SECRET:"fixture"};
test("creates and reads back two non-enrollable plans, idempotent rerun; no subscription or charge",async()=>{
 let product=null;const plans=[];const calls=[];
 async function transport(url,opts){const path=new URL(url).pathname;calls.push(path);const data=opts.body?.startsWith("{")?JSON.parse(opts.body):null;
 if(path.endsWith("/token"))return Response.json({access_token:"fixture"});
 if(path==="/v1/catalogs/products"&&opts.method==="GET")return Response.json({products:product?[product]:[],total_pages:1});
 if(path==="/v1/catalogs/products"&&opts.method==="POST"){assert.equal(data.id,undefined,"PayPal must generate the reserved product ID");product={...data,id:"PROD-123456789ABCDEFGH"};return Response.json(product)}
 if(path.startsWith("/v1/catalogs/products/"))return product?Response.json(product):new Response(null,{status:404});
 if(path==="/v1/billing/plans"&&opts.method==="GET")return Response.json({plans,total_pages:1});
 if(path==="/v1/billing/plans"&&opts.method==="POST"){const plan={...data,id:"P-"+String(plans.length+1).padStart(24,"A")};plans.push(plan);return Response.json(plan)}
 if(path.startsWith("/v1/billing/plans/"))return Response.json(plans.find(p=>path.endsWith(p.id)));
 throw Error("Unexpected provider endpoint");
 }
 const result=await provisionNetworkPlans(env,transport);assert.equal(result.verified,true);assert.equal(result.enrollmentEnabled,false);assert.equal(plans.length,2);assert.deepEqual(result.plans.map(p=>p.amount),["4.99","49.99"]);
 await provisionNetworkPlans(env,transport);assert.equal(plans.length,2);assert.ok(!calls.some(x=>x.includes("/subscriptions")||x.includes("/capture")));
 assert.throws(()=>verifyPlan({...plans[0],status:"ACTIVE"},PLANS[0]));await assert.rejects(provisionNetworkPlans({...env,NETWORK_SUBSCRIPTION_ENROLLMENT_ENABLED:"true"},transport));
});

test("active plan audit only reads exact locked mappings; no provisioning",async()=>{
 const mappings=PLANS.map((s,i)=>({cycle:s.key,provider_plan_id:"P-"+String(i+1).padStart(24,"A"),currency:"USD",price_cents:Math.round(Number(s.amount)*100),enrollment_enabled:0}));
 const product={id:"PROD-123456789ABCDEFGH",name:"BruA1 Music Network",type:"SERVICE"};
 const calls=[];
 const plans=PLANS.map((s,i)=>({id:mappings[i].provider_plan_id,product_id:product.id,name:s.name,status:"ACTIVE",billing_cycles:[{tenure_type:"REGULAR",sequence:1,total_cycles:0,frequency:{interval_unit:s.unit,interval_count:1},pricing_scheme:{fixed_price:{currency_code:"USD",value:s.amount}}}],payment_preferences:{auto_bill_outstanding:false,payment_failure_threshold:1,setup_fee:{value:"0.00"}},quantity_supported:false,taxes:{percentage:"0",inclusive:false}}));
 async function transport(url,opts){
  const path=new URL(url).pathname;calls.push([opts.method,path]);
  if(path==="/v1/oauth2/token"){assert.equal(opts.method,"POST");return Response.json({access_token:"fixture"});}
  assert.equal(opts.method,"GET");
  if(path==="/v1/catalogs/products/"+product.id)return Response.json(product);
  const p=plans.find(x=>path==="/v1/billing/plans/"+x.id);
  return p?Response.json(p):new Response(null,{status:404});
 }
 const result=await auditActiveNetworkPlans(env,mappings,transport);
 assert.equal(result.verified,true);assert.equal(result.chargesCreated,false);assert.deepEqual(result.plans.map(p=>p.id),mappings.map(m=>m.provider_plan_id));assert.equal(calls.length,4);
 await assert.rejects(auditActiveNetworkPlans(env,[mappings[0],{...mappings[1],enrollment_enabled:1}],transport),/mapping mismatch/);
 await assert.rejects(auditActiveNetworkPlans({...env,NETWORK_SUBSCRIPTION_ENROLLMENT_ENABLED:"true"},mappings,transport),/lock/);
 plans[0].status="INACTIVE";await assert.rejects(auditActiveNetworkPlans(env,mappings,transport));plans[0].status="ACTIVE";
 plans[1].billing_cycles[0].pricing_scheme.fixed_price.value="59.99";await assert.rejects(auditActiveNetworkPlans(env,mappings,transport));
 assert.ok(calls.every(([method,path])=>method==="GET"||path==="/v1/oauth2/token"));
});
