import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import adminReviewOperations from '../netlify/functions/admin-review-operations.mjs';
import adminResolveOperation from '../netlify/functions/admin-resolve-operation.mjs';

const envKeys=['SUPABASE_URL','SUPABASE_ANON_KEY','SUPABASE_SERVICE_ROLE_KEY'];
const old=Object.fromEntries(envKeys.map(k=>[k,process.env[k]]));
test.after(()=>{for(const k of envKeys){if(old[k]===undefined)delete process.env[k];else process.env[k]=old[k];}});
function setup(){process.env.SUPABASE_URL='https://example.supabase.co';process.env.SUPABASE_ANON_KEY='anon-test';process.env.SUPABASE_SERVICE_ROLE_KEY='service-test';}
const userId='e1b2c3d4-e5f6-4789-8abc-123456789abc';
const operationId='a1b2c3d4-e5f6-4789-8abc-123456789abc';

test('review operations endpoint enforces method, authentication and pagination',async()=>{
 setup();assert.equal((await adminReviewOperations(new Request('https://x.test/api',{method:'POST'}))).status,405);
 assert.equal((await adminReviewOperations(new Request('https://x.test/api'))).status,401);
 const originalFetch=globalThis.fetch;let rpc=false;
 globalThis.fetch=async url=>{if(String(url).endsWith('/auth/v1/user'))return new Response(JSON.stringify({id:userId}),{status:200});rpc=true;return new Response('[]',{status:200});};
 try{const invalid=await adminReviewOperations(new Request('https://x.test/api?limit=999',{headers:{Authorization:'Bearer valid.token'}}));assert.equal(invalid.status,400);assert.equal(rpc,false);}finally{globalThis.fetch=originalFetch;}
});

test('review operations endpoint returns RPC rows only after token verification',async()=>{
 setup();const originalFetch=globalThis.fetch;const calls=[];
 globalThis.fetch=async(url,init={})=>{calls.push(String(url));if(String(url).endsWith('/auth/v1/user'))return new Response(JSON.stringify({id:userId}),{status:200});if(String(url).endsWith('/rpc/studio_admin_list_review_operations'))return new Response(JSON.stringify([{id:operationId,status:'review_required'}]),{status:200});return new Response('{}',{status:404});};
 try{const res=await adminReviewOperations(new Request('https://x.test/api?limit=20&offset=0',{headers:{Authorization:'Bearer valid.token'}}));assert.equal(res.status,200);assert.equal((await res.json()).operations[0].status,'review_required');assert.ok(calls.some(x=>x.endsWith('/rpc/studio_admin_list_review_operations')));}finally{globalThis.fetch=originalFetch;}
});

test('resolve endpoint validates payload before privileged RPC',async()=>{
 setup();const originalFetch=globalThis.fetch;let rpc=false;
 globalThis.fetch=async url=>{if(String(url).endsWith('/auth/v1/user'))return new Response(JSON.stringify({id:userId}),{status:200});rpc=true;return new Response('{}',{status:200});};
 try{const req=new Request('https://x.test/api',{method:'POST',headers:{Authorization:'Bearer valid.token','Content-Type':'application/json'},body:JSON.stringify({operationId:'bad',resolution:'refund_verified_failure',reason:'verified failure'})});const res=await adminResolveOperation(req);assert.equal(res.status,400);assert.equal(rpc,false);}finally{globalThis.fetch=originalFetch;}
});

test('resolve endpoint invokes admin RPC with authenticated identity and returns result',async()=>{
 setup();const originalFetch=globalThis.fetch;let payload;
 globalThis.fetch=async(url,init={})=>{if(String(url).endsWith('/auth/v1/user'))return new Response(JSON.stringify({id:userId}),{status:200});if(String(url).endsWith('/rpc/studio_admin_resolve_operation')){payload=JSON.parse(init.body);return new Response(JSON.stringify({operation_id:operationId,status:'refunded',credits_refunded:15}),{status:200});}return new Response('{}',{status:404});};
 try{const req=new Request('https://x.test/api',{method:'POST',headers:{Authorization:'Bearer valid.token','Content-Type':'application/json'},body:JSON.stringify({operationId,resolution:'refund_verified_failure',reason:'provider failure verified'})});const res=await adminResolveOperation(req);assert.equal(res.status,200);assert.equal(payload.p_admin_user_id,userId);assert.equal(payload.p_operation_id,operationId);assert.equal(payload.p_resolution,'refund_verified_failure');assert.equal((await res.json()).result.credits_refunded,15);}finally{globalThis.fetch=originalFetch;}
});

test('SQL reconciliation uses row locking, review-only transitions, refund ledger and audit',async()=>{
 const sql=await readFile(new URL('../supabase/migrations/202611190007_admin_operation_reconciliation.sql',import.meta.url),'utf8');
 assert.match(sql,/for update/i);assert.match(sql,/v_op\.status <> 'review_required'/i);assert.match(sql,/admin_verified_operation_refund/);assert.match(sql,/studio_operation_reconciliation_audit/);assert.match(sql,/grant execute on function public\.studio_admin_resolve_operation[\s\S]*to service_role/i);
});

import adminReconciliationAudit from '../netlify/functions/admin-reconciliation-audit.mjs';

test('reconciliation audit endpoint enforces method and authentication',async()=>{
 setup();assert.equal((await adminReconciliationAudit(new Request('https://x.test/api',{method:'POST'}))).status,405);
 assert.equal((await adminReconciliationAudit(new Request('https://x.test/api'))).status,401);
});

test('reconciliation audit endpoint returns paginated admin audit rows',async()=>{
 setup();const originalFetch=globalThis.fetch;let rpcCalled=false;
 globalThis.fetch=async url=>{if(String(url).endsWith('/auth/v1/user'))return new Response(JSON.stringify({id:userId}),{status:200});if(String(url).endsWith('/rpc/studio_admin_list_reconciliation_audit')){rpcCalled=true;return new Response(JSON.stringify([{audit_id:operationId,new_status:'refunded',reason:'verified'}]),{status:200});}return new Response('{}',{status:404});};
 try{const res=await adminReconciliationAudit(new Request('https://x.test/api?limit=30&offset=0',{headers:{Authorization:'Bearer valid.token'}}));assert.equal(res.status,200);assert.equal((await res.json()).audit[0].new_status,'refunded');assert.equal(rpcCalled,true);}finally{globalThis.fetch=originalFetch;}
});
