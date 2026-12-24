import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {connectorReader} from './drive-proof-adapter.mjs';
const id='syntheticfileid01234567890123',bytes=new TextEncoder().encode('Private readiness report'),hash=createHash('sha256').update(bytes).digest('hex');
const meta={id,mime_type:'text/plain',shared:false,source_visibility_status:'permission_metadata_available',permissions:[{type:'user',role:'owner'}],size:String(bytes.length),sha256_checksum:hash,modified_time:'2026-12-24T01:00:00Z'};
const readBytes=async()=>({id,mimeType:'text/plain',bytes});
test('independent before/after exact hash, owner-only and bytes accepted',async()=>{const getter=connectorReader({getMetadata:async()=>meta,readBytes});assert.deepEqual(await getter(id),{fileId:id,bytes,mimeType:'text/plain',private:true})});
test('fails closed on missing permission facts, link access, changed bytes and mid-read mutation',async()=>{
 for(const m of [{...meta,permissions:null},{...meta,shared:true},{...meta,permissions:[...meta.permissions,{type:'anyone',role:'reader'}]},{...meta,mime_type:'audio/wav'}])await assert.rejects(()=>connectorReader({getMetadata:async()=>m,readBytes})(id));
 await assert.rejects(()=>connectorReader({getMetadata:async()=>meta,readBytes:async()=>({id,mimeType:'text/plain',bytes:new TextEncoder().encode('Changed')})})(id));
 let n=0;await assert.rejects(()=>connectorReader({getMetadata:async()=>++n===1?meta:{...meta,modified_time:'2026-12-24T01:01:00Z'},readBytes})(id));
});
