-- Additive Shopviaclone-only compatibility bootstrap. No existing public function/table/policy is replaced.
-- Generated from audited reservation/fulfillment logic; private schema prevents direct customer reads.
begin;
set local lock_timeout='3s';
set local statement_timeout='30s';
do $$ begin
if md5(pg_get_functiondef('public.adjust_balance(uuid,numeric,text,uuid,text,uuid)'::regprocedure)) <> '89a140f00320e4be9bd59c1ae2c3e342' then raise exception 'Deployed adjust_balance changed; compatibility review required'; end if;
if md5(pg_get_functiondef('public.purchase_digital_product(uuid,uuid,integer)'::regprocedure)) <> 'e054c6b9808a74dcf399d96e01d0601d' then raise exception 'Deployed purchase_digital_product changed; compatibility review required'; end if;
end $$;
create schema nexaverify_checkout;
revoke all on schema nexaverify_checkout from public,anon,authenticated;
grant usage on schema nexaverify_checkout to service_role;
create table nexaverify_checkout.purchase_intents (
 id uuid primary key default gen_random_uuid(), user_id uuid not null references public.profiles(id),
 request_key text not null, request_hash text not null, kind text not null,
 amount numeric(12,2) not null check(amount > 0),
 state text not null default 'dispatching' check(state in ('dispatching','accepted','bound','completed','review','rejected')),
 provider_result jsonb, specification jsonb not null default '{}', reference_id uuid, response jsonb, response_status integer,
 created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
 unique(user_id,request_key)
);
create table nexaverify_checkout.digital_purchase_keys (
 user_id uuid not null references public.profiles(id), request_key text not null,
 template_id uuid not null, quantity integer not null, order_id uuid not null references public.digital_orders(id),
 primary key(user_id,request_key)
);
create table nexaverify_checkout.digital_template_suppliers (
 template_id uuid primary key references public.digital_product_templates(id) on delete cascade,
 supplier_product_id text not null check(supplier_product_id ~ '^[1-9][0-9]{0,17}$'),
 updated_at timestamptz not null default now()
);
create table nexaverify_checkout.digital_checkout_requests (
 user_id uuid not null references public.profiles(id), request_key text not null,
 template_id uuid not null references public.digital_product_templates(id), quantity integer not null check(quantity>0),
 order_id uuid references public.digital_orders(id), intent_id uuid references nexaverify_checkout.purchase_intents(id),
 primary key(user_id,request_key), check((order_id is null)<>(intent_id is null))
);
create table nexaverify_checkout.digital_supplier_orders (
 intent_id uuid primary key references nexaverify_checkout.purchase_intents(id),
 supplier_order_id text not null unique check(length(supplier_order_id) between 1 and 128)
);
create table nexaverify_checkout.integration_leases(id uuid primary key default gen_random_uuid(), integration text not null, expires_at timestamptz not null);
create table nexaverify_checkout.integration_cache(key text primary key,value jsonb not null,expires_at timestamptz not null);
create index on nexaverify_checkout.integration_leases(integration,expires_at);
create table nexaverify_checkout.request_budgets(key text primary key,window_start timestamptz not null,count integer not null);
alter table nexaverify_checkout.purchase_intents enable row level security;
alter table nexaverify_checkout.digital_purchase_keys enable row level security;
alter table nexaverify_checkout.digital_template_suppliers enable row level security;
alter table nexaverify_checkout.digital_checkout_requests enable row level security;
alter table nexaverify_checkout.digital_supplier_orders enable row level security;
alter table nexaverify_checkout.integration_leases enable row level security;
alter table nexaverify_checkout.integration_cache enable row level security;
alter table nexaverify_checkout.request_budgets enable row level security;
create function nexaverify_checkout.reserve_purchase(p_user uuid,p_key text,p_hash text,p_kind text,p_amount numeric,p_spec jsonb default '{}')
returns jsonb language plpgsql security definer set search_path=nexaverify_checkout,public,pg_temp as $$
declare i nexaverify_checkout.purchase_intents;
begin
 perform 1 from public.profiles where id=p_user for update;
 select * into i from nexaverify_checkout.purchase_intents where user_id=p_user and request_key=p_key;
 if found then
  if i.request_hash<>p_hash then raise exception 'Idempotency conflict'; end if;
  return jsonb_build_object('claimed',false,'id',i.id);
 end if;
 if length(p_key)<16 or length(p_key)>100 then raise exception 'Invalid key'; end if;
 insert into nexaverify_checkout.purchase_intents(user_id,request_key,request_hash,kind,amount,specification)
 values(p_user,p_key,p_hash,p_kind,p_amount,p_spec) returning * into i;
 perform public.adjust_balance(p_user,-p_amount,'purchase',i.id,'Purchase reservation',null);
 return jsonb_build_object('claimed',true,'id',i.id);
end $$;
create function nexaverify_checkout.record_purchase_result(p_id uuid,p_result jsonb) returns void
language plpgsql security definer set search_path=nexaverify_checkout,public,pg_temp as $$
begin
 update nexaverify_checkout.purchase_intents set provider_result=p_result,state='accepted',updated_at=now()
 where id=p_id and state='dispatching';
 if not found then raise exception 'Invalid purchase transition'; end if;
end $$;
create function nexaverify_checkout.bind_purchase(p_id uuid,p_reference uuid,p_amount numeric) returns numeric
language plpgsql security definer set search_path=nexaverify_checkout,public,pg_temp as $$
declare i nexaverify_checkout.purchase_intents; b numeric; extra numeric;
begin
 -- Always lock account before intent to match reserve/settlement lock order.
 select * into strict i from nexaverify_checkout.purchase_intents where id=p_id;
 perform 1 from public.profiles where id=i.user_id for update;
 select * into strict i from nexaverify_checkout.purchase_intents where id=p_id for update;
 if i.state in ('bound','completed') then
  if i.reference_id<>p_reference or i.amount<>p_amount then raise exception 'Binding conflict'; end if;
  select balance into b from public.profiles where id=i.user_id; return b;
 end if;
 if i.state='accepted' and p_amount=0 and i.kind='rentals/extra' then
  b:=public.adjust_balance(i.user_id,i.amount,'refund',i.id,'Free additional activation reservation released',null);
  update nexaverify_checkout.purchase_intents set reference_id=p_reference,state='bound',updated_at=now() where id=p_id;
  return b;
 end if;
 if i.state<>'accepted' or p_amount<=0 or p_amount<>round(p_amount,2) then raise exception 'Invalid binding'; end if;
 extra:=p_amount-i.amount;
 if extra<>0 then
  -- Reconcile actual upstream charge without a second purchase. Insufficiency holds for review.
  select balance into b from public.profiles where id=i.user_id;
  if b-extra<0 then raise exception 'Reservation shortfall requires review'; end if;
  update public.profiles set balance=balance-extra where id=i.user_id;
  insert into public.transactions(user_id,type,amount,balance_after,reference_id,note)
  select i.user_id,case when extra>0 then 'purchase' else 'refund' end,-extra,b-extra,i.id,'Reservation price reconciliation';
 end if;
 update public.transactions set reference_id=p_reference where reference_id=i.id and user_id=i.user_id and type='purchase';
 update nexaverify_checkout.purchase_intents set reference_id=p_reference,amount=p_amount,state='bound',updated_at=now() where id=p_id;
 select balance into b from public.profiles where id=i.user_id; return b;
end $$;
create function nexaverify_checkout.reject_purchase(p_id uuid) returns void
language plpgsql security definer set search_path=nexaverify_checkout,public,pg_temp as $$
declare i nexaverify_checkout.purchase_intents;
begin
 select * into strict i from nexaverify_checkout.purchase_intents where id=p_id;
 perform 1 from public.profiles where id=i.user_id for update;
 select * into strict i from nexaverify_checkout.purchase_intents where id=p_id for update;
 if i.state='rejected' then return; end if;
 if i.state<>'dispatching' or i.provider_result is not null then raise exception 'Not a rejected dispatch'; end if;
 perform public.adjust_balance(i.user_id,i.amount,'refund',i.id,'Rejected purchase reservation released',null);
 update nexaverify_checkout.purchase_intents set state='rejected',updated_at=now() where id=p_id;
end $$;
create function nexaverify_checkout.complete_purchase(p_id uuid,p_response jsonb,p_status integer) returns void
language plpgsql security definer set search_path=nexaverify_checkout,public,pg_temp as $$
begin
 if p_status<200 or p_status>=300 then raise exception 'Invalid completion'; end if;
 update nexaverify_checkout.purchase_intents set response=p_response,response_status=p_status,state='completed',updated_at=now() where id=p_id and state='bound';
 if not found then raise exception 'Purchase not bound'; end if;
end $$;
create or replace function nexaverify_checkout.purchase_digital_once(p_user_id uuid,p_template_id uuid,p_quantity integer,p_key text)
returns public.digital_orders language plpgsql security definer set search_path=nexaverify_checkout,public,pg_temp as $$
declare k nexaverify_checkout.digital_purchase_keys; r nexaverify_checkout.digital_checkout_requests; o public.digital_orders;
begin
 if p_key is null or p_key!~'^[a-zA-Z0-9_-]{16,100}$' then raise exception 'Invalid request key'; end if;
 perform 1 from profiles where id=p_user_id for update;
 select * into k from nexaverify_checkout.digital_purchase_keys where user_id=p_user_id and request_key=p_key;
 if found then
  if k.template_id<>p_template_id or k.quantity<>p_quantity then raise exception 'Idempotency conflict'; end if;
  select * into strict o from digital_orders where id=k.order_id;return o;
 end if;
 select * into r from nexaverify_checkout.digital_checkout_requests where user_id=p_user_id and request_key=p_key;
 if found then
  if r.template_id<>p_template_id or r.quantity<>p_quantity then raise exception 'Idempotency conflict'; end if;
  raise exception 'Purchase confirmation pending; do not repeat';
 end if;
 o:=purchase_digital_product(p_user_id,p_template_id,p_quantity);
 insert into nexaverify_checkout.digital_purchase_keys values(p_user_id,p_key,p_template_id,p_quantity,o.id);
 return o;
end $$;
create function nexaverify_checkout.save_digital_template(p_template_id uuid,p_changes jsonb,p_supplier_product_id text default null,p_update_supplier boolean default false)
returns public.digital_product_templates language plpgsql security definer set search_path=nexaverify_checkout,public,pg_temp as $$
declare t public.digital_product_templates;
begin
 if jsonb_typeof(p_changes)<>'object' or p_changes-array['name','description','price_ngn','category_id','favorite','archived']<>'{}'::jsonb then raise exception 'Invalid template fields'; end if;
 if p_update_supplier and p_supplier_product_id is not null and p_supplier_product_id!~'^[1-9][0-9]{0,17}$' then raise exception 'Invalid supplier product'; end if;
 if p_template_id is null then
  insert into digital_product_templates(category_id,name,description,price_ngn)
  values((p_changes->>'category_id')::uuid,btrim(p_changes->>'name'),nullif(btrim(p_changes->>'description'),''),(p_changes->>'price_ngn')::numeric) returning * into t;
 else
  update digital_product_templates set
   name=case when p_changes?'name' then btrim(p_changes->>'name') else name end,
   description=case when p_changes?'description' then nullif(btrim(p_changes->>'description'),'') else description end,
   price_ngn=case when p_changes?'price_ngn' then (p_changes->>'price_ngn')::numeric else price_ngn end,
   category_id=case when p_changes?'category_id' then (p_changes->>'category_id')::uuid else category_id end,
   favorite=case when p_changes?'favorite' then (p_changes->>'favorite')::boolean else favorite end,
   archived=case when p_changes?'archived' then (p_changes->>'archived')::boolean else archived end,updated_at=now()
  where id=p_template_id returning * into t;
  if not found then raise exception 'Template unavailable'; end if;
 end if;
 if t.name is null or length(t.name)=0 or t.price_ngn<0 then raise exception 'Invalid template'; end if;
 if p_update_supplier then
  if p_supplier_product_id is null then delete from nexaverify_checkout.digital_template_suppliers where template_id=t.id;
  else insert into nexaverify_checkout.digital_template_suppliers(template_id,supplier_product_id) values(t.id,p_supplier_product_id)
    on conflict(template_id) do update set supplier_product_id=excluded.supplier_product_id,updated_at=now();
  end if;
 end if;
 return t;
end $$;
create function nexaverify_checkout.begin_digital_checkout(p_user_id uuid,p_template_id uuid,p_quantity integer,p_key text,
 p_supplier_ready boolean default false,p_expected_supplier_product_id text default null)
returns jsonb language plpgsql security definer set search_path=nexaverify_checkout,public,pg_temp as $$
declare t public.digital_product_templates; k nexaverify_checkout.digital_purchase_keys; r nexaverify_checkout.digital_checkout_requests;
 o public.digital_orders; i nexaverify_checkout.purchase_intents; product text; available bigint; total numeric; claim jsonb; spec jsonb;
begin
 if p_key is null or p_key!~'^[a-zA-Z0-9_-]{16,100}$' or p_quantity is null or p_quantity<=0 then raise exception 'Invalid purchase request'; end if;
 perform 1 from profiles where id=p_user_id for update;
 if not found then raise exception 'Account unavailable'; end if;
 -- Old completed purchases retain their original idempotency/history behavior.
 select * into k from nexaverify_checkout.digital_purchase_keys where user_id=p_user_id and request_key=p_key;
 if found then
  if k.template_id<>p_template_id or k.quantity<>p_quantity then raise exception 'Idempotency conflict'; end if;
  select * into strict o from digital_orders where id=k.order_id;
  return jsonb_build_object('state','completed','order',to_jsonb(o));
 end if;
 select * into r from nexaverify_checkout.digital_checkout_requests where user_id=p_user_id and request_key=p_key;
 if found then
  if r.template_id<>p_template_id or r.quantity<>p_quantity then raise exception 'Idempotency conflict'; end if;
  select * into strict i from nexaverify_checkout.purchase_intents where id=r.intent_id;
  if i.state='completed' then
   select * into strict o from digital_orders where id=i.id;
   return jsonb_build_object('state','completed','order',to_jsonb(o));
  end if;
  return jsonb_build_object('state',i.state,'intent_id',i.id,'claimed',false);
 end if;
 select * into t from digital_product_templates where id=p_template_id for update;
 if not found or t.archived then raise exception 'Product unavailable'; end if;
 select count(*) into available from digital_stock_items where template_id=p_template_id and status='available';
 if available>0 then
  if available<p_quantity then raise exception 'Insufficient stock'; end if;
  o:=purchase_digital_product(p_user_id,p_template_id,p_quantity);
  insert into nexaverify_checkout.digital_purchase_keys values(p_user_id,p_key,p_template_id,p_quantity,o.id);
  insert into nexaverify_checkout.digital_checkout_requests(user_id,request_key,template_id,quantity,order_id) values(p_user_id,p_key,p_template_id,p_quantity,o.id);
  return jsonb_build_object('state','completed','order',to_jsonb(o));
 end if;
 select supplier_product_id into product from nexaverify_checkout.digital_template_suppliers where template_id=p_template_id;
 if product is null then raise exception 'Insufficient stock'; end if;
 if p_quantity>1000 then raise exception 'Invalid supplier quantity'; end if;
 total:=round(t.price_ngn*p_quantity,2);
 if total<=0 or total>9999999999.99 then raise exception 'Invalid order amount'; end if;
 if (select balance from profiles where id=p_user_id)<total then raise exception 'Insufficient balance'; end if;
 if not p_supplier_ready or product is distinct from p_expected_supplier_product_id then
  return jsonb_build_object('state','needs_supplier','supplier_product_id',product);
 end if;
 spec:=jsonb_build_object('template_id',t.id,'template_name',t.name,'template_description',t.description,
  'category_name',(select name from digital_categories where id=t.category_id),'quantity',p_quantity,
  'unit_price_ngn',t.price_ngn,'supplier_product_id',product);
 claim:=nexaverify_checkout.reserve_purchase(p_user_id,p_key,'digital-v1:'||p_template_id::text||':'||p_quantity::text,'digital-accounts/fallback',total,spec);
 if not (claim->>'claimed')::boolean then raise exception 'Idempotency conflict'; end if;
 insert into nexaverify_checkout.digital_checkout_requests(user_id,request_key,template_id,quantity,intent_id)
 values(p_user_id,p_key,p_template_id,p_quantity,(claim->>'id')::uuid);
 return jsonb_build_object('state','dispatching','intent_id',claim->'id','claimed',true,'supplier_product_id',product);
end $$;
create function nexaverify_checkout.fulfill_digital_fallback(p_id uuid)
returns public.digital_orders language plpgsql security definer set search_path=nexaverify_checkout,public,pg_temp as $$
declare i nexaverify_checkout.purchase_intents; o public.digital_orders; credentials jsonb; tx text; qty integer;
begin
 select * into strict i from nexaverify_checkout.purchase_intents where id=p_id;
 perform 1 from profiles where id=i.user_id for update;
 select * into strict i from nexaverify_checkout.purchase_intents where id=p_id for update;
 if i.kind<>'digital-accounts/fallback' then raise exception 'Invalid purchase kind'; end if;
 if i.state='completed' then select * into strict o from digital_orders where id=i.id; return o; end if;
 if i.state<>'accepted' then raise exception 'Authoritative delivery required'; end if;
 tx:=i.provider_result->>'transactionId';qty:=(i.specification->>'quantity')::integer;
 if tx is null or tx!~'^[a-zA-Z0-9_-]{1,128}$' or jsonb_typeof(i.provider_result->'accounts') is distinct from 'array'
    or jsonb_array_length(i.provider_result->'accounts')<>qty then raise exception 'Incomplete delivery'; end if;
 if exists(select 1 from jsonb_array_elements(i.provider_result->'accounts') a where jsonb_typeof(a)<>'string' or length(a#>>'{}')=0 or length(a#>>'{}')>32768)
    then raise exception 'Invalid delivery'; end if;
 select jsonb_agg(jsonb_build_object('id',i.id::text||':'||n,'account_data',a#>>'{}','created_at',now()) order by n)
 into credentials from jsonb_array_elements(i.provider_result->'accounts') with ordinality as items(a,n);
 insert into nexaverify_checkout.digital_supplier_orders(intent_id,supplier_order_id) values(i.id,tx);
 insert into digital_orders(id,user_id,template_id,template_name,template_description,category_name,quantity,unit_price_ngn,total_ngn,credentials_snapshot)
 values(i.id,i.user_id,(i.specification->>'template_id')::uuid,i.specification->>'template_name',i.specification->>'template_description',i.specification->>'category_name',qty,
 (i.specification->>'unit_price_ngn')::numeric,i.amount,credentials) returning * into o;
 perform nexaverify_checkout.bind_purchase(i.id,o.id,i.amount);
 perform nexaverify_checkout.complete_purchase(i.id,jsonb_build_object('order',to_jsonb(o),'credentials',credentials),200);
 insert into nexaverify_checkout.digital_purchase_keys values(i.user_id,i.request_key,(i.specification->>'template_id')::uuid,qty,o.id);
 return o;
end $$;
create function nexaverify_checkout.take_request_budget(p_key text,p_limit integer) returns boolean language plpgsql security definer set search_path=nexaverify_checkout,public,pg_temp as $$
declare c integer; begin
 if p_key is null or length(p_key)>200 or p_limit<1 or p_limit>1000 then return false; end if;
 insert into nexaverify_checkout.request_budgets values(p_key,date_trunc('minute',now()),1)
 on conflict(key) do update set window_start=date_trunc('minute',now()),count=case when request_budgets.window_start=date_trunc('minute',now()) then request_budgets.count+1 else 1 end returning count into c;
 return c<=p_limit;
end $$;
create function nexaverify_checkout.acquire_integration_lease(p_integration text,p_calls integer,p_concurrency integer)
returns uuid language plpgsql security definer set search_path=nexaverify_checkout,public,pg_temp as $$
declare lease uuid;
begin
 if p_calls<1 or p_calls>600 or p_concurrency<1 or p_concurrency>20 or length(p_integration)>60 then return null; end if;
 -- Shared lock serializes budget and lease count across all instances.
 perform pg_advisory_xact_lock(hashtextextended('integration:'||p_integration,0));
 delete from nexaverify_checkout.integration_leases where integration=p_integration and expires_at<now();
 if (select count(*) from nexaverify_checkout.integration_leases where integration=p_integration)>=p_concurrency then return null; end if;
 if not nexaverify_checkout.take_request_budget('integration:'||p_integration,p_calls) then return null; end if;
 insert into nexaverify_checkout.integration_leases(integration,expires_at) values(p_integration,now()+interval '60 seconds') returning id into lease;
 return lease;
end $$;
create function public.shop_checkout_begin(p_user_id uuid,p_template_id uuid,p_quantity integer,p_key text,p_supplier_ready boolean default false,p_expected_supplier_product_id text default null) returns jsonb language sql security invoker set search_path='' as $$ select nexaverify_checkout.begin_digital_checkout($1,$2,$3,$4,$5,$6); $$;
create function public.shop_checkout_record(p_id uuid,p_result jsonb) returns void language sql security invoker set search_path='' as $$ select nexaverify_checkout.record_purchase_result($1,$2); $$;
create function public.shop_checkout_reject(p_id uuid) returns void language sql security invoker set search_path='' as $$ select nexaverify_checkout.reject_purchase($1); $$;
create function public.shop_checkout_fulfill(p_id uuid) returns public.digital_orders language sql security invoker set search_path='' as $$ select nexaverify_checkout.fulfill_digital_fallback($1); $$;
create function public.shop_template_save(p_template_id uuid,p_changes jsonb,p_supplier_product_id text default null,p_update_supplier boolean default false) returns public.digital_product_templates language sql security invoker set search_path='' as $$ select nexaverify_checkout.save_digital_template($1,$2,$3,$4); $$;
create function public.shop_template_mappings(p_ids uuid[] default null) returns table(template_id uuid,supplier_product_id text) language sql security invoker set search_path='' as $$ select template_id,supplier_product_id from nexaverify_checkout.digital_template_suppliers where $1 is null or template_id=any($1); $$;
create function public.shop_integration_acquire() returns uuid language sql security invoker set search_path='' as $$ select nexaverify_checkout.acquire_integration_lease('digital-supplier',60,5); $$;
create function public.shop_integration_release(p_id uuid) returns void language sql security invoker set search_path='' as $$ delete from nexaverify_checkout.integration_leases where id=$1; $$;
create function public.shop_cache_get(p_key text) returns jsonb language sql security invoker set search_path='' as $$ select value from nexaverify_checkout.integration_cache where key=$1 and expires_at>now(); $$;
create function public.shop_cache_put(p_key text,p_value jsonb,p_seconds integer) returns void language plpgsql security invoker set search_path='' as $$ begin if length(p_key)>200 or p_seconds<1 or p_seconds>60 then raise exception 'Invalid cache request'; end if; insert into nexaverify_checkout.integration_cache values(p_key,p_value,now()+make_interval(secs=>p_seconds)) on conflict(key) do update set value=excluded.value,expires_at=excluded.expires_at; end $$;
create function public.shop_account_budget(p_user_id uuid) returns boolean language sql security invoker set search_path='' as $$ select nexaverify_checkout.take_request_budget('checkout:'||$1::text,20); $$;
create function public.shop_pending_checkouts() returns table(id uuid,user_id uuid,state text,amount numeric,created_at timestamptz,template_name text) language sql security invoker set search_path='' as $$ select id,user_id,state,amount,created_at,specification->>'template_name' from nexaverify_checkout.purchase_intents where state not in ('completed','rejected') order by created_at limit 100; $$;
create table nexaverify_checkout.release_metadata(version text primary key,applied_at timestamptz not null default now());
alter table nexaverify_checkout.release_metadata enable row level security;
insert into nexaverify_checkout.release_metadata(version) values('20261220000100_shop_checkout');
revoke all on all tables in schema nexaverify_checkout from public,anon,authenticated;
grant all on all tables in schema nexaverify_checkout to service_role;
revoke all on all functions in schema nexaverify_checkout from public,anon,authenticated;
grant execute on all functions in schema nexaverify_checkout to service_role;
revoke all on function public.shop_checkout_begin(uuid,uuid,integer,text,boolean,text) from public,anon,authenticated;
grant execute on function public.shop_checkout_begin(uuid,uuid,integer,text,boolean,text) to service_role;
revoke all on function public.shop_checkout_record(uuid,jsonb) from public,anon,authenticated;
grant execute on function public.shop_checkout_record(uuid,jsonb) to service_role;
revoke all on function public.shop_checkout_reject(uuid) from public,anon,authenticated;
grant execute on function public.shop_checkout_reject(uuid) to service_role;
revoke all on function public.shop_checkout_fulfill(uuid) from public,anon,authenticated;
grant execute on function public.shop_checkout_fulfill(uuid) to service_role;
revoke all on function public.shop_template_save(uuid,jsonb,text,boolean) from public,anon,authenticated;
grant execute on function public.shop_template_save(uuid,jsonb,text,boolean) to service_role;
revoke all on function public.shop_template_mappings(uuid[]) from public,anon,authenticated;
grant execute on function public.shop_template_mappings(uuid[]) to service_role;
revoke all on function public.shop_integration_acquire() from public,anon,authenticated;
grant execute on function public.shop_integration_acquire() to service_role;
revoke all on function public.shop_integration_release(uuid) from public,anon,authenticated;
grant execute on function public.shop_integration_release(uuid) to service_role;
revoke all on function public.shop_cache_get(text) from public,anon,authenticated;
grant execute on function public.shop_cache_get(text) to service_role;
revoke all on function public.shop_cache_put(text,jsonb,integer) from public,anon,authenticated;
grant execute on function public.shop_cache_put(text,jsonb,integer) to service_role;
revoke all on function public.shop_account_budget(uuid) from public,anon,authenticated;
grant execute on function public.shop_account_budget(uuid) to service_role;
revoke all on function public.shop_pending_checkouts() from public,anon,authenticated;
grant execute on function public.shop_pending_checkouts() to service_role;
notify pgrst,'reload schema';
commit;
