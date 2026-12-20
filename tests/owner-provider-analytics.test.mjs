import test from 'node:test';
import assert from 'node:assert/strict';
import {projectProviderReport} from '../workers/brua1-owner-admin/provider-analytics.mjs';
const now=1797800000;
const row={source:'google_analytics',observed_at:now,period_start:'2026-12-13',period_end:'2026-12-19',payload:'{"active_users":0,"sessions":3,"customer_email":"private"}'};
test('report keeps explicit zero, dates, and allowlisted fields only',()=>{const p=projectProviderReport(row,now);assert.deepEqual(p.metrics,{active_users:0,sessions:3});assert.equal(p.periodEnd,'2026-12-19');assert.equal(p.state,'snapshot');});
test('unknown sources and invalid values cannot become reports',()=>{for(const bad of [{source:'other'},{payload:'{"active_users":-1}'},{payload:'{"active_users":"3"}'},{period_end:'2026-02-31'},{observed_at:now+61}])assert.equal(projectProviderReport({...row,...bad},now),null);});
test('separate report namespaces and freshness',()=>{assert.equal(projectProviderReport({...row,observed_at:now-172801},now).state,'stale_snapshot');assert.equal(projectProviderReport({...row,source:'amazon_storefront',payload:'{"commission_usd":5}'},now),null);assert.deepEqual(projectProviderReport({...row,source:'amazon_storefront',payload:'{"onsite_commission_usd":2.4}'},now).metrics,{onsite_commission_usd:2.4});});
