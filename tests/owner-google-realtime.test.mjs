import assert from 'node:assert/strict';
import test from 'node:test';
import {googleRealtime} from '../workers/brua1-owner-admin/google-realtime.mjs';

const origin = 'https://admin.brua1.com/api/google-realtime';
const env = {GA4_READONLY_OAUTH: JSON.stringify({client_id:'unit',client_secret:'secret',refresh_token:'refresh'})};
const report = {kind:'analyticsData#runRealtimeReport',metricHeaders:[{name:'activeUsers'}]};
const validRequest = () => new Request(origin);
function provider(payload){
  return async (url, options) => {
    assert.equal(options.redirect,'error');
    if(url === 'https://oauth2.googleapis.com/token'){
      assert.equal(options.body.get('grant_type'),'refresh_token');
      return Response.json({access_token:'for-test-only'});
    }
    assert.equal(url,'https://analyticsdata.googleapis.com/v1beta/properties/565273443:runRealtimeReport');
    assert.equal(options.headers.Authorization,'Bearer for-test-only');
    assert.deepEqual(JSON.parse(options.body),{metrics:[{name:'activeUsers'}], minuteRanges:[{startMinutesAgo:29,endMinutesAgo:0}]});
    return payload;
  };
}
test('reports exact active users, source and reading time', async () => {
  const r = await googleRealtime(validRequest(),env,{now:()=>123,fetcher:provider(Response.json({...report,rowCount:1,rows:[{metricValues:[{value:'14'}]}]}))});
  assert.deepEqual(r,{status:200,data:{state:'live',activeUsers:14,windowMinutes:30,readAt:123}});
});
test('a valid empty report can show zero', async () => {
  const r = await googleRealtime(validRequest(),env,{fetcher:provider(Response.json(report))});
  assert.equal(r.data.activeUsers,0);
});
test('upstream denial, errors and malformed data are not zero or detailed leaks', async () => {
  for(const sample of [Response.json({error:'provider detail'}, {status:403}),Response.json({}),Response.json({...report,rowCount:1}),Response.json({...report,rows:[{metricValues:[{value:'-5'}]}]})]){
    const r=await googleRealtime(validRequest(),env,{fetcher:provider(sample)});
    assert.deepEqual(r,{status:502,data:{state:'unavailable',activeUsers:null,windowMinutes:30}});
  }
});
test('unconfigured and disallowed requests do not call provider', async () => {
  const opt={fetcher:()=>assert.fail('Not allowed to contact provider')};
  assert.equal((await googleRealtime(validRequest(),{},opt)).data.state,'not_configured');
  assert.equal((await googleRealtime(new Request(origin,{method:'POST'}),env,opt)).status,405);
  assert.equal((await googleRealtime(new Request(origin,{headers:{'Sec-Fetch-Site':'cross-site'}}),env,opt)).status,403);
});
