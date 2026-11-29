import test from "node:test";
import assert from "node:assert/strict";
import {decideEntitlement} from "../workers/brua1-music-network/subscription-entitlement.mjs";
const now=Date.parse("2026-11-24T07:00:00Z")/1000,paidAt="2026-11-24T06:00:00Z",next="2026-12-24T06:00:00Z";
const binding={cycle:"monthly",memberId:"member-a",subscriptionId:"I-TEST123",planId:"P-TEST123",customId:"server-generated-binding"};
const subscription={id:binding.subscriptionId,plan_id:binding.planId,custom_id:binding.customId,status:"ACTIVE",quantity:"1",billing_info:{failed_payments_count:0,outstanding_balance:{currency_code:"USD",value:"0.00"},last_payment:{amount:{currency_code:"USD",value:"4.99"},time:paidAt},next_billing_time:next}};
const tx={id:"PAYMENT123",status:"COMPLETED",time:paidAt,amount_with_breakdown:{gross_amount:{currency_code:"USD",value:"4.99"}}};
const input={binding,subscription,transactions:[tx],now};
test("only verified completed payment grants access through next billing date",()=>{const r=decideEntitlement(input);assert.equal(r.status,"ACTIVE");assert.equal(r.accessUntil,Date.parse(next)/1000);assert.equal(decideEntitlement({...input,transactions:[]}).accessUntil,0);});
test("wrong plan, binding or override cannot grant access",()=>{for(const change of [{plan_id:"wrong"},{custom_id:"wrong"},{plan_overridden:true},{quantity:"2"}])assert.throws(()=>decideEntitlement({...input,subscription:{...subscription,...change}}));});
test("failed and refunded payments and suspension do not grant access",()=>{for(const status of ["PENDING","FAILED","REFUNDED","PARTIALLY_REFUNDED"])assert.equal(decideEntitlement({...input,transactions:[{...tx,status}]}).accessUntil,0);assert.equal(decideEntitlement({...input,subscription:{...subscription,status:"SUSPENDED"}}).accessUntil,0);assert.equal(decideEntitlement({...input,subscription:{...subscription,billing_info:{...subscription.billing_info,failed_payments_count:1}}}).accessUntil,0);});
test("cancellation preserves verified paid period and never creates new access",()=>{const prior=decideEntitlement(input),canceled={...subscription,status:"CANCELLED"};assert.equal(decideEntitlement({...input,subscription:canceled,prior}).accessUntil,prior.accessUntil);assert.equal(decideEntitlement({...input,subscription:canceled}).accessUntil,0);assert.equal(decideEntitlement({...input,subscription:canceled,prior,transactions:[{...tx,status:"REFUNDED"}]}).accessUntil,0);});
test("duplicate payment cannot extend access and annual pricing is enforced",()=>{const prior=decideEntitlement(input);assert.equal(decideEntitlement({...input,prior,subscription:{...subscription,billing_info:{...subscription.billing_info,next_billing_time:"2026-12-25T06:00:00Z"}}}).accessUntil,0);assert.equal(decideEntitlement({...input,binding:{...binding,cycle:"annual"}}).accessUntil,0);});

test("verified renewal extends access only for a new completed transaction",()=>{
 const prior=decideEntitlement(input);
 const renewalTime="2026-12-24T06:00:00Z", nextTime="2027-01-24T06:00:00Z";
 const renewed={...subscription,billing_info:{...subscription.billing_info,last_payment:{...subscription.billing_info.last_payment,time:renewalTime},next_billing_time:nextTime}};
 const renewal={...tx,id:"PAYMENT456",time:renewalTime};
 const at=Date.parse("2026-12-24T07:00:00Z")/1000;
 const args={binding,subscription:renewed,transactions:[renewal],prior,now:at};
 const result=decideEntitlement(args);
 assert.equal(result.status,"ACTIVE");
 assert.equal(result.accessUntil,Date.parse(nextTime)/1000);
 assert.equal(result.transactionId,renewal.id);
 assert.deepEqual(decideEntitlement({...args,prior:result}),result);
 for(const status of ["PENDING","FAILED","REFUNDED","REVERSED"])assert.equal(decideEntitlement({...args,transactions:[{...renewal,status}]}).accessUntil,0);
 assert.equal(decideEntitlement({...args,transactions:[{...renewal,id:tx.id}]}).accessUntil,0);
 assert.equal(decideEntitlement({...args,transactions:[renewal,renewal]}).accessUntil,0);
 assert.equal(decideEntitlement({...args,prior:{...prior,manualHold:true}}).accessUntil,0);
});
test("annual subscription verifies USD 49.99 and a bounded annual paid period",()=>{
 const annual={...binding,cycle:"annual"};
 const amount={currency_code:"USD",value:"49.99"};
 const s={...subscription,billing_info:{...subscription.billing_info,last_payment:{amount,time:paidAt},next_billing_time:"2027-11-24T06:00:00Z"}};
 const transaction={...tx,amount_with_breakdown:{gross_amount:amount}};
 const args={binding:annual,subscription:s,transactions:[transaction],now};
 const r=decideEntitlement(args);
 assert.equal(r.status,"ACTIVE");
 assert.equal(r.accessUntil,Date.parse(s.billing_info.next_billing_time)/1000);
 assert.equal(decideEntitlement({...args,transactions:[tx]}).accessUntil,0);
 assert.equal(decideEntitlement({...args,subscription:{...s,billing_info:{...s.billing_info,next_billing_time:"2028-01-24T06:00:00Z"}}}).accessUntil,0);
 assert.equal(decideEntitlement({...args,now:r.accessUntil}).accessUntil,0);
});

test("PayPal zero balance with one decimal is valid, but nonzero, malformed, or subcent amounts are rejected",()=>{
 const withBalance=(value,currency_code="USD")=>({...input,subscription:{...subscription,billing_info:{...subscription.billing_info,outstanding_balance:{currency_code,value}}}});
 for(const value of ["0","0.0","0.00"])assert.equal(decideEntitlement(withBalance(value)).status,"ACTIVE");
 for(const value of ["0.01","0.001","0.000","0e0","-0"," 0.0","0.0 ","",0,null,"0.00\n"])assert.equal(decideEntitlement(withBalance(value)).accessUntil,0);
 assert.equal(decideEntitlement(withBalance("0.0","EUR")).accessUntil,0);
 for(const value of ["4.98","5","4.990","4.991","4.99e0"])assert.equal(decideEntitlement({...input,transactions:[{...tx,amount_with_breakdown:{gross_amount:{currency_code:"USD",value}}}]}).accessUntil,0);
});
