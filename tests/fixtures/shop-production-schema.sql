create table public.digital_categories (
id uuid default gen_random_uuid() not null,
name text not null,
description text,
created_at timestamp with time zone default now() not null,
logo_url text,
logo_url_dark text,
sort_order integer default 0 not null
);
create table public.digital_orders (
id uuid default gen_random_uuid() not null,
user_id uuid not null,
template_id uuid,
template_name text not null,
category_name text,
quantity integer not null,
unit_price_ngn numeric(12,2) not null,
total_ngn numeric(12,2) not null,
created_at timestamp with time zone default now() not null,
credentials_snapshot jsonb default '[]'::jsonb not null,
template_description text
);
create table public.digital_product_templates (
id uuid default gen_random_uuid() not null,
category_id uuid not null,
name text not null,
price_ngn numeric(12,2) not null,
description text,
favorite boolean default false not null,
archived boolean default false not null,
created_at timestamp with time zone default now() not null,
updated_at timestamp with time zone default now() not null
);
create table public.digital_stock_items (
id uuid default gen_random_uuid() not null,
template_id uuid not null,
username text,
email text,
password text,
email_password text,
two_fa text,
recovery_email text,
recovery_email_password text,
status text default 'available'::text not null,
order_id uuid,
sold_at timestamp with time zone,
created_at timestamp with time zone default now() not null,
year text,
friends_count text,
extra_data text,
login_link text
);
create table public.profiles (
id uuid not null,
email text,
username text,
role text default 'customer'::text not null,
balance numeric(12,2) default 0 not null,
created_at timestamp with time zone default now() not null,
onboarding_seen_at timestamp with time zone,
onboarding_muted_until timestamp with time zone
);
create table public.transactions (
id uuid default gen_random_uuid() not null,
user_id uuid not null,
type text not null,
amount numeric(12,2) not null,
balance_after numeric(12,2) not null,
reference_id uuid,
note text,
created_by uuid,
created_at timestamp with time zone default now() not null
);
alter table public.digital_categories add constraint digital_categories_name_key UNIQUE (name);
alter table public.digital_categories add constraint digital_categories_pkey PRIMARY KEY (id);
alter table public.digital_orders add constraint digital_orders_pkey PRIMARY KEY (id);
alter table public.digital_orders add constraint digital_orders_quantity_check CHECK ((quantity > 0));
alter table public.digital_product_templates add constraint digital_product_templates_price_ngn_check CHECK ((price_ngn >= (0)::numeric));
alter table public.digital_stock_items add constraint digital_stock_items_pkey PRIMARY KEY (id);
alter table public.digital_stock_items add constraint digital_stock_items_status_check CHECK ((status = ANY (ARRAY['available'::text, 'sold'::text])));
alter table public.profiles add constraint profiles_balance_check CHECK ((balance >= (0)::numeric));
alter table public.profiles add constraint profiles_pkey PRIMARY KEY (id);
alter table public.profiles add constraint profiles_role_check CHECK ((role = ANY (ARRAY['customer'::text, 'admin'::text])));
alter table public.transactions add constraint transactions_pkey PRIMARY KEY (id);
alter table public.transactions add constraint transactions_type_check CHECK ((type = ANY (ARRAY['deposit'::text, 'purchase'::text, 'refund'::text, 'admin_adjustment'::text, 'payout'::text])));
alter table public.digital_product_templates add constraint digital_product_templates_pkey PRIMARY KEY (id);
alter table public.digital_orders add constraint digital_orders_template_id_fkey FOREIGN KEY (template_id) REFERENCES digital_product_templates(id) ON DELETE SET NULL;
alter table public.digital_orders add constraint digital_orders_user_id_fkey FOREIGN KEY (user_id) REFERENCES profiles(id) ON DELETE CASCADE;
alter table public.digital_product_templates add constraint digital_product_templates_category_id_fkey FOREIGN KEY (category_id) REFERENCES digital_categories(id) ON DELETE CASCADE;
alter table public.digital_stock_items add constraint digital_stock_items_template_id_fkey FOREIGN KEY (template_id) REFERENCES digital_product_templates(id) ON DELETE CASCADE;
alter table public.transactions add constraint transactions_user_id_fkey FOREIGN KEY (user_id) REFERENCES profiles(id) ON DELETE CASCADE;
alter table public.digital_stock_items add constraint digital_stock_items_order_id_fkey FOREIGN KEY (order_id) REFERENCES digital_orders(id) ON DELETE SET NULL;
alter table public.profiles add constraint profiles_id_fkey FOREIGN KEY (id) REFERENCES auth.users(id) ON DELETE CASCADE;
alter table public.transactions add constraint transactions_created_by_fkey FOREIGN KEY (created_by) REFERENCES profiles(id);
CREATE OR REPLACE FUNCTION public.adjust_balance(p_user_id uuid, p_amount numeric, p_type text, p_reference_id uuid DEFAULT NULL::uuid, p_note text DEFAULT NULL::text, p_created_by uuid DEFAULT NULL::uuid)
 RETURNS numeric
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_new_balance numeric(12,2);
begin
  perform 1 from public.profiles where id = p_user_id for update;

  update public.profiles
     set balance = balance + p_amount
   where id = p_user_id
  returning balance into v_new_balance;

  if v_new_balance < 0 then
    raise exception 'Insufficient balance: adjustment of % would result in %', p_amount, v_new_balance
      using errcode = 'P0001';
  end if;

  insert into public.transactions (user_id, type, amount, balance_after, reference_id, note, created_by)
  values (p_user_id, p_type, p_amount, v_new_balance, p_reference_id, p_note, p_created_by);

  return v_new_balance;
end;
$function$;
CREATE OR REPLACE FUNCTION public.purchase_digital_product(p_user_id uuid, p_template_id uuid, p_quantity integer)
 RETURNS digital_orders
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_template record;
  v_total numeric(12,2);
  v_order public.digital_orders;
  v_ids uuid[];
  v_credentials jsonb;
begin
  if p_quantity is null or p_quantity <= 0 then
    raise exception 'Quantity must be at least 1' using errcode = 'P0001';
  end if;

  select * into v_template
    from public.digital_product_templates
   where id = p_template_id
   for update;

  if not found or v_template.archived then
    raise exception 'This product is no longer available' using errcode = 'P0001';
  end if;

  v_total := round(v_template.price_ngn * p_quantity, 2);

  select array_agg(id) into v_ids
    from (
      select id from public.digital_stock_items
       where template_id = p_template_id and status = 'available'
       order by created_at
       limit p_quantity
       for update skip locked
    ) s;

  if v_ids is null or array_length(v_ids, 1) is distinct from p_quantity then
    raise exception 'Only % of the % requested unit(s) are in stock', coalesce(array_length(v_ids, 1), 0), p_quantity
      using errcode = 'P0001';
  end if;

  select jsonb_agg(
    jsonb_build_object(
      'id', id,
      'username', username,
      'email', email,
      'password', password,
      'email_password', email_password,
      'two_fa', two_fa,
      'recovery_email', recovery_email,
      'recovery_email_password', recovery_email_password,
      'year', year,
      'friends_count', friends_count,
      'extra_data', extra_data,
      'login_link', login_link,
      'created_at', created_at
    )
    order by created_at
  ) into v_credentials
    from public.digital_stock_items
   where id = any(v_ids);

  insert into public.digital_orders (
    user_id,
    template_id,
    template_name,
    template_description,
    category_name,
    quantity,
    unit_price_ngn,
    total_ngn,
    credentials_snapshot
  )
  select
    p_user_id,
    v_template.id,
    v_template.name,
    v_template.description,
    c.name,
    p_quantity,
    v_template.price_ngn,
    v_total,
    coalesce(v_credentials, '[]'::jsonb)
    from public.digital_categories c
   where c.id = v_template.category_id
  returning * into v_order;

  update public.digital_stock_items
     set status = 'sold', order_id = v_order.id, sold_at = now()
   where id = any(v_ids);

  perform public.adjust_balance(
    p_user_id,
    -v_total,
    'purchase',
    v_order.id,
    format('Digital account: %sx %s', p_quantity, v_template.name),
    null
  );

  return v_order;
end;
$function$;