-- Managed pg_net event triggers restore PUBLIC grants on the request queue.
-- Send a bounded, purpose-specific signature instead of the Vault secret.
begin;
create function public.shop_supplier_cron_authorize(p_timestamp bigint,p_signature text)
returns boolean language plpgsql security definer set search_path='' as $$
declare secret text;begin
 if p_timestamp is null or p_timestamp<1000000000 or p_timestamp>9999999999 or abs(extract(epoch from clock_timestamp())::bigint-p_timestamp)>90 or p_signature is null or p_signature!~'^[a-f0-9]{64}$' then return false;end if;
 select decrypted_secret into secret from vault.decrypted_secrets where name='nexaverify_cron_secret';
 if secret is null or length(secret)<32 then return false;end if;
 return p_signature=encode(extensions.hmac('nexa:supplier-sync:v1:'||p_timestamp::text,secret,'sha256'),'hex');
end $$;
revoke all on function public.shop_supplier_cron_authorize(bigint,text) from public,anon,authenticated;
grant execute on function public.shop_supplier_cron_authorize(bigint,text) to service_role;
insert into nexaverify_checkout.release_metadata(version) values('20261221000300_supplier_signed_scheduler');
notify pgrst,'reload schema';
commit;
