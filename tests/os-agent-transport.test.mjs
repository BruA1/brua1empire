import test from 'node:test';
import assert from 'node:assert/strict';
import {runOne} from '../scripts/os-agent-transport.mjs';
const origin='https://gateway.example.invalid',credential='a'.repeat(43),id='a1234567-1234-4123-8123-123456789abc',leaseToken='b'.repeat(64);
function fixture({claim={},fail='',idle=false,start={},expire=false}={}){
 const paths=[];let executed=0,time=100;
 const command={id,leaseToken,recipient:'boss',action:'status_report',instructions:'Review dashboard',leaseUntil:200,attempts:1,...claim};
 const input={origin,expectedOrigin:origin,expectedRecipient:'boss',credential,now:()=>time,execute:async()=>{executed++;if(expire)time=201;return {status:'completed',result:'Verified fixture'};},transport:async(url,opts)=>{
  const path=new URL(url).pathname;paths.push(path);assert.equal(new URL(url).origin,origin);assert.equal(opts.redirect,'error');assert.equal(opts.headers.Authorization,'Bearer '+credential);
  const body=JSON.parse(opts.body);
  if(path===fail)return Response.json({error:'unavailable'},{status:503});
  if(path==='/claim')return Response.json({command:idle?null:command});
  assert.equal(body.id,id);assert.equal(body.leaseToken,leaseToken);
  if(path==='/start')return Response.json({id,status:'in_progress',leaseUntil:200,...start});
  assert.equal(body.result,'Verified fixture');return Response.json({id,status:'completed'});
 }};
 return {input,paths,executed:()=>executed};
}
test('idle does not execute',async()=>{const f=fixture({idle:true});assert.deepEqual(await runOne(f.input),{status:'idle'});assert.deepEqual(f.paths,['/claim']);assert.equal(f.executed(),0)});
test('trusted origin mismatch never sends credential',async()=>{const f=fixture();await assert.rejects(runOne({...f.input,origin:'https://other.example.invalid'}));assert.equal(f.paths.length,0)});
test('wrong recipient, invalid UUID, blank instructions and expired claims never start',async()=>{for(const claim of [{recipient:'website_admin'},{id:'a'.repeat(36)},{instructions:'  '},{leaseUntil:99},{attempts:4}]){const f=fixture({claim});await assert.rejects(runOne(f.input));assert.deepEqual(f.paths,['/claim']);assert.equal(f.executed(),0)}});
test('rejected or mismatched start never executes',async()=>{for(const options of [{fail:'/start'},{start:{leaseUntil:201}}]){const f=fixture(options);await assert.rejects(runOne(f.input));assert.equal(f.executed(),0)}});
test('one successful claim start execute finish',async()=>{const f=fixture();assert.deepEqual(await runOne(f.input),{id,status:'completed'});assert.deepEqual(f.paths,['/claim','/start','/finish']);assert.equal(f.executed(),1)});
test('expired execution or failed finish does not report success',async()=>{for(const options of [{expire:true},{fail:'/finish'}]){const f=fixture(options);await assert.rejects(runOne(f.input));assert.equal(f.executed(),1)}});
