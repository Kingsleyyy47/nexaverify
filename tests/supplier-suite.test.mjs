import test from 'node:test';
import assert from 'node:assert/strict';
import {supplierFixture,snapshot,importItem,item} from './helpers/supplier-fixture.mjs';
import {retailPrice,normalizeSupplierProduct,imageSource} from '../lib/supplier-values.mjs';
test('supplier prices and image sources reject unsafe inputs',()=>{
 assert.equal(retailPrice(7.8,1500,30),15210);for(const args of [[0,1500,30],[7.8,0,30],[7.8,1500,-1],[Infinity,1500,30]])assert.equal(retailPrice(...args),null);
 for(const url of ['http://shopviaclone22.com/a.png','https://127.0.0.1/a','https://shopviaclone22.com.evil/a','https://shopviaclone22.com/a?api_key=secret','https://user@shopviaclone22.com/a'])assert.equal(imageSource(url),null);
 const p=normalizeSupplierProduct({id:9,name:'<b>Product</b>',description:'<script>bad()</script>Details',price:'7.80',amount:3,min:1,max:10},{id:1,name:'Category'});assert.equal(p.name,'Product');assert.equal(p.description,'Details');assert.equal(p.costUsd,7.8);
});
test('import is idempotent and sync reprices only opted-in imported products',async()=>{
 const f=await supplierFixture();try{
 const oldHash=(await f.db.query("select md5(pg_get_functiondef('public.adjust_balance(uuid,numeric,text,uuid,text,uuid)'::regprocedure)) hash")).rows[0].hash;
 await snapshot(f,[item(),item('100',2)]);const imported=await importItem(f);assert.equal(imported.priceNgn,15210);assert.equal((await importItem(f)).created,false);
 const overridden=await importItem(f,'100',{markupPercent:10});assert.equal(overridden.priceNgn,3300);
 await f.db.query('select shop_supplier_settings_save($1)',[JSON.stringify({useStoreRate:false,usdRate:1500,markupPercent:50,lowBalanceUsd:10})]);
 assert.equal((await f.db.query('select price_ngn from digital_product_templates where id=$1',[imported.templateId])).rows[0].price_ngn,'17550.00');
 assert.equal((await f.db.query('select price_ngn from digital_product_templates where id=$1',[overridden.templateId])).rows[0].price_ngn,'3300.00');
 assert.equal((await f.db.query('select price_ngn from digital_product_templates where id=$1',[f.template])).rows[0].price_ngn,'10.00');
 await snapshot(f,[{...item('99',8),name:'Changed upstream name',description:'Changed upstream text'},item('100',2)]);
 const row=(await f.db.query('select name,description,price_ngn from digital_product_templates where id=$1',[imported.templateId])).rows[0];assert.equal(row.name,'My store product');assert.equal(row.description,'My customer description');assert.equal(row.price_ngn,'18000.00');
 assert.equal((await f.db.query("select md5(pg_get_functiondef('public.adjust_balance(uuid,numeric,text,uuid,text,uuid)'::regprocedure)) hash")).rows[0].hash,oldHash);
 for(const role of ['anon','authenticated']){await f.db.exec(`set role ${role}`);await assert.rejects(f.db.query('select shop_supplier_catalog_read()'));await assert.rejects(f.db.query('select * from nexaverify_checkout.supplier_catalog'));await f.db.exec('reset role');}
 }finally{await f.db.close();}
});
test('live-price checkout rejects changed or missing prices before reservation and preserves retries',async()=>{
 const f=await supplierFixture();try{
 await snapshot(f);const imported=await importItem(f);await f.db.query('update profiles set balance=50000 where id=$1',[f.user]);
 await assert.rejects(f.db.query("select shop_checkout_begin($1,$2,1,'legacy-auto-key-0001',true,'99')",[f.user,imported.templateId]));
 await assert.rejects(f.db.query("select shop_checkout_quote_begin($1,$2,1,'tampered-price-key-1',true,'99',1)",[f.user,imported.templateId]));
 assert.equal((await f.db.query('select balance from profiles where id=$1',[f.user])).rows[0].balance,'50000.00');
 const reserved=(await f.db.query("select shop_checkout_quote_begin($1,$2,1,'good-price-key-00001',true,'99',15210) value",[f.user,imported.templateId])).rows[0].value;assert.equal(reserved.claimed,true);
 await snapshot(f,[item('99',9)]);const replay=(await f.db.query("select shop_checkout_quote_begin($1,$2,1,'good-price-key-00001',true,'99',15210) value",[f.user,imported.templateId])).rows[0].value;assert.equal(replay.claimed,false);
 assert.equal((await f.db.query('select balance from profiles where id=$1',[f.user])).rows[0].balance,'34790.00');
 }finally{await f.db.close();}
});
test('display ordering is atomic, rejects stale membership and preserves product images',async()=>{
 const f=await supplierFixture();try{
 await snapshot(f);const imported=await importItem(f);let state=(await f.db.query('select shop_supplier_display_order() value')).rows[0].value;
 const products={[f.category]:[imported.templateId,f.template]};const saved=(await f.db.query('select shop_supplier_save_order($1,$2,$3) value',[[f.category],JSON.stringify(products),state.revision])).rows[0].value;
 assert.equal(saved.positions.find(p=>p.templateId===imported.templateId).position,0);assert.equal(saved.positions.find(p=>p.templateId===imported.templateId).explicitOrder,true);
 await assert.rejects(f.db.query('select shop_supplier_save_order($1,$2,$3)',[[f.category],JSON.stringify(products),state.revision]));
 await assert.rejects(f.db.query('select shop_supplier_save_order($1,$2,$3)',[[f.category],JSON.stringify({[f.category]:[imported.templateId,imported.templateId]}),saved.revision]));
 assert.equal((await f.db.query('select shop_supplier_display_order() value')).rows[0].value.revision,saved.revision);
 const category=(await f.db.query("select to_jsonb(shop_supplier_category_create('New category')) value")).rows[0].value;assert.ok(category.sort_order>0);
 }finally{await f.db.close();}
});
test('manual price edits stop auto pricing without changing unrelated favorite edits',async()=>{
 const f=await supplierFixture();try{
 await snapshot(f);const imported=await importItem(f);
 await f.db.query("select shop_template_save($1,'{\"favorite\":true}',null,false)",[imported.templateId]);assert.equal((await f.db.query('select auto_pricing from nexaverify_checkout.supplier_imports where template_id=$1',[imported.templateId])).rows[0].auto_pricing,true);
 await assert.rejects(f.db.query("select shop_template_save($1,'{}','100',true)",[imported.templateId]));
 await f.db.query("select shop_template_save($1,'{\"price_ngn\":16000}',null,false)",[imported.templateId]);await snapshot(f,[item('99',9)]);
 assert.equal((await f.db.query('select price_ngn from digital_product_templates where id=$1',[imported.templateId])).rows[0].price_ngn,'16000.00');
 }finally{await f.db.close();}
});
test('rollback compatibility retains imported mappings, current retail and accepted deliveries',async()=>{
 const f=await supplierFixture();try{
 await snapshot(f);const imported=await importItem(f);await f.db.query('update profiles set balance=50000 where id=$1',[f.user]);
 const intent=(await f.db.query("select shop_checkout_quote_begin($1,$2,1,'rollback-reserved-key-01',true,'99',15210) value",[f.user,imported.templateId])).rows[0].value;
 await f.db.query('select shop_checkout_record($1,$2)',[intent.intent_id,JSON.stringify({transactionId:'synthetic-before-rollback',accounts:['synthetic|rollback']})]);
 await f.db.exec('update nexaverify_checkout.supplier_imports set auto_pricing=false');
 const replay=(await f.db.query("select shop_checkout_begin($1,$2,1,'rollback-reserved-key-01',true,'99') value",[f.user,imported.templateId])).rows[0].value;assert.equal(replay.state,'accepted');assert.equal(replay.claimed,false);
 const receipt=(await f.db.query('select to_jsonb(shop_checkout_fulfill($1)) value',[intent.intent_id])).rows[0].value;assert.equal(receipt.credentials_snapshot[0].account_data,'synthetic|rollback');
 const legacy=(await f.db.query("select shop_checkout_begin($1,$2,1,'rollback-new-manual-key-1',true,'99') value",[f.user,imported.templateId])).rows[0].value;assert.equal(legacy.claimed,true);
 assert.equal((await f.db.query('select balance from profiles where id=$1',[f.user])).rows[0].balance,'19580.00');
 assert.equal((await f.db.query('select price_ngn from digital_product_templates where id=$1',[imported.templateId])).rows[0].price_ngn,'15210.00');
 }finally{await f.db.close();}
});
