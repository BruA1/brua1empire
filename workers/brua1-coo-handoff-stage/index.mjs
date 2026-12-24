import {handoffOwnerStage} from './handoff-ui.mjs';
import {handoffMcp} from './handoff-mcp.mjs';
import {reconcileHandoffs} from './handoff-bridge.mjs';
// Isolated QA namespace. Only these compile-time SQL identifiers can be remapped.
// No request value can select a DB, table, prefix, SQL text, or credential.
const tables=/\b(coo_handoff_[A-Za-z0-9_]+|coo_pilot_no_handoff_overlap|cloud_coo_control|cloud_coo_tasks)\b/g;
export function qaBinding(raw){
 if(!raw||typeof raw.prepare!=='function'||typeof raw.batch!=='function')throw Error('QA binding unavailable');
 return {prepare(sql){return raw.prepare(sql.replace(tables,'coohandoff23_$1'))},batch(statements){return raw.batch(statements)}};
}
function stageEnv(env){
 if(env.HANDOFF_ISOLATED_QA!=='true'||!env.HANDOFF_QA_DB||env.HANDOFF_QA_DB===env.NETWORK_DB||env.HANDOFF_QA_DB===env.COMMAND_DB||env.HANDOFF_QA_DB===env.COO_STAGE_DB)return null;
 const db=qaBinding(env.HANDOFF_QA_DB);
 return {...env,COMMAND_DB:db,COO_STAGE_DB:db};
}
export async function route(req,env,opts={}){
 const s=stageEnv(env);if(!s)return new Response('Not available',{status:404});
 const path=new URL(req.url).pathname;
 if(path==='/handoff-stage/mcp')return handoffMcp(req,s,opts);
 if(path==='/handoff-stage'||path==='/api/coo-handoff')return handoffOwnerStage(req,s,opts);
 return new Response('Not available',{status:404});
}
export default {fetch:route,async scheduled(_event,env){
 const s=stageEnv(env);if(!s||s.COO_HANDOFF_STAGE_ENABLED!=='true')return;
 // No cron-side grant creation, publication, credentials or external account changes.
 await reconcileHandoffs(s.COO_STAGE_DB,Math.floor(Date.now()/1000));
}};
