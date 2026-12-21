import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {supplierFixture} from './helpers/supplier-fixture.mjs';
test('queue grant migration works on an unmanaged fixture; managed Supabase additionally requires signed scheduling',async()=>{
 const f=await supplierFixture();try{
 await f.db.exec("create schema net;grant usage on schema net to public;create table net.http_request_queue(id integer,headers jsonb);grant select,insert on net.http_request_queue to public;create schema cron;create table cron.job(jobid integer,command text);insert into cron.job values(1,'synthetic-existing-operation');");
 for(const role of ['anon','authenticated']){await f.db.exec(`set role ${role}`);assert.equal((await f.db.query('select * from net.http_request_queue')).rows.length,0);await f.db.exec('reset role');}
 await f.db.exec(await readFile(new URL('../supabase/migrations/20261221000200_supplier_scheduler_permissions.sql',import.meta.url),'utf8'));
 for(const role of ['anon','authenticated']){await f.db.exec(`set role ${role}`);await assert.rejects(f.db.query('select * from net.http_request_queue'));await f.db.query("insert into net.http_request_queue values(1,'{\"synthetic\":true}')");await f.db.exec('reset role');}
 await f.db.exec('set role service_role');assert.equal((await f.db.query('select count(*)::int n from net.http_request_queue')).rows[0].n,2);await f.db.exec('reset role');
 assert.deepEqual((await f.db.query('select * from cron.job')).rows,[{jobid:1,command:'synthetic-existing-operation'}]);
 }finally{await f.db.close();}
});
