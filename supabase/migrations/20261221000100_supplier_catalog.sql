-- Supplier administration is private; only explicitly granted service RPCs cross PostgREST.
begin;
set local lock_timeout='3s';
set local statement_timeout='30s';
create table nexaverify_checkout.supplier_settings(
 id boolean primary key default true check(id), use_store_rate boolean not null default true,
 usd_rate numeric(18,6) check(usd_rate>0 and usd_rate<=1000000000),
 markup_percent numeric(8,3) not null default 30 check(markup_percent between 0 and 1000),
 low_balance_usd numeric(18,6) not null default 10 check(low_balance_usd>=0 and low_balance_usd<=1000000000),
 balance_usd numeric(18,6), balance_checked_at timestamptz, last_sync_at timestamptz,
 sync_error text, sync_token uuid, sync_lease_until timestamptz, last_started_at timestamptz
);
insert into nexaverify_checkout.supplier_settings(id) values(true);
create table nexaverify_checkout.supplier_catalog(
 product_id text primary key check(product_id~'^[1-9][0-9]{0,17}$'), category_id text not null,
 category_name text not null, name text not null, description text not null,
 cost_usd numeric(18,6) not null check(cost_usd>0 and cost_usd<=1000000000),
 stock integer not null check(stock>=0), minimum integer not null check(minimum>0),maximum integer not null check(maximum>=minimum),
 icon_url text, active boolean not null default true, seen_at timestamptz not null default now()
);
create table nexaverify_checkout.supplier_imports(
 template_id uuid primary key references public.digital_product_templates(id) on delete cascade,
 product_id text not null unique references nexaverify_checkout.supplier_catalog(product_id),
 markup_percent numeric(8,3) check(markup_percent between 0 and 1000), auto_pricing boolean not null default true,
 created_at timestamptz not null default now(),updated_at timestamptz not null default now()
);
create table nexaverify_checkout.catalog_presentations(
 template_id uuid primary key references public.digital_product_templates(id) on delete cascade,
 position bigint not null check(position>=0),image_url text,manual boolean not null default false
);
insert into nexaverify_checkout.catalog_presentations(template_id,position)
 select id,row_number() over(partition by category_id order by created_at,id)-1 from public.digital_product_templates;
create table nexaverify_checkout.supplier_media(source_key text primary key,public_url text not null);
alter table nexaverify_checkout.supplier_settings enable row level security;
alter table nexaverify_checkout.supplier_catalog enable row level security;
alter table nexaverify_checkout.supplier_imports enable row level security;
alter table nexaverify_checkout.catalog_presentations enable row level security;
alter table nexaverify_checkout.supplier_media enable row level security;
revoke all on nexaverify_checkout.supplier_settings,nexaverify_checkout.supplier_catalog,nexaverify_checkout.supplier_imports,nexaverify_checkout.catalog_presentations,nexaverify_checkout.supplier_media from public,anon,authenticated;
grant all on nexaverify_checkout.supplier_settings,nexaverify_checkout.supplier_catalog,nexaverify_checkout.supplier_imports,nexaverify_checkout.catalog_presentations,nexaverify_checkout.supplier_media to service_role;

create function nexaverify_checkout.supplier_rate() returns numeric language sql stable set search_path='' as $$
 select case when s.use_store_rate then (select ngn_per_unit from public.currency_rates where currency='USD') else s.usd_rate end from nexaverify_checkout.supplier_settings s where s.id;
$$;
create function nexaverify_checkout.supplier_price(p_cost numeric,p_markup numeric) returns numeric language plpgsql stable set search_path='' as $$
declare r numeric;v numeric; begin
 r:=nexaverify_checkout.supplier_rate(); if r is null or r<=0 or r>1000000000 or p_cost is null or p_cost<=0 or p_cost>1000000000 or p_markup<0 or p_markup>1000 then return null;end if;
 v:=round(p_cost*r*(1+p_markup/100),2);if v<=0 or v>9999999999.99 then return null;end if;return v;
end $$;
create function nexaverify_checkout.supplier_reprice() returns integer language plpgsql security definer set search_path='' as $$
declare n integer;begin
 update public.digital_product_templates t set price_ngn=nexaverify_checkout.supplier_price(c.cost_usd,coalesce(i.markup_percent,s.markup_percent)),updated_at=now()
 from nexaverify_checkout.supplier_imports i join nexaverify_checkout.supplier_catalog c on c.product_id=i.product_id cross join nexaverify_checkout.supplier_settings s
 where s.id and t.id=i.template_id and i.auto_pricing and c.active
 and nexaverify_checkout.supplier_price(c.cost_usd,coalesce(i.markup_percent,s.markup_percent)) is not null
 and t.price_ngn is distinct from nexaverify_checkout.supplier_price(c.cost_usd,coalesce(i.markup_percent,s.markup_percent));
 get diagnostics n=row_count;return n;
end $$;
create function public.shop_supplier_settings_get() returns jsonb language sql security invoker set search_path='' as $$
 select jsonb_build_object('useStoreRate',s.use_store_rate,'usdRate',nexaverify_checkout.supplier_rate(),'customUsdRate',s.usd_rate,'markupPercent',s.markup_percent,'lowBalanceUsd',s.low_balance_usd,'balanceUsd',s.balance_usd,'balanceCheckedAt',s.balance_checked_at,'lastSyncAt',s.last_sync_at,'syncError',s.sync_error,'importedCount',(select count(*) from nexaverify_checkout.supplier_imports),'catalogCount',(select count(*) from nexaverify_checkout.supplier_catalog where active)) from nexaverify_checkout.supplier_settings s where id;
$$;
create function public.shop_supplier_settings_save(p_values jsonb) returns jsonb language plpgsql security invoker set search_path='' as $$
declare n integer;begin
 if jsonb_typeof(p_values)<>'object' or p_values-array['useStoreRate','usdRate','markupPercent','lowBalanceUsd']<>'{}'::jsonb then raise exception 'Invalid settings';end if;
 perform pg_advisory_xact_lock(hashtextextended('nexa:supplier-sync',0));
 update nexaverify_checkout.supplier_settings set use_store_rate=(p_values->>'useStoreRate')::boolean,usd_rate=(p_values->>'usdRate')::numeric,markup_percent=(p_values->>'markupPercent')::numeric,low_balance_usd=(p_values->>'lowBalanceUsd')::numeric where id;
 if nexaverify_checkout.supplier_rate() is null or nexaverify_checkout.supplier_rate()<=0 then raise exception 'Set a valid USD exchange rate';end if;
 n:=nexaverify_checkout.supplier_reprice();return public.shop_supplier_settings_get()||jsonb_build_object('repriced',n);
end $$;
create function public.shop_supplier_sync_claim(p_force boolean default false) returns uuid language plpgsql security invoker set search_path='' as $$
declare s nexaverify_checkout.supplier_settings;t uuid;begin
 select * into strict s from nexaverify_checkout.supplier_settings where id for update;
 if s.sync_lease_until>now() or s.last_started_at>now()-(case when p_force then interval '10 seconds' else interval '50 seconds' end) then return null;end if;
 t:=gen_random_uuid();update nexaverify_checkout.supplier_settings set sync_token=t,sync_lease_until=now()+interval '90 seconds',last_started_at=now() where id;return t;
end $$;
create function public.shop_supplier_catalog_apply(p_products jsonb,p_balance numeric default null,p_token uuid default null,p_full boolean default true) returns jsonb language plpgsql security invoker set search_path='' as $$
declare row jsonb;s nexaverify_checkout.supplier_settings;ids text[]:='{}';n integer;begin
 if jsonb_typeof(p_products)<>'array' or jsonb_array_length(p_products)>2000 then raise exception 'Invalid catalog snapshot';end if;
 perform pg_advisory_xact_lock(hashtextextended('nexa:supplier-sync',0));
 select * into strict s from nexaverify_checkout.supplier_settings where id for update;
 if p_full and (p_token is null or p_token is distinct from s.sync_token or s.sync_lease_until<now()) then raise exception 'Stale synchronization';end if;
 for row in select value from jsonb_array_elements(p_products) order by value->>'id' loop
  if jsonb_typeof(row)<>'object' or row->>'id'!~'^[1-9][0-9]{0,17}$' or length(row->>'name')>300 or length(row->>'description')>4000 then raise exception 'Invalid catalog item';end if;
  ids:=array_append(ids,row->>'id');
  insert into nexaverify_checkout.supplier_catalog(product_id,category_id,category_name,name,description,cost_usd,stock,minimum,maximum,icon_url,active,seen_at)
  values(row->>'id',coalesce(row->>'categoryId','uncategorized'),coalesce(row->>'categoryName','Other'),row->>'name',coalesce(row->>'description',''),(row->>'costUsd')::numeric,(row->>'stock')::integer,(row->>'minimum')::integer,(row->>'maximum')::integer,row->>'icon',true,now())
  on conflict(product_id) do update set category_id=case when p_full then excluded.category_id else supplier_catalog.category_id end,category_name=case when p_full then excluded.category_name else supplier_catalog.category_name end,name=excluded.name,description=excluded.description,cost_usd=excluded.cost_usd,stock=excluded.stock,minimum=excluded.minimum,maximum=excluded.maximum,icon_url=case when p_full then excluded.icon_url else supplier_catalog.icon_url end,active=true,seen_at=now();
 end loop;
 if p_full then update nexaverify_checkout.supplier_catalog set active=false,stock=0,seen_at=now() where not(product_id=any(ids));end if;
 n:=nexaverify_checkout.supplier_reprice();
 if p_full then update nexaverify_checkout.supplier_settings set balance_usd=case when p_balance>=0 and p_balance<=1000000000 then p_balance else null end,balance_checked_at=case when p_balance is not null then now() else null end,last_sync_at=now(),sync_error=null,sync_token=null,sync_lease_until=null where id;end if;
 return jsonb_build_object('products',cardinality(ids),'repriced',n);
end $$;
create function public.shop_supplier_sync_failed(p_token uuid) returns void language sql security invoker set search_path='' as $$
 update nexaverify_checkout.supplier_settings set sync_error='Supplier sync unavailable',sync_token=null,sync_lease_until=null where id and sync_token=$1;
$$;
create function public.shop_supplier_catalog_read() returns jsonb language sql security invoker set search_path='' as $$
 select coalesce(jsonb_agg(jsonb_build_object('id',c.product_id,'categoryId',c.category_id,'categoryName',c.category_name,'name',c.name,'description',c.description,'costUsd',c.cost_usd,'stock',c.stock,'minimum',c.minimum,'maximum',c.maximum,'hasIcon',c.icon_url is not null,'active',c.active,'seenAt',c.seen_at,'templateId',i.template_id,'markupOverride',i.markup_percent,'autoPricing',i.auto_pricing,'displayName',t.name,'displayDescription',t.description,'storeCategoryId',t.category_id,'priceNgn',t.price_ngn,'archived',t.archived,'imageUrl',p.image_url,'previewPriceNgn',nexaverify_checkout.supplier_price(c.cost_usd,coalesce(i.markup_percent,s.markup_percent))) order by c.category_name,c.name),'[]'::jsonb)
 from nexaverify_checkout.supplier_catalog c left join nexaverify_checkout.supplier_imports i on i.product_id=c.product_id left join public.digital_product_templates t on t.id=i.template_id left join nexaverify_checkout.catalog_presentations p on p.template_id=t.id cross join nexaverify_checkout.supplier_settings s where s.id;
$$;
create function public.shop_supplier_import(p_values jsonb) returns jsonb language plpgsql security invoker set search_path='' as $$
declare c nexaverify_checkout.supplier_catalog;s nexaverify_checkout.supplier_settings;t public.digital_product_templates;category uuid;price numeric;existing uuid;pos bigint;begin
 if jsonb_typeof(p_values)<>'object' or p_values-array['productId','name','description','categoryId','newCategoryName','markupPercent','imageUrl']<>'{}'::jsonb then raise exception 'Invalid import fields';end if;
 perform pg_advisory_xact_lock(hashtextextended('nexa:display-order',0));perform pg_advisory_xact_lock(hashtextextended('nexa:supplier-sync',0));
 select template_id into existing from nexaverify_checkout.supplier_imports where product_id=p_values->>'productId';
 if found then return jsonb_build_object('created',false,'templateId',existing);end if;
 select * into strict c from nexaverify_checkout.supplier_catalog where product_id=p_values->>'productId' and active;
 select * into strict s from nexaverify_checkout.supplier_settings where id;
 price:=nexaverify_checkout.supplier_price(c.cost_usd,coalesce((p_values->>'markupPercent')::numeric,s.markup_percent));if price is null then raise exception 'Pricing unavailable';end if;
 category:=nullif(p_values->>'categoryId','')::uuid;
 if category is null then
  if length(btrim(coalesce(p_values->>'newCategoryName',''))) not between 1 and 150 then raise exception 'Choose a store category';end if;
  insert into public.digital_categories(name,sort_order) select btrim(p_values->>'newCategoryName'),coalesce(max(sort_order),-1)+1 from public.digital_categories returning id into category;
 else perform 1 from public.digital_categories where id=category;if not found then raise exception 'Category unavailable';end if;end if;
 if length(btrim(coalesce(p_values->>'name',''))) not between 1 and 300 or length(coalesce(p_values->>'description',''))>4000 then raise exception 'Invalid product details';end if;
 insert into nexaverify_checkout.catalog_presentations(template_id,position,manual)
 select x.id,coalesce((select max(p.position) from nexaverify_checkout.catalog_presentations p join public.digital_product_templates a on a.id=p.template_id where a.category_id=category),-1)+row_number() over(order by x.created_at,x.id),coalesce((select bool_or(p.manual) from nexaverify_checkout.catalog_presentations p join public.digital_product_templates a on a.id=p.template_id where a.category_id=category),false)
 from public.digital_product_templates x left join nexaverify_checkout.catalog_presentations p on p.template_id=x.id where x.category_id=category and p.template_id is null;
 insert into public.digital_product_templates(category_id,name,description,price_ngn) values(category,btrim(p_values->>'name'),nullif(p_values->>'description',''),price) returning * into t;
 insert into nexaverify_checkout.supplier_imports(template_id,product_id,markup_percent) values(t.id,c.product_id,(p_values->>'markupPercent')::numeric);
 insert into nexaverify_checkout.digital_template_suppliers(template_id,supplier_product_id) values(t.id,c.product_id);
 select coalesce(max(position),-1)+1 into pos from nexaverify_checkout.catalog_presentations p join public.digital_product_templates x on x.id=p.template_id where x.category_id=category;
 insert into nexaverify_checkout.catalog_presentations(template_id,position,image_url,manual) values(t.id,pos,nullif(p_values->>'imageUrl',''),coalesce((select bool_or(p.manual) from nexaverify_checkout.catalog_presentations p join public.digital_product_templates a on a.id=p.template_id where a.category_id=category),false));
 return jsonb_build_object('created',true,'templateId',t.id,'priceNgn',price);
end $$;
create function public.shop_supplier_import_update(p_template_id uuid,p_values jsonb) returns jsonb language plpgsql security invoker set search_path='' as $$
declare i nexaverify_checkout.supplier_imports;c nexaverify_checkout.supplier_catalog;s nexaverify_checkout.supplier_settings;price numeric;old_category uuid;begin
 if jsonb_typeof(p_values)<>'object' or p_values-array['name','description','categoryId','markupPercent','autoPricing','manualPriceNgn','imageUrl','archived']<>'{}'::jsonb then raise exception 'Invalid product fields';end if;
 perform pg_advisory_xact_lock(hashtextextended('nexa:display-order',0));perform pg_advisory_xact_lock(hashtextextended('nexa:supplier-sync',0));
 select * into strict i from nexaverify_checkout.supplier_imports where template_id=p_template_id for update;
 select * into strict c from nexaverify_checkout.supplier_catalog where product_id=i.product_id;select * into strict s from nexaverify_checkout.supplier_settings where id;
 if length(btrim(coalesce(p_values->>'name',''))) not between 1 and 300 or length(coalesce(p_values->>'description',''))>4000 then raise exception 'Invalid product details';end if;
 if (p_values->>'autoPricing')::boolean then price:=nexaverify_checkout.supplier_price(c.cost_usd,coalesce((p_values->>'markupPercent')::numeric,s.markup_percent));else price:=(p_values->>'manualPriceNgn')::numeric;end if;
 if price is null or price<=0 or price>9999999999.99 then raise exception 'Invalid selling price';end if;
 select category_id into old_category from public.digital_product_templates where id=p_template_id;
 update public.digital_product_templates set name=btrim(p_values->>'name'),description=nullif(p_values->>'description',''),category_id=(p_values->>'categoryId')::uuid,price_ngn=price,archived=(p_values->>'archived')::boolean,updated_at=now() where id=p_template_id;
 if old_category is distinct from (p_values->>'categoryId')::uuid then
  update nexaverify_checkout.catalog_presentations set position=(select coalesce(max(p.position),-1)+1 from nexaverify_checkout.catalog_presentations p join public.digital_product_templates t on t.id=p.template_id where t.category_id=(p_values->>'categoryId')::uuid and t.id<>p_template_id),manual=coalesce((select bool_or(p.manual) from nexaverify_checkout.catalog_presentations p join public.digital_product_templates t on t.id=p.template_id where t.category_id=(p_values->>'categoryId')::uuid and t.id<>p_template_id),false) where template_id=p_template_id;
 end if;
 update nexaverify_checkout.supplier_imports set markup_percent=(p_values->>'markupPercent')::numeric,auto_pricing=(p_values->>'autoPricing')::boolean,updated_at=now() where template_id=p_template_id;
 update nexaverify_checkout.catalog_presentations set image_url=nullif(p_values->>'imageUrl','') where template_id=p_template_id;
 return jsonb_build_object('templateId',p_template_id,'priceNgn',price);
end $$;
create function public.shop_supplier_presentations(p_ids uuid[] default null) returns jsonb language sql security invoker set search_path='' as $$
 select coalesce(jsonb_agg(jsonb_build_object('templateId',x.id,'position',x.position,'imageUrl',x.image_url,'explicitOrder',x.manual) order by x.position),'[]'::jsonb) from (
 select t.id,p.image_url,bool_or(coalesce(p.manual,false)) over(partition by t.category_id) manual,coalesce(p.position,coalesce(max(p.position) over(partition by t.category_id),-1)+row_number() over(partition by t.category_id,(p.position is null) order by t.created_at,t.id)) position
 from public.digital_product_templates t left join nexaverify_checkout.catalog_presentations p on p.template_id=t.id
 ) x where p_ids is null or x.id=any(p_ids);
$$;
create function nexaverify_checkout.display_revision() returns text language sql stable set search_path='' as $$
 select md5(coalesce((select string_agg(id::text||':'||sort_order::text,',' order by id) from public.digital_categories),'')||'|'||coalesce((select string_agg(t.id::text||':'||t.category_id::text||':'||t.archived::text||':'||t.favorite::text||':'||coalesce(p.position::text,'')||':'||coalesce(p.manual,false)::text,',' order by t.id) from public.digital_product_templates t left join nexaverify_checkout.catalog_presentations p on p.template_id=t.id),''));
$$;
create function public.shop_supplier_display_order() returns jsonb language sql security invoker set search_path='' as $$
 select jsonb_build_object('revision',nexaverify_checkout.display_revision(),'categories',coalesce((select jsonb_agg(jsonb_build_object('id',id,'name',name) order by sort_order,created_at,id) from public.digital_categories),'[]'::jsonb),'products',coalesce((select jsonb_agg(jsonb_build_object('id',id,'categoryId',category_id,'name',name,'favorite',favorite) order by created_at,id) from public.digital_product_templates where not archived),'[]'::jsonb),'positions',public.shop_supplier_presentations(null));
$$;
create function public.shop_supplier_save_order(p_category_ids uuid[],p_product_ids jsonb default null,p_revision text default null) returns jsonb language plpgsql security invoker set search_path='' as $$
declare category uuid;product uuid;position integer;actual uuid[];provided uuid[];begin
 perform pg_advisory_xact_lock(hashtextextended('nexa:display-order',0));
 lock table public.digital_categories,public.digital_product_templates in share row exclusive mode;
 if p_revision is not null and p_revision<>nexaverify_checkout.display_revision() then raise exception 'Display list changed; reload before saving';end if;
 select array_agg(id order by id) into actual from public.digital_categories;select array_agg(x order by x) into provided from unnest(p_category_ids) x;
 if actual is distinct from provided then raise exception 'Category list changed; reload';end if;
 if p_product_ids is not null and jsonb_typeof(p_product_ids)<>'object' then raise exception 'Invalid product order';end if;
 for position in 1..coalesce(array_length(p_category_ids,1),0) loop update public.digital_categories set sort_order=position-1 where id=p_category_ids[position];end loop;
 if p_product_ids is not null then
  if (select count(*) from jsonb_object_keys(p_product_ids))<>coalesce(array_length(p_category_ids,1),0) then raise exception 'Invalid category membership';end if;
  foreach category in array p_category_ids loop
   if jsonb_typeof(p_product_ids->category::text) is distinct from 'array' then raise exception 'Missing product order';end if;
   select array_agg(id order by id) into actual from public.digital_product_templates where category_id=category and not archived;
   select array_agg(value::uuid order by value::uuid) into provided from jsonb_array_elements_text(p_product_ids->category::text);
   if actual is distinct from provided then raise exception 'Products changed; reload before saving';end if;
   position:=0;for product in select value::uuid from jsonb_array_elements_text(p_product_ids->category::text) loop
    insert into nexaverify_checkout.catalog_presentations(template_id,position,manual) values(product,position,true) on conflict(template_id) do update set position=excluded.position,manual=true;position:=position+1;
   end loop;
  end loop;
 end if;
 return public.shop_supplier_display_order();
end $$;
create function public.shop_supplier_orders(p_before timestamptz default null,p_before_id uuid default null,p_search text default '') returns jsonb language sql security invoker set search_path='' as $$
 select coalesce(jsonb_agg(to_jsonb(x) order by x.created_at desc,x.id desc),'[]'::jsonb) from (
 select i.id,i.user_id,i.state,i.amount,i.created_at,i.updated_at,i.specification->>'template_name' as template_name,(i.specification->>'quantity')::integer as quantity,o.supplier_order_id,
 case when i.state='completed' then 'completed' when i.state='rejected' then 'not_charged' when i.state='accepted' then 'delivery_recorded' else 'confirmation_pending' end as delivery_status
 from nexaverify_checkout.purchase_intents i left join nexaverify_checkout.digital_supplier_orders o on o.intent_id=i.id
 where i.kind='digital-accounts/fallback' and (p_before is null or (i.created_at,i.id)<(p_before,coalesce(p_before_id,'ffffffff-ffff-ffff-ffff-ffffffffffff'::uuid)))
 and (p_search='' or i.id::text ilike '%'||left(p_search,100)||'%' or i.specification->>'template_name' ilike '%'||left(p_search,100)||'%') order by i.created_at desc,i.id desc limit 50
 ) x;
$$;
create function public.shop_supplier_media_get(p_key text) returns text language sql security invoker set search_path='' as $$ select public_url from nexaverify_checkout.supplier_media where source_key=$1; $$;
create function public.shop_supplier_media_put(p_key text,p_url text) returns void language sql security invoker set search_path='' as $$ insert into nexaverify_checkout.supplier_media values($1,$2) on conflict(source_key) do nothing; $$;
create function public.shop_supplier_admin_budget(p_user uuid,p_scope text) returns boolean language sql security invoker set search_path='' as $$ select length($2)<=30 and nexaverify_checkout.take_request_budget('supplier-admin:'||$2||':'||$1::text,60); $$;
create function public.shop_supplier_image_source(p_product_id text) returns text language sql security invoker set search_path='' as $$select icon_url from nexaverify_checkout.supplier_catalog where product_id=$1;$$;
create function public.shop_supplier_category_create(p_name text,p_description text default null,p_logo text default null,p_logo_dark text default null) returns public.digital_categories language plpgsql security invoker set search_path='' as $$
declare c public.digital_categories;begin
 if length(btrim(coalesce(p_name,''))) not between 1 and 150 then raise exception 'Invalid category name';end if;
 perform pg_advisory_xact_lock(hashtextextended('nexa:display-order',0));lock table public.digital_categories in share row exclusive mode;
 insert into public.digital_categories(name,description,logo_url,logo_url_dark,sort_order) select btrim(p_name),p_description,p_logo,p_logo_dark,coalesce(max(sort_order),-1)+1 from public.digital_categories returning * into c;return c;
end $$;

-- Quote and template compatibility extensions.
create function nexaverify_checkout.begin_digital_checkout_quoted(p_user_id uuid,p_template_id uuid,p_quantity integer,p_key text,p_supplier_ready boolean,p_expected_supplier_product_id text,p_expected_price numeric)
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
 if p_supplier_ready and exists(select 1 from nexaverify_checkout.supplier_imports where template_id=t.id and auto_pricing) then
 if (select nexaverify_checkout.supplier_price(c.cost_usd,coalesce(si.markup_percent,s.markup_percent)) from nexaverify_checkout.supplier_imports si join nexaverify_checkout.supplier_catalog c on c.product_id=si.product_id cross join nexaverify_checkout.supplier_settings s where s.id and si.template_id=t.id) is distinct from t.price_ngn then raise exception 'Price changed; refresh checkout';end if;end if;
 if (p_expected_price is not null and p_expected_price is distinct from t.price_ngn) or (p_expected_price is null and exists(select 1 from nexaverify_checkout.supplier_imports where template_id=t.id and auto_pricing)) then raise exception 'Price changed; refresh checkout';end if;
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
  return jsonb_build_object('state','needs_supplier','supplier_product_id',product,'automatic_pricing',exists(select 1 from nexaverify_checkout.supplier_imports where template_id=t.id and auto_pricing));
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
create or replace function nexaverify_checkout.save_digital_template(p_template_id uuid,p_changes jsonb,p_supplier_product_id text default null,p_update_supplier boolean default false)
returns public.digital_product_templates language plpgsql security definer set search_path=nexaverify_checkout,public,pg_temp as $$
declare t public.digital_product_templates;old_price numeric;old_category uuid;linked_product text;
begin
 perform pg_advisory_xact_lock(hashtextextended('nexa:display-order',0));perform pg_advisory_xact_lock(hashtextextended('nexa:supplier-sync',0));
 select price_ngn,category_id into old_price,old_category from public.digital_product_templates where id=p_template_id;
 select product_id into linked_product from nexaverify_checkout.supplier_imports where template_id=p_template_id;
 if linked_product is not null and p_update_supplier and p_supplier_product_id is distinct from linked_product then raise exception 'Manage imported SKU mappings from Supplier';end if;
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
 if old_category is distinct from t.category_id then
 insert into nexaverify_checkout.catalog_presentations(template_id,position,manual) select t.id,coalesce(max(p.position),-1)+1,coalesce(bool_or(p.manual),false) from nexaverify_checkout.catalog_presentations p join public.digital_product_templates x on x.id=p.template_id where x.category_id=t.category_id and x.id<>t.id on conflict(template_id) do update set position=excluded.position,manual=excluded.manual;
 end if;
 if p_changes?'price_ngn' and old_price is not null and old_price is distinct from t.price_ngn then update nexaverify_checkout.supplier_imports set auto_pricing=false,updated_at=now() where template_id=t.id;end if;
 return t;
end $$;

create or replace function nexaverify_checkout.begin_digital_checkout(p_user_id uuid,p_template_id uuid,p_quantity integer,p_key text,p_supplier_ready boolean default false,p_expected_supplier_product_id text default null)
returns jsonb language sql security definer set search_path='' as $$select nexaverify_checkout.begin_digital_checkout_quoted($1,$2,$3,$4,$5,$6,null);$$;
create function public.shop_checkout_quote_begin(p_user_id uuid,p_template_id uuid,p_quantity integer,p_key text,p_supplier_ready boolean default false,p_expected_supplier_product_id text default null,p_expected_price numeric default null)
returns jsonb language sql security invoker set search_path='' as $$select nexaverify_checkout.begin_digital_checkout_quoted($1,$2,$3,$4,$5,$6,$7);$$;
create function public.shop_supplier_managed_ids() returns jsonb language sql security invoker set search_path='' as $$select coalesce(jsonb_agg(template_id),'[]'::jsonb) from nexaverify_checkout.supplier_imports;$$;
revoke all on function public.shop_checkout_quote_begin(uuid,uuid,integer,text,boolean,text,numeric),nexaverify_checkout.begin_digital_checkout_quoted(uuid,uuid,integer,text,boolean,text,numeric) from public,anon,authenticated;
grant execute on function public.shop_checkout_quote_begin(uuid,uuid,integer,text,boolean,text,numeric),nexaverify_checkout.begin_digital_checkout_quoted(uuid,uuid,integer,text,boolean,text,numeric) to service_role;

-- Service-only routines; neither anonymous nor signed-in customers can call them directly.
do $$ declare f record;begin
 for f in select p.oid::regprocedure as signature from pg_proc p join pg_namespace n on n.oid=p.pronamespace where (n.nspname='public' and p.proname like 'shop_supplier_%') or(n.nspname='nexaverify_checkout' and p.proname in ('supplier_rate','supplier_price','supplier_reprice','display_revision')) loop
  execute format('revoke all on function %s from public,anon,authenticated',f.signature);execute format('grant execute on function %s to service_role',f.signature);
 end loop;
end $$;
insert into nexaverify_checkout.release_metadata(version) values('20261221000100_supplier_catalog');
notify pgrst,'reload schema';
commit;
