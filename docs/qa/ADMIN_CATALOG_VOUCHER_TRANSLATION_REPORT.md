# Admin catalogue, Shopee vouchers and product translations

Verified locally on 2026-11-20. This report covers the requested changes only; it does not close the earlier Master Goal or its external-provider blockers.

## Implemented

- Product and category removal use a shared native confirmation popup in the viewport. Cancel, Escape, focus restoration and scroll preservation work without scrolling to an inline confirmation. Errors remain in the popup.
- Category row actions are grouped with consistent spacing. The redundant category refresh button is removed; updates after changes and error retries remain available.
- Voucher management has a dedicated add/edit popup with code, service fee and quantity. Existing values are prefilled. Deletion requires confirmation and retains database history; reserved codes cannot be removed. Deleted codes can be restored explicitly through the add form.
- Dark voucher container background matches its Admin panel, with a separate surface for cards. Light theme retains its existing palette.
- Homepage, Shopee form and chatbot fee copy read the saved active voucher catalogue. New orders calculate fees from PostgreSQL, including the existing optional 5,000 VND warranty, rather than a client-provided amount. Existing orders and idempotent retries keep their original fee.
- Public catalogue reads are read-only; stock expiration is kept in the inventory/order operations that already perform it. Configuration edits and order creation are serialized to avoid competing price/stock changes.
- Product save automatically queues only Vietnamese name and description for backend MyMemory translation. Unchanged source fields and manual English text are preserved. Customer language switching uses saved translations without a full document reload or a provider call from the browser. Other product fields, stock, price and credentials are excluded.
- Public product links use the saved slug. Existing UUID URLs redirect while preserving query parameters.

## Database and retained behavior

Additive development migrations 0024 and 0025 support dynamic voucher codes, saved service fees, configuration versions and reservations. Earlier translation and soft-removal migrations remain intact. Migration readiness through version 25 was checked in an isolated PostgreSQL schema.

History is retained on removal. Stock reservation limits, stale-edit checks, server-side fee calculation, fixed warranty behavior, quantity semantics, payment snapshots and LIVE approval checks remain active. Changing the actual fee catalogue invalidates an outdated LIVE approval fingerprint; the checks do not bypass that protection.

## Verification

| Check | Result |
| --- | --- |
| TypeScript | PASS: npm run typecheck |
| Production build in isolated .next/product-translation-qa output | PASS |
| ESLint on changed UI, storage, order and API files | PASS |
| PostgreSQL voucher/removal/translation and request/policy tests | PASS: 59/59, zero skipped |
| Product slug, catalogue/purchase UI, preferences and assistant regression | PASS: 31/31 |
| Actual localhost Admin/customer/MyMemory flows on fresh PostgreSQL fixture | PASS: 19 checks |
| Isolated responsive pages/editors, Dark/Light x 390/768/1440px | PASS: 18 combinations; zero page errors or horizontal overflow |
| Normal development preview on port 3000 | PASS: 4 interaction groups and 18 responsive combinations; zero page errors |

The isolated browser run created synthetic products, categories, vouchers and an order through actual local APIs and forms. A new synthetic voucher used its saved fee plus the existing warranty rule; editing its fee changed subsequent form pricing while leaving the earlier order unchanged. The run also verified automatic real MyMemory translation, manual English preservation, both delete popups, voucher restoration and dynamic homepage prices. Its owned schema was removed afterward and its temporary browser/server were closed.

The normal preview smoke opened and cancelled product/category removal, checked popup visibility, Escape, focus and scroll restoration, opened voucher editors without saving, and inspected actual DOM/computed layout across both themes. It submitted no add/edit/delete operation against the existing preview catalogue.

No screenshots were taken, following the user's current instruction. These are browser interaction and computed-layout results, not screenshot-based acceptance. Some older fixture media URLs still return 404; fallback rendering works, and source-image restoration was outside this change. No production deployment, production transaction, commit or push was performed.

Evidence:

- docs/qa/product-translations/live-qa-2026-11-20.json
- docs/qa/product-translations/normal-preview-2026-11-20.json

## Preview and menu clarification

The existing development preview remains at http://127.0.0.1:3000 with HMR. Admin products: /admin/products; categories: /admin/products?tab=categories; voucher management: /admin/shopee-vouchers. Local credentials remain in the existing ignored local file; this report contains no passwords or tokens.

/admin/shopee-orders is the shared request list prefiltered to Shopee orders. /admin/requests includes both Shopee orders and legacy new-account requests, with a service filter. It is not a consolidated list of all storefront account-product purchases. Both menus and their routes are retained; the latest user message asks for their distinction and does not request removal.

## Main changed files

- app/_components/commerce/ConfirmDeleteDialog.tsx and ConfirmDeleteDialog.module.css
- app/_components/commerce/AdminProductManager.tsx and AdminProductManager.module.css
- app/_components/commerce/AdminCategoryManager.tsx
- app/_components/commerce/AdminVoucherInventory.tsx
- app/(admin)/admin/InventoryManager.tsx and InventoryManager.module.css
- app/_components/commerce/ShopeeOrderContent.tsx
- app/_components/orders/RequestForm.tsx, LegacySalesReview.tsx and request-attempt-state.ts
- app/(storefront)/page.tsx, layout.tsx, dat-ho/page.tsx and tai-khoan-moi/page.tsx
- app/(api)/api/admin/inventory/route.ts and api/requests/route.ts
- lib/orders/requests.ts and sales-policy.ts
- lib/storage/postgres-legacy.ts and contract.ts
- lib/storage/postgres-migrations/0024_dynamic_shopee_vouchers.sql and 0025_dynamic_voucher_reservations.sql
- tests/storage/postgres-dynamic-vouchers.test.mjs

Translation implementation and its focused tests are retained from the preceding work and reverified by the current test and browser runs.
