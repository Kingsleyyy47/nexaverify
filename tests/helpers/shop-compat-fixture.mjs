import {readFile} from "node:fs/promises";
import {PGlite} from "@electric-sql/pglite";
import {randomUUID} from "node:crypto";
export async function shopFixture(){
 const db=new PGlite();
 await db.exec("create role anon;create role authenticated;create role service_role bypassrls;create schema auth;create table auth.users(id uuid primary key);grant usage on schema public to anon,authenticated,service_role;");
 await db.exec(await readFile(new URL("../fixtures/shop-production-schema.sql",import.meta.url),"utf8"));
 const user=randomUUID(),category=randomUUID(),template=randomUUID();
 await db.query("insert into auth.users values($1)",[user]);
 await db.query("insert into profiles(id,email,balance) values($1,'synthetic@example.test',1000)",[user]);
 await db.query("insert into digital_categories(id,name) values($1,'Synthetic category')",[category]);
 await db.query("insert into digital_product_templates(id,category_id,name,price_ngn) values($1,$2,'Synthetic product',10)",[template,category]);
 const publicFunctions=(await db.query("select oid::regprocedure::text as name,md5(pg_get_functiondef(oid)) as hash from pg_proc where pronamespace='public'::regnamespace order by 1")).rows;
 await db.exec(await readFile(new URL("../../supabase/migrations/20261220000100_shop_checkout_compatibility.sql",import.meta.url),"utf8"));
 const after=(await db.query("select oid::regprocedure::text as name,md5(pg_get_functiondef(oid)) as hash from pg_proc where pronamespace='public'::regnamespace and proname not like 'shop_%' order by 1")).rows;
 if(JSON.stringify(publicFunctions)!==JSON.stringify(after))throw Error("Existing wallet function changed");
 const admin={async rpc(name,args={}){const entries=Object.entries(args);try{const call=`public.${name}(${entries.map(([key],i)=>`${key}=>$${i+1}`).join(',')})`;const isVoid=['shop_checkout_record','shop_checkout_reject','shop_cache_put','shop_integration_release','shop_supplier_sync_failed','shop_supplier_media_put'].includes(name);const result=await db.query(`select ${isVoid?call:`to_jsonb(${call})`} value`,entries.map(([key,value])=>['p_ids','p_category_ids'].includes(key)?value:value&&typeof value==='object'?JSON.stringify(value):value));return {data:isVoid?null:result.rows[0]?.value,error:null};}catch(error){return {data:null,error};}}};
 await db.exec("create table public.currency_rates(currency text primary key,ngn_per_unit numeric);insert into public.currency_rates values('USD',1500);");
 await db.exec(await readFile(new URL('../../supabase/migrations/20261221000100_supplier_catalog.sql',import.meta.url),'utf8'));
 return {db,user,category,template,admin};
}
