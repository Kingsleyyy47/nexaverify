# Supplier catalogue and display ordering

This release adds `/admin/supplier` and `/admin/display-order`. It extends the existing server-side Shopviaclone checkout without changing PocketFi, authentication requirements, existing wallet helpers or financial history.

## Administrator workflow

- **Browse & import:** search/filter the supplier catalogue, hide already imported products, inspect stock/cost/retail, and import a product once. Choose a store category or create one; customize its name/description, optional image and optional markup.
- **Imported:** edit store text/category/image/visibility and choose automatic or manual pricing. Supplier refreshes never replace customer-facing custom text. Uploaded local stock takes priority; supplier fulfillment resumes only when local stock is empty.
- **Pricing:** use the existing store USD exchange rate or a custom NGN/USD rate, default markup and low-credit threshold. A blank product markup inherits the default; zero is a valid override. Initial default markup is 30%. Existing manually mapped templates keep manual prices.
- **Supplier orders:** inspect existing and new fallback purchase states. Recovery settles only previously recorded accepted deliveries. An unknown provider result remains reserved for investigation; there is no blind reorder or guessed refund.
- **Display order:** drag rows or use arrows, then save. Categories and product placement save atomically. Concurrent catalogue changes require reloading. Saving product placement makes it authoritative; favorite badges remain independent. Old Category Shuffle URLs redirect here and its old API remains compatible.

Imported automatic prices change with supplier cost/FX/markup. Checkout sends the displayed retail quote; stale quotes reject before reservation. Existing reserved/completed requests replay their recorded state before current-price checks. The provider has no documented purchase idempotency or wholesale-price ceiling: cost can still change between lookup and purchase. No claim is made that unknown upstream outcomes can be automatically reconciled.

## Data and access

`20261221000100_supplier_catalog.sql` adds five private RLS tables in `nexaverify_checkout`. Public service-only RPCs have explicit execution revocations for `anon`/`authenticated`. Private mappings, supplier credit, costs and pricing settings never appear in the customer template DTO. Customers receive application product IDs, retail prices, stock/quantity limits and neutral store image URLs. Required purchased credentials remain available to their owners.

All new administrative endpoints independently call `supplierAdmin`: verified session, server-read admin role, distributed account budgets, and same-origin mutation checks. Mandatory MFA is not reintroduced. Admin JSON is private/no-store. Icons are fetched only from the fixed HTTPS supplier host without query strings/redirects, bounded, decoded and reencoded to raster WebP, then stored under random neutral paths in the existing logos bucket. SVG uploads are rejected. Supplier keys remain server environment variables.

## Synchronization and operations

Protected `POST /api/internal/supplier-sync` verifies a purpose-specific HMAC-SHA256 signature and timestamp (90-second validity) through a service-only RPC. The existing Vault secret signs `nexa:supplier-sync:v1:<epoch seconds>` inside PostgreSQL; only the signature and timestamp enter the HTTP queue. The key is never returned. Replay can only request this same supplier refresh within that window; a database lease/cooldown bounds repeated sync. Existing cron/webhook authentication is unchanged. Admin refreshes obey cooldowns. Missing balance data is shown as unavailable. Supplier/network failure retains the last catalogue with an explicit stale/error indication. Manual template prices remain unchanged.

The scheduler is an additional named job, `nexaverify-supplier-catalog-sync`. Existing jobs, callbacks and PocketFi settings are not changed. The actual interval can exceed one minute during outages, quotas or long-running requests. Provider quotas remain shared with checkout; admin operations additionally have per-account/scope budgets.

## Verification

The release is tested against the exported production table/function definitions in disposable databases. Tests cover private grants, price arithmetic, import retries, settings overrides, manual pricing, quote validation, stock fallback/restock, idempotency, accepted delivery/recovery, unknown outcomes, sanitized DTOs, CSRF/roles and safe images. Native PostgreSQL tests use 12 distinct backend connections and actual process termination. Local HTTPS browser tests use the actual components, guarded route handlers and disposable SQL with synthetic sessions and mocked supplier data, including import/edit/settings/order recovery/reorder/stale saves/mobile rendering. These tests are not real Supabase authentication or real paid delivery tests.

See local `docs/deployment/supplier-*.json` and build/test logs for the particular run. A real authenticated owner session, actual paid supplier delivery and one-minute scheduling under sustained production traffic require operational observation. No test creates a paid supplier purchase or adjusts a production test balance.

## Deployment and rollback

1. Recheck the deployed branch/commit and shared wallet/local-purchase function hashes. Scan proposed source and public build assets for configured credentials. Keep all unrelated root-worktree remediation outside the release.
2. Apply the three `20261221` supplier migrations in order. The first creates private tables/RPCs and initializes presentation metadata; it never rewrites customer balances, transactions, orders or refunds. Initially there are no automatic imports, so the existing application remains compatible while its deployment finishes. The second records an attempted ordinary-role HTTP queue SELECT revocation. Production's managed `issue_pg_net_access` event trigger restores those extension grants, so this is not effective protection on that platform. The third implements signed scheduling without placing the cron secret in the managed queue. Leave other jobs and the managed extension unchanged. Do not apply unrelated pending migrations.
3. Publish the exact tested Git tree and wait for the existing Vercel production project to become READY. Verify both canonical domains, login, existing endpoints and new anonymous-denial responses.
4. Only after the new endpoint is live, create the additional minute job using the existing Vault secret. Trigger catalogue/balance GET synchronization and inspect status/counts. Do not automatically import products or perform paid test purchases.
5. Administrator selects/imports products, checks the chosen FX/margins and observes delivery. Keep key values out of logs/screenshots/reports.

Rollback is not a schema drop. Preserve all private intent/import/order evidence and all financial records. Pause only the new supplier-sync job first. If automatic imports have been created, record their IDs/modes and disable their `auto_pricing` flags transactionally before restoring the prior application: old checkout clients have no expected-price field and deliberately reject automatic imports. Preserve current retail prices and mappings, allowing old manual-price checkout to continue. Restore the prior READY deployment, verify login/checkout and accepted-delivery recovery, and observe held intents. Existing customers may lose new product images/manual display placement in the old UI. Never restore database snapshots over live financial history, automatically refund unknown provider outcomes, or change PocketFi during rollback. Re-enabling automatic imports requires the quoted-checkout release again.

The prior rollback commit is `bf85f42fe1e9cee1e129ffbfa9969808c180e92a`, Vercel deployment `dpl_HSbsK6h3YbNbBmwp9WL87h9kML44`. No separate admin deployment/isolation or broader pending security migrations are included in this feature release.
