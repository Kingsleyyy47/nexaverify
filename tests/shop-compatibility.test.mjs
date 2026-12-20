import test from "node:test";
import assert from "node:assert/strict";
import {shopFixture} from "./helpers/shop-compat-fixture.mjs";
test("isolated shop migration retains deployed wallet functions/history and enforces private grants",async()=>{
 const f=await shopFixture();try{
 assert.equal((await f.db.query("select balance from profiles where id=$1",[f.user])).rows[0].balance,"1000.00");
 for(const role of ['anon','authenticated']){
  await f.db.exec(`set role ${role}`);
  await assert.rejects(f.db.query("select * from nexaverify_checkout.digital_template_suppliers"));
  await assert.rejects(f.db.query("select shop_template_mappings()"));
  await assert.rejects(f.db.query("select shop_checkout_begin($1,$2,1,'synthetic-request-001')",[f.user,f.template]));
  await f.db.exec('reset role');
 }
 assert.equal((await f.db.query("select version() v")).rows.length,1);
 }finally{await f.db.close();}
});
test("production-compatible checkout switches local/supplier/restock, fences retries and settles one receipt",async()=>{
 const f=await shopFixture();try{
 await f.db.query("select shop_template_save($1,'{}','99',true)",[f.template]);
 await f.db.query("insert into digital_stock_items(template_id,username) values($1,'synthetic-local')",[f.template]);
 const call=async(key,ready=false)=>(await f.db.query("select shop_checkout_begin($1,$2,1,$3,$4,'99') value",[f.user,f.template,key,ready])).rows[0].value;
 const local=await call('synthetic-local-key-001');assert.equal(local.state,'completed');
 assert.equal((await call('synthetic-supplier-key-1')).state,'needs_supplier');
 const reserved=await call('synthetic-supplier-key-1',true);assert.equal(reserved.claimed,true);
 assert.equal((await call('synthetic-supplier-key-1',true)).claimed,false);
 assert.equal((await f.db.query("select balance from profiles where id=$1",[f.user])).rows[0].balance,'980.00');
 await f.db.query("select shop_checkout_record($1,$2)",[reserved.intent_id,JSON.stringify({transactionId:'synthetic-supplier-tx',accounts:['synthetic|exact-credential']})]);
 const order=(await f.db.query("select to_jsonb(shop_checkout_fulfill($1)) value",[reserved.intent_id])).rows[0].value;
 assert.equal(order.credentials_snapshot[0].account_data,'synthetic|exact-credential');
 assert.deepEqual((await f.db.query("select to_jsonb(shop_checkout_fulfill($1)) value",[reserved.intent_id])).rows[0].value,order);
 await f.db.query("insert into digital_stock_items(template_id,username) values($1,'synthetic-restock')",[f.template]);
 assert.equal((await call('synthetic-new-local-001')).order.credentials_snapshot[0].username,'synthetic-restock');
 assert.equal((await call('synthetic-supplier-key-1')).order.id,order.id);
 const uncertain=await call('synthetic-uncertain-001',true);assert.equal(uncertain.state,'dispatching');
 assert.equal((await call('synthetic-uncertain-001',true)).claimed,false);
 await f.db.query("select shop_checkout_reject($1)",[uncertain.intent_id]);await f.db.query("select shop_checkout_reject($1)",[uncertain.intent_id]);
 assert.equal((await f.db.query("select count(*)::int n from transactions where type='refund' and reference_id=$1",[uncertain.intent_id])).rows[0].n,1);
 assert.equal((await f.db.query("select balance from profiles where id=$1",[f.user])).rows[0].balance,'970.00');
 }finally{await f.db.close();}
});
