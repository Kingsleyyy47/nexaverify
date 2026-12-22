-- Enrich only descriptions that still exactly match their imported source.
-- Customized descriptions and all historical order snapshots remain unchanged.
begin;
set local lock_timeout='3s';
set local statement_timeout='15s';
update public.digital_product_templates t set description=left(
 case when btrim(c.description)=btrim(c.name) or starts_with(btrim(c.description),btrim(c.name)||E'\n') then btrim(c.description)
      when btrim(c.description)='' then btrim(c.name)
      else btrim(c.name)||E'\n\n'||btrim(c.description) end,4000),updated_at=now()
from nexaverify_checkout.supplier_imports i
join nexaverify_checkout.supplier_catalog c on c.product_id=i.product_id
where t.id=i.template_id and coalesce(t.description,'')=c.description and btrim(c.name)<>'';
insert into nexaverify_checkout.release_metadata(version) values('20261222000100_supplier_descriptions');
commit;
