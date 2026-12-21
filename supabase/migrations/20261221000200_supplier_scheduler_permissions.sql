-- Queued HTTP headers may contain the existing Vault-backed cron credential.
-- Preserve queue writes/execution and existing jobs; restrict direct reads.
begin;
set local lock_timeout='3s';
revoke select on net.http_request_queue from public,anon,authenticated;
grant select on net.http_request_queue to service_role;
insert into nexaverify_checkout.release_metadata(version) values('20261221000200_supplier_scheduler_permissions');
commit;
