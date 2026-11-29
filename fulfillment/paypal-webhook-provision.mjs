// Owner-authorized live webhook subscription. No orders, captures or refunds.
const BASE="https://api-m.paypal.com";
const URL="https://brua1-checkout-production.a1productions0527.workers.dev/api/paypal/webhook";
const EVENTS=["PAYMENT.CAPTURE.COMPLETED","PAYMENT.CAPTURE.REFUNDED","PAYMENT.CAPTURE.REVERSED","CUSTOMER.DISPUTE.CREATED"];
function matches(w){return w?.url===URL&&/^[A-Z0-9]{8,50}$/.test(w?.id||"")&&EVENTS.every(n=>w.event_types?.some(t=>t.name===n));}
export async function provisionWebhook(env,transport=fetch){
 if(env.PAYPAL_ENVIRONMENT!=="live"||env.LIVE_CHECKOUT_ENABLED!=="false"||env.CHECKOUT_ROUTES_ENABLED!=="false"||env.REAL_AUDIO_DELIVERY_ENABLED!=="false")throw Error("Checkout lock required");
 const auth=await transport(BASE+"/v1/oauth2/token",{method:"POST",headers:{Authorization:"Basic "+btoa(env.PAYPAL_CLIENT_ID+":"+env.PAYPAL_CLIENT_SECRET),"Content-Type":"application/x-www-form-urlencoded"},body:"grant_type=client_credentials"});
 if(!auth.ok)throw Error("OAuth failed");
 const {access_token}=await auth.json();if(!access_token)throw Error("Missing token");
 const headers={Authorization:"Bearer "+access_token,"Content-Type":"application/json"};
 const list=await transport(BASE+"/v1/notifications/webhooks",{headers});if(!list.ok)throw Error("Webhook listing failed");
 const data=await list.json();if(!Array.isArray(data.webhooks))throw Error("Invalid webhook listing");
 const found=data.webhooks.filter(w=>w.url===URL);
 if(found.length>1)throw Error("Duplicate webhook subscriptions");
 let result=found[0];
 if(result&&!matches(result))throw Error("Existing webhook differs; operator review required");
 if(!result){
  const created=await transport(BASE+"/v1/notifications/webhooks",{method:"POST",headers,body:JSON.stringify({url:URL,event_types:EVENTS.map(name=>({name}))})});
  if(!created.ok)throw Error("Webhook registration rejected");
  result=await created.json();
 }
 if(!matches(result))throw Error("Webhook response mismatch");
 const readback=await transport(BASE+"/v1/notifications/webhooks/"+result.id,{headers});
 if(!readback.ok)throw Error("Webhook verification failed");
 if(!matches(await readback.json()))throw Error("Webhook readback mismatch");
 return {verified:true,webhookId:result.id,registeredEvents:EVENTS.length,paymentsEnabled:false};
}

export const SUBSCRIPTION_EVENTS=Object.freeze([
 "BILLING.SUBSCRIPTION.CREATED","BILLING.SUBSCRIPTION.ACTIVATED",
 "BILLING.SUBSCRIPTION.UPDATED","BILLING.SUBSCRIPTION.EXPIRED",
 "BILLING.SUBSCRIPTION.CANCELLED","BILLING.SUBSCRIPTION.SUSPENDED",
 "BILLING.SUBSCRIPTION.PAYMENT.FAILED","PAYMENT.SALE.COMPLETED",
 "PAYMENT.SALE.REFUNDED","PAYMENT.SALE.REVERSED"
]);
/** Inventory only the app's existing webhook. Never modify its events or create a replacement. */
export async function auditExistingWebhook(env,transport=fetch){
 if(env.PAYPAL_ENVIRONMENT!=="live"||env.LIVE_CHECKOUT_ENABLED!=="false"||env.CHECKOUT_ROUTES_ENABLED!=="false"||env.REAL_AUDIO_DELIVERY_ENABLED!=="false"||env.NETWORK_SUBSCRIPTION_ENROLLMENT_ENABLED!=="false"||!env.PAYPAL_CLIENT_ID||!env.PAYPAL_CLIENT_SECRET||!/^[A-Z0-9]{8,50}$/.test(env.PAYPAL_WEBHOOK_ID||""))throw Error("Webhook audit lock or credentials missing");
 const auth=await transport(BASE+"/v1/oauth2/token",{method:"POST",headers:{Authorization:"Basic "+btoa(env.PAYPAL_CLIENT_ID+":"+env.PAYPAL_CLIENT_SECRET),"Content-Type":"application/x-www-form-urlencoded"},body:"grant_type=client_credentials"});
 if(!auth.ok)throw Error("Webhook audit authentication failed");
 const token=(await auth.json()).access_token;
 if(typeof token!=="string"||!token)throw Error("Webhook audit authentication failed");
 const headers={Authorization:"Bearer "+token,Accept:"application/json"};
 const listed=await transport(BASE+"/v1/notifications/webhooks",{method:"GET",headers});
 if(!listed.ok)throw Error("Webhook list unavailable");
 const list=(await listed.json()).webhooks;
 if(!Array.isArray(list))throw Error("Invalid webhook list");
 const found=list.filter(w=>w.url===URL);
 if(found.length!==1||found[0].id!==env.PAYPAL_WEBHOOK_ID)throw Error("Configured webhook not uniquely associated with app");
 const response=await transport(BASE+"/v1/notifications/webhooks/"+env.PAYPAL_WEBHOOK_ID,{method:"GET",headers});
 if(!response.ok)throw Error("Webhook readback unavailable");
 const w=await response.json();
 if(w.id!==env.PAYPAL_WEBHOOK_ID||!matches(w)||!Array.isArray(w.event_types))throw Error("Existing commerce webhook mismatch");
 const names=new Set(w.event_types.map(e=>e.name));
 const missing=SUBSCRIPTION_EVENTS.filter(n=>!names.has(n)&&!names.has("*"));
 return {verified:true,commerceEventsPreserved:true,missingSubscriptionEvents:missing,subscriptionEventCoverageComplete:missing.length===0,webhookChanged:false};
}

// Extend only the existing verified live webhook. Never create orders,
// subscriptions, additional webhooks, or remove any existing event type.
export async function extendExistingWebhookForNetwork(env,transport=fetch){
 const initial=await auditExistingWebhook(env,transport);
 if(!initial.missingSubscriptionEvents.length)return {...initial,registeredSubscriptionEvents:10};
 const auth=await transport(BASE+"/v1/oauth2/token",{method:"POST",headers:{Authorization:"Basic "+btoa(env.PAYPAL_CLIENT_ID+":"+env.PAYPAL_CLIENT_SECRET),"Content-Type":"application/x-www-form-urlencoded"},body:"grant_type=client_credentials"});
 if(!auth.ok)throw Error("OAuth failed");
 const token=(await auth.json()).access_token;
 if(typeof token!=="string"||!token)throw Error("Missing token");
 const headers={Authorization:"Bearer "+token,Accept:"application/json","Content-Type":"application/json"};
 const path=BASE+"/v1/notifications/webhooks/"+env.PAYPAL_WEBHOOK_ID;
 const response=await transport(path,{method:"GET",headers});
 if(!response.ok)throw Error("Webhook readback unavailable");
 const w=await response.json();
 if(w.id!==env.PAYPAL_WEBHOOK_ID||!matches(w)||!Array.isArray(w.event_types))throw Error("Existing webhook mismatch");
 const existing=w.event_types.map(t=>t.name);
 if(existing.some(n=>typeof n!=="string"||!n))throw Error("Invalid event list");
 const missing=SUBSCRIPTION_EVENTS.filter(n=>!existing.includes(n)&&!existing.includes("*"));
 if(missing.length){
  const all=[...new Set([...existing,...missing])];
  const patch=await transport(path,{method:"PATCH",headers,body:JSON.stringify([{op:"replace",path:"/event_types",value:all.map(name=>({name}))}])});
  if(!patch.ok)throw Error("Webhook update rejected");
 }
 const after=await transport(path,{method:"GET",headers});
 if(!after.ok)throw Error("Webhook readback failed");
 const current=await after.json(),names=current.event_types?.map(t=>t.name)||[];
 if(current.id!==env.PAYPAL_WEBHOOK_ID||!matches(current)||![...existing,...SUBSCRIPTION_EVENTS].every(n=>names.includes(n)||names.includes("*")))throw Error("Webhook event preservation check failed");
 const final=await auditExistingWebhook(env,transport);
 if(!final.subscriptionEventCoverageComplete)throw Error("Incomplete subscription event coverage");
 return {...final,webhookChanged:missing.length>0,registeredSubscriptionEvents:10};
}
