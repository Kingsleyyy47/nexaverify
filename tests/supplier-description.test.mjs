import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {supplierCustomerDescription} from '../lib/supplier-description.mjs';
import {supplierFixture,snapshot,item,importItem} from './helpers/supplier-fixture.mjs';
test('supplier customer description includes product identity and supplier details without duplicate titles',()=>{
 assert.equal(supplierCustomerDescription({name:'AUSTRALIA country FB (20–500 friends)',description:'FORMAT: UID|PASS|2FA'}),'AUSTRALIA country FB (20–500 friends)\n\nFORMAT: UID|PASS|2FA');
 assert.equal(supplierCustomerDescription({name:'Name',description:'Name\n\nDetails'}),'Name\n\nDetails');
 assert.equal(supplierCustomerDescription({name:'Name',description:''}),'Name');assert.equal(supplierCustomerDescription({name:'',description:'Details'}),'Details');
 assert.equal(supplierCustomerDescription({name:'Name',description:'x'.repeat(5000)}).length,4000);
});
test('existing untouched descriptions are enriched while custom text, orders and financial history stay unchanged',async()=>{
 const f=await supplierFixture();try{
 await snapshot(f,[item(),item('100'),item('101'),{...item('102'),description:''}]);
 const untouched=await importItem(f,'99',{description:'Original description'}),custom=await importItem(f,'100',{description:'My own customer instructions'}),complete=await importItem(f,'101',{description:'Upstream name\n\nOriginal description'}),empty=await importItem(f,'102',{description:''});
 await f.db.query('update profiles set balance=50000 where id=$1',[f.user]);await f.db.query("insert into digital_stock_items(template_id,username) values($1,'synthetic-description-history')",[untouched.templateId]);
 const order=(await f.db.query("select shop_checkout_quote_begin($1,$2,1,'description-history-key-1',false,null,15210) value",[f.user,untouched.templateId])).rows[0].value;assert.equal(order.state,'completed');
 const before=(await f.db.query("select (select jsonb_agg(to_jsonb(p)) from profiles p) profiles,(select jsonb_agg(to_jsonb(t)) from transactions t) transactions,(select jsonb_agg(to_jsonb(o)) from digital_orders o) orders")).rows;
 await f.db.exec(await readFile(new URL('../supabase/migrations/20261222000100_supplier_descriptions.sql',import.meta.url),'utf8'));
 for(const [id,expected]of [[untouched.templateId,'Upstream name\n\nOriginal description'],[custom.templateId,'My own customer instructions'],[complete.templateId,'Upstream name\n\nOriginal description'],[empty.templateId,'Upstream name']])assert.equal((await f.db.query('select description from digital_product_templates where id=$1',[id])).rows[0].description,expected);
 assert.deepEqual((await f.db.query("select (select jsonb_agg(to_jsonb(p)) from profiles p) profiles,(select jsonb_agg(to_jsonb(t)) from transactions t) transactions,(select jsonb_agg(to_jsonb(o)) from digital_orders o) orders")).rows,before);
 await snapshot(f,[{...item(),description:'Changed supplier description'},item('100'),item('101'),{...item('102'),description:''}]);assert.equal((await f.db.query('select description from digital_product_templates where id=$1',[untouched.templateId])).rows[0].description,'Upstream name\n\nOriginal description');
 }finally{await f.db.close();}
});
