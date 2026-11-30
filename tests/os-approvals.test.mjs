import test from 'node:test';
import assert from 'node:assert/strict';
import {approvals} from '../workers/brua1-owner-admin/approvals.mjs';
const origin='https://admin.brua1.com';
const request=(body,site=origin)=>new Request(origin+'/api/approvals',{method:'POST',headers:{Origin:site,'Content-Type':'application/json'},body:JSON.stringify(body)});
test('missing storage fails closed',async()=>assert.equal((await approvals(request({}),{},origin)).status,503));
test('wrong origin rejected before database access',async()=>assert.equal((await approvals(request({},'https://example.org'),{COMMAND_DB:{}},origin)).status,403));
test('invalid decision rejected',async()=>assert.equal((await approvals(request({id:'central-brain',revision:'v1',decision:'execute'}),{COMMAND_DB:{}},origin)).status,400));
test('oversized request rejected',async()=>assert.equal((await approvals(request({value:'x'.repeat(5000)}),{COMMAND_DB:{}},origin)).status,413));
