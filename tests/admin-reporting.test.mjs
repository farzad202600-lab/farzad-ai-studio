import test from 'node:test';
import assert from 'node:assert/strict';
import adminTransactions from '../netlify/functions/admin-transactions.mjs';
import adminUsageSummary from '../netlify/functions/admin-usage-summary.mjs';
const envKeys=['SUPABASE_URL','SUPABASE_ANON_KEY','SUPABASE_SERVICE_ROLE_KEY'];
const old=Object.fromEntries(envKeys.map(k=>[k,process.env[k]]));
test.after(()=>{for(const k of envKeys){if(old[k]===undefined)delete process.env[k];else process.env[k]=old[k];}});
function setup(){process.env.SUPABASE_URL='https://example.supabase.co';process.env.SUPABASE_ANON_KEY='anon-test';process.env.SUPABASE_SERVICE_ROLE_KEY='service-test';}
test('admin transactions rejects method and requires auth',async()=>{
 setup();
 assert.equal((await adminTransactions(new Request('https://x.test/api',{method:'POST'}))).status,405);
 const r=await adminTransactions(new Request('https://x.test/api?limit=50'));
 assert.equal(r.status,401);
});
test('admin transaction pagination validates before upstream RPC',async()=>{
 setup();const originalFetch=globalThis.fetch;globalThis.fetch=async(url)=>String(url).endsWith('/auth/v1/user')?new Response(JSON.stringify({id:'e1b2c3d4-e5f6-4789-8abc-123456789abc'}),{status:200}):new Response('{}',{status:500});
 try{const r=await adminTransactions(new Request('https://x.test/api?limit=999&offset=0',{headers:{Authorization:'Bearer test.token'}}));assert.equal(r.status,400);}finally{globalThis.fetch=originalFetch;}
});
test('admin usage summary requires auth and rejects method',async()=>{
 setup();assert.equal((await adminUsageSummary(new Request('https://x.test/api',{method:'POST'}))).status,405);
 const r=await adminUsageSummary(new Request('https://x.test/api'));
 assert.equal(r.status,401);
});
test('admin reporting endpoints return data only after verified auth and RPC',async()=>{
 setup();const originalFetch=globalThis.fetch;const calls=[];
 globalThis.fetch=async(url,init={})=>{calls.push(String(url));if(String(url).endsWith('/auth/v1/user'))return new Response(JSON.stringify({id:'e1b2c3d4-e5f6-4789-8abc-123456789abc'}),{status:200});if(String(url).endsWith('/rpc/studio_admin_list_transactions'))return new Response(JSON.stringify([{transaction_id:'x',delta:25}]),{status:200});if(String(url).endsWith('/rpc/studio_admin_usage_summary'))return new Response(JSON.stringify({user_count:2,operation_count:4}),{status:200});return new Response('{}',{status:404});};
 try{
  const tx=await adminTransactions(new Request('https://x.test/api',{headers:{Authorization:'Bearer valid.token'}}));assert.equal(tx.status,200);assert.equal((await tx.json()).transactions.length,1);
  const sum=await adminUsageSummary(new Request('https://x.test/api',{headers:{Authorization:'Bearer valid.token'}}));assert.equal(sum.status,200);assert.equal((await sum.json()).summary.user_count,2);
  assert.equal(calls.some(u=>u.endsWith('/rpc/studio_admin_list_transactions')),true);
  assert.equal(calls.some(u=>u.endsWith('/rpc/studio_admin_usage_summary')),true);
 }finally{globalThis.fetch=originalFetch;}
});
