import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {randomUUID} from "node:crypto";
async function load(file,deps){const id=randomUUID();globalThis[id]=deps;const source=(await readFile(new URL('../'+file,import.meta.url),'utf8')).replace(/^import[\s\S]*?;\r?\n/gm,'');return import('data:text/javascript;base64,'+Buffer.from(`const {${Object.keys(deps).join(',')}}=globalThis[${JSON.stringify(id)}];\n`+source).toString('base64'));}
const NextResponse={json:(body,options={})=>new Response(JSON.stringify(body),{status:options.status||200})};
test('verified administrator session needs no additional authenticator; ordinary accounts are denied',async()=>{
 let role='admin';const security=await load('lib/shop-release-security.js',{baseSession:async()=>({user:{id:'verified-user'},profile:role?{role}:null,supabase:{auth:{getClaims:()=>assert.fail('MFA claims must not be required')}}}),NextResponse});
 assert.equal(security.isAdmin((await security.getSessionProfile()).profile),true);
 role='customer';assert.equal(security.isAdmin((await security.getSessionProfile()).profile),false);
 role=null;assert.equal(security.isAdmin((await security.getSessionProfile()).profile),false);
});
test('removing the authenticator requirement keeps origin and JSON mutation checks',async()=>{
 const security=await load('lib/shop-release-security.js',{baseSession:async()=>({}),NextResponse});
 const req=(origin,type='application/json')=>new Request('https://app.test/api/admin/digital-accounts/templates',{method:'POST',headers:{Origin:origin,'Content-Type':type},body:'{}'});
 assert.equal(security.shopMutationGuard(req('https://hostile.test')).status,403);
 assert.equal(security.shopMutationGuard(req('https://app.test','text/plain')).status,415);
 assert.equal(security.shopMutationGuard(req('https://app.test')),null);
});
test('ordinary accounts cannot invoke template or recovery operations by submitting an admin role',async()=>{
 const deps={NextResponse,getSessionProfile:async()=>({profile:{role:'customer'}}),isAdmin:profile=>profile?.role==='admin',shopMutationGuard:()=>null,createAdminClient:()=>assert.fail('Unauthorized database operation'),readObjectBody:async()=>({role:'admin'}),fetchAllRows:()=>assert.fail('Unauthorized read'),supplierProductId:()=>assert.fail('Unauthorized update')};
 const templates=await load('app/api/admin/digital-accounts/templates/route.js',deps);
 assert.equal((await templates.GET()).status,403);assert.equal((await templates.POST({})).status,403);
 const recovery=await load('app/api/admin/shop-checkout/recover/route.js',deps);assert.equal((await recovery.GET()).status,403);assert.equal((await recovery.POST({})).status,403);
});
