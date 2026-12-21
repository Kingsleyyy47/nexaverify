import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import sharp from 'sharp';
import {presentTemplates} from '../lib/catalog-presentation.mjs';
import {templateEditPatch} from '../lib/template-edit.mjs';
import {isUuid,numberValue} from '../lib/supplier-values.mjs';
import {readObjectBody} from '../lib/shop-request-body.mjs';
import {readLimitedJson} from '../lib/bounded-body.mjs';
async function load(file,deps){const id=randomUUID();globalThis[id]=deps;const source=(await readFile(new URL('../'+file,import.meta.url),'utf8')).replace(/^import[\s\S]*?;\r?\n/gm,'');return import('data:text/javascript;base64,'+Buffer.from(`const {${Object.keys(deps).join(',')}}=globalThis[${JSON.stringify(id)}];\n`+source).toString('base64'));}
const NextResponse={json:(body,options={})=>new Response(JSON.stringify(body),{status:options.status||200,headers:options.headers})};
const req=(origin='https://app.test',content='application/json')=>new Request('https://app.test/api/admin/supplier',{method:'POST',headers:{origin,'Content-Type':content},body:'{}'});
test('all supplier admin operations deny anonymous/customer sessions and hostile origins before supplier or database work',async()=>{
 let session={},calls=0;const security=await load('lib/shop-release-security.js',{baseSession:async()=>session,NextResponse});
 const admin=await load('lib/supplier-admin.js',{...security,NextResponse,supplierRpc:async()=>{calls++;return true;},readObjectBody,readLimitedJson,isUuid,numberValue,supplierError:()=>({status:503,error:'Unavailable'})});
 for(const s of [{},{user:{id:'customer'},profile:{role:'customer'}},{profile:{role:'admin'}}]){session=s;assert.equal((await admin.supplierAdmin(req())).response.status,403);}
 session={user:{id:'admin'},profile:{role:'admin'}};
 assert.equal((await admin.supplierAdmin(req('https://evil.test'),{mutation:true})).response.status,403);assert.equal(calls,0);
 assert.equal((await admin.supplierAdmin(req('https://evil.test','multipart/form-data'),{mutation:true,multipart:true})).response.status,403);
 assert.ok(!(await admin.supplierAdmin(req(),{mutation:true})).response);assert.equal(calls,1);
 for(const [file,methods] of [['supplier/route.js',['GET','POST']],['supplier/settings/route.js',['POST']],['supplier/import/route.js',['POST']],['supplier/imports/[id]/route.js',['PATCH']],['supplier/orders/route.js',['GET']],['supplier/image/route.js',['GET','POST']],['display-order/route.js',['GET','POST']],['digital-accounts/categories/reorder/route.js',['POST']]]){
  session={user:{id:'customer'},profile:{role:'customer'}};
  const route=await load('app/api/admin/'+file,{...admin,NextResponse,supplierRpc:()=>assert.fail('Unauthorized database operation'),supplierState:()=>assert.fail('Unauthorized supplier access'),syncSupplier:()=>assert.fail('Unauthorized provider call')});
  for(const method of methods){const r=await route[method](req(),{params:Promise.resolve({id:randomUUID()})});assert.equal(r.status,403,file+' '+method);assert.match(r.headers.get('Cache-Control'),/no-store/);}
 }
});
test('customer DTO excludes supplier IDs, costs, internal placement and unexpected fields',()=>{
 const templates=[{id:'one',category_id:'cat',name:'One',description:'D',price_ngn:10,favorite:true,costUsd:1,supplier_product_id:'99'},{id:'two',category_id:'cat',name:'Two',description:'D',price_ngn:20,favorite:false}];
 const positions=[{templateId:'one',position:1,imageUrl:null,explicitOrder:true},{templateId:'two',position:0,imageUrl:'https://store.test/image.webp',explicitOrder:true}];
 const dto=presentTemplates(templates,{one:{availableCount:1,costUsd:1},two:{availableCount:2,supplier_product_id:'99'}},positions);
 assert.deepEqual(dto.map(t=>t.id),['two','one']);assert.equal(dto[0].imageUrl,positions[1].imageUrl);assert.doesNotMatch(JSON.stringify(dto),/supplier|costUsd|explicitOrder|position/);
 assert.equal(presentTemplates(templates,{},positions.map(p=>({...p,explicitOrder:false})))[0].id,'one');
});
test('description-only template edits omit price and mapping so concurrent sync cannot disable automatic pricing',()=>{
 const original={name:'Name',description:'Original',price_ngn:'15210.00',category_id:'category',shopviacloneProductId:'99'};
 assert.deepEqual(templateEditPatch(original,{name:'Name',description:'Edited',priceNgn:15210,categoryId:'category',shopviacloneProductId:'99'}),{description:'Edited'});
 assert.deepEqual(templateEditPatch(original,{priceNgn:'17000'}),{priceNgn:'17000'});
});
test('raster image processing rejects SVG, oversized and invalid data and reencodes PNG',async()=>{
 const media=await load('lib/supplier-media.js',{sharp,createHash:()=>{},randomUUID,createAdminClient:()=>assert.fail('No storage writes'),integrationFetch:()=>assert.fail('No external call'),supplierRpc:()=>assert.fail('No database call'),imageSource:()=>null});
 await assert.rejects(media.rasterImage(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>')));
 await assert.rejects(media.rasterImage(Buffer.alloc(3*1024*1024+1)));
 const png=await sharp({create:{width:10,height:10,channels:3,background:'red'}}).png().toBuffer();const out=await media.rasterImage(png);assert.equal((await sharp(out).metadata()).format,'webp');
 await assert.rejects(media.boundedBytes(new Blob([Buffer.alloc(10)]).stream(),5));
});
test('checkout processes a fresh quote before reservation and does not redispatch uncertain purchases',async()=>{
 let calls=[],state={state:'needs_supplier',supplier_product_id:'99',automatic_pricing:true},price=10;
 const engine=await load('lib/digital-checkout.js',{MAX_SUPPLIER_QUANTITY:100,supplierProduct:async()=>({minimumQuantity:1,maximumQuantity:100,quote:{id:'99',costUsd:20}}),buySupplierProduct:async()=>{calls.push('paid-mock');throw Error('Unknown outcome');}});
 const admin={rpc:async(name,args)=>{calls.push(name);if(name==='shop_supplier_catalog_apply'){price=20;return {data:{},error:null};}if(name==='shop_checkout_quote_begin'){if(args.p_supplier_ready&&args.p_expected_price!==price)return {error:Error('Price changed; refresh checkout')};return {data:args.p_supplier_ready?{state:'dispatching',claimed:true,intent_id:'intent',supplier_product_id:'99'}:state};}return {data:null};}};
 await assert.rejects(engine.digitalCheckout(admin,{userId:'buyer',templateId:'template',quantity:1,key:'synthetic-price-key',expectedUnitPriceNgn:10}),/Price changed/);assert.ok(!calls.includes('paid-mock'));
 calls=[];price=20;assert.equal((await engine.digitalCheckout(admin,{userId:'buyer',templateId:'template',quantity:1,key:'synthetic-price-key',expectedUnitPriceNgn:20})).status,202);assert.equal(calls.filter(x=>x==='paid-mock').length,1);assert.ok(!calls.includes('shop_checkout_reject'));
 calls=[];state={state:'dispatching',claimed:false,intent_id:'intent'};assert.equal((await engine.digitalCheckout(admin,{userId:'buyer',templateId:'template',quantity:1,key:'synthetic-price-key',expectedUnitPriceNgn:20})).status,202);assert.ok(!calls.includes('paid-mock'));
});
test('signed scheduler rejects malformed or expired requests before RPC and uses a dedicated authorization scope',async()=>{
 let calls=0,args;const auth=await load('lib/supplier-cron.js',{supplierRpc:async(name,value)=>{calls++;assert.equal(name,'shop_supplier_cron_authorize');args=value;return true;}});
 const stamp=String(Math.floor(Date.now()/1000)),signature='a'.repeat(64),make=headers=>new Request('https://app.test/api/internal/supplier-sync',{method:'POST',headers});
 for(const headers of [{},{'x-cron-secret':'synthetic-existing-cron-secret'},{'x-supplier-timestamp':stamp,'x-supplier-signature':'bad'},{'x-supplier-timestamp':String(Number(stamp)-1000),'x-supplier-signature':signature}])assert.equal(await auth.supplierCronAuthorized(make(headers)),false);
 assert.equal(calls,0);assert.equal(await auth.supplierCronAuthorized(make({'x-supplier-timestamp':stamp,'x-supplier-signature':signature})),true);assert.deepEqual(args,{p_timestamp:Number(stamp),p_signature:signature});
 const route=await load('app/api/internal/supplier-sync/route.js',{NextResponse,supplierCronAuthorized:async()=>false,syncSupplier:()=>assert.fail('Unauthorized provider call')});assert.equal((await route.POST(make({}))).status,403);
});
