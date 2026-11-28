# GOAL_PROGRESS — Hoàn thiện toàn bộ website

## LATEST SCOPE — Homepage 06 only, screenshots stopped — 2026-11-19

- User narrowed work to the homepage matching `img_check/06-trangchu.png`. Other agents remain frozen; MASTER owns this bounded homepage pass. No screenshot capture or screenshot files were created during this pass. Full-site acceptance remains paused, not UI COMPLETE or GOAL COMPLETED.
- Opened the current 1774x887 reference. Rebuilt the homepage as real components: panoramic hero, four benefits, dynamic service categories, horizontal real-data featured ACC cards, Shopee process and authoritative fee table, expandable guide, four FAQ accordions, support link and reference-style footer branding.
- The new `public/hero-shopping-scene-06.webp` (860x160, 21,486 bytes) contains only the decorative bag/laptop/desk scene isolated from the supplied reference; laptop screen is neutral ThienStore branding. No mockup navigation, product cards, prices or controls are embedded in the asset.
- Homepage-specific shell styling: 224px expanded / 76px collapsed flush-left sidebar, compact search/header, charcoal palette and Light variant. Other route layout dimensions are retained. Home navigation groups initially closed; dynamic categories and all actual routes preserved. Account/password remain under avatar; notifications remain in header.
- Uses existing PostgreSQL products/categories and published CMS FAQ documents, with interface FAQ fallback when needed. No fabricated catalog, discounts, sales counts or service claims. Shopee fees use the existing `vouchers` and `orderFee` implementation; optional warranty difference is derived from the same function. No backend/schema/data/auth/payment changes.
- VERIFIED: scoped ESLint PASS; standalone typecheck PASS; i18n/preferences11/11 PASS; latest webpack production build PASS using existing `.next/fast-ui-20261119` output. Live homepage HTTP200. DOM checks at1774,1440,768,390,320px showed no horizontal overflow after layout settled. Desktop sidebar collapse/expand, mobile drawer, FAQ and detailed guide interactions PASS. Dark/Light, VI/EN and persistence after reload PASS. No JavaScript page exceptions observed.
- At reference viewport1774x887, measured hero height168px and footer top728px; this is DOM geometry checking against the opened reference, not fresh screenshot visual acceptance.
- PREVIEW LIMITATION: existing preview catalog media ID501ca8c3-0aac-48f3-a328-d79198c6a4f1 returns404; product/category artwork falls back safely. No synthetic media files or database rows were changed to conceal this. Browser network-clean status is therefore NOT PASS.
- Preview remains `http://127.0.0.1:3000/`. No commit, push, deploy or data deletion. No new test/report directory was created.

## FAST UI GOAL ACTIVE — 2026-11-19 (latest scope)

Latest user brief takes precedence over the historical checkpoints below. Reference source is `img_check` recursively; no `promt` lookup. Business presentation is ACC + Shopee; existing duration/subscription records and backend protections remain intact. No new migration, production change, commit, push, deploy, or owner-data deletion. Deep security audit remains DEFERRED.

- Phase 0 COMPLETE before new UI source changes: synthetic QA customer `layout-user@example.test` and administrator `sandbox-admin` both authenticated and opened their protected pages with HTTP200. Rechecked at 2026-11-19T12:44:49Z. Access instructions: `docs/qa/UI_PREVIEW_ACCESS.md`; passwords only in Git-ignored `.tmp/ui-preview-credentials.local.md`. Disposable PostgreSQL schema, loopback SMTP/payment fixtures; no real passwords read/reset.
- Live HMR preview: `http://127.0.0.1:3000`; Admin `/admin/login`, User `/dang-nhap`. Loopback-only access is confirmed, access from other devices is not claimed.
- Exactly MASTER + four reused agents active: global_v3, shopping_v3, admin_commerce_v3, admin_ops_v3. customer_v3 remains inactive. Existing four agents were explicitly created with gpt-6.1-sol/max. Follow-up tool cannot change or verify upstream speed tier; FAST/ULTRAFAST is NOT VERIFIED.
- Ownership: global owns User shell/header/sidebar/footer/home, shared styles/tokens and locale dictionaries; shopping owns remaining User pages/components; admin_commerce owns Admin frame/navigation/header/dashboard/reports/login; admin_ops owns every Admin management route and Admin commerce widgets. MASTER owns integration, QA scripts, documentation and progress. Shared build/browser/database operations are serialized by MASTER.
- MASTER opened and analyzed all 17 current PNG references. Latest06 and07 replace earlier homepage/dashboard screenshots. Image-to-route/component/owner matrix: `docs/qa/thienstore-ui/fast-ui-20261119/REFERENCE_MATRIX.md`. Ref illustrations/prices/stats/ratings/SQLite/provider claims are not application facts.
- All four UI source owners delivered and froze their work. Universal User shell, official ACC + Shopee navigation, persisted icon rails, mobile drawers, shared header/footer, new06/07 compositions and real-data management pages are integrated. Final screenshot QA corrected mobile header clipping, customer main landmarks, Admin tablet toolbar overlap and mobile footer wrapping.
- Integrated FAST UI regression: aggregate578/578 tests PASS, no fail/skip, including isolated PostgreSQL and retained compatibility/migration tests; production HTTP business acceptance11/11 groups PASS; staff/RBAC HTTP8/8 groups PASS. Loopback mail/payment fixtures only. Acceptance lint/typecheck and refreshed webpack production build PASS. Two final scoped visual/runtime corrections below require a final build refresh.
- Browser UI login for both test roles PASS. Dark VI route checks at390x844 and768x1024 passed16 representative routes each. Initial1440/1920 JSON reports contain a QA selector defect (section headers counted as duplicate chrome) and actual missing customer main landmarks; selector/source are fixed and final recapture is in progress. Initial FAIL JSON is not promoted to PASS. Interaction/Light matrices remain in progress.
- Current evidence and exact owner screenshot audits are under docs/qa/thienstore-ui/fast-ui-20261119. User27screens and Admin34screens were directly inspected against matching references; these are appearance checks, separate from runtime interaction acceptance.
- Early screenshot attempt observed a transient compilation error while AdminReports was being saved. Captures from that attempt are diagnostic only, not baseline or PASS evidence. Stable screenshot comparison follows source freeze.

- Browser interaction acceptance8/8 groups PASS (rails/persistence/password validation/theme+English/mobile drawers/320px bounds). Product/media/category CRUD5/5 PASS with real UI upload/main/cover/gallery/reorder/remove/edit/archive in the disposable fixture. Commerce/support/CMS/in-app notifications workflows5/5 PASS, including actual synthetic checkout. Evidence: ui-interactions-final.json, ui-product-crud-verified.json, ui-workflows-verified.json in the current QA directory. Failed selector iterations are retained, not relabeled.
- Final46-route Dark1440 matrix:43 PASS; three FAIL from real hydration console mismatches on customer dashboard/public CMS. The shared generic motion effect decorates streamed DOM before hydration. Global owner is retiring generic DOM mutation without suppressing warnings. Admin operations is fixing clipped support filter labels in its scoped CSS. Remaining matrices wait for these corrections; dedicated Shopee and rare/legacy routes are included. Status is still IN PROGRESS.

Next: verify motion/support corrections, finish Dark/Light/English route matrices and auth/logout checks, refresh exact06/07 captures and final build. Publish docs/qa/THIENSTORE_UI_COMPLETE_REPORT.md with access, evidence and honest gaps. Status: IN PROGRESS, not UI COMPLETE.

## MASTER GOAL V2 HISTORICAL — 2026-11-19

V2 supersedes older dark-only/flat-navigation scope below. Deep security audit remains DEFERRED; current auth/RBAC/payment/inventory protections are retained. No commit/push/deploy or owner-data deletion.

- Five actual concurrent agents: global_v3, customer_v3, shopping_v3, admin_commerce_v3, admin_ops_v3; each explicitly spawned gpt-6.1-sol/max/fork none. CLI0.170.0; current local config custom provider/gpt-6.1-sol/max/fast. Spawn has no tier field and upstream Fast is NOT VERIFIED. MASTER model is runtime-managed, not claimed as 6.1-sol.
- Ownership: global owns root/header/footer/preferences/tokens/home; customer owns customer shell/account/auth/support/notifs; shopping owns storefront shopping/orders; admin_commerce owns admin shell/nav/catalog/inventory/reports; admin_ops owns operations/payment/warranty UI. MASTER owns lib/API/migrations/integration/QA/progress. Shared referral CSS belongs ops; customer owns its client.
- PostgreSQL retained through migration0019: product media0017; customer status/session revocation0018; category taxonomy and real variant groups0019. Categories have versioned CRUD, archived-assignment restrictions, kind/category/group constraints and duration uniqueness. Omitted taxonomy fields preserve existing values on product edits. Each term remains a real product ID with its own price and inventory.
- Profile GET/PATCH and password POST implemented. Verified identifiers readonly; password strength/current-password/CAS retained. Password change invalidates old sessions and reissues current cookie. Actual isolated HTTP PostgreSQL/TLS source acceptance **11/11 groups PASS**: master-v2-20261119/http-source-isolated-2026-11-19T11-08-54-694Z/results.json. Covers OTP, profile/password/session, lock/unlock, category/terms, media roles/order/remove/visibility, malformed upload/CSRF/RBAC and checkout authoritative price/payment journal. Synthetic loopback mailbox and payments only; not production build acceptance. Failed iterations retained; missing fixture inventory was seeded through the real Admin inventory API without weakening stock rules.
- Fixed lazy runtime missing reports group. Read-only payment journal implemented across receipts/refunds/pending, server-filtered by domain permission; focused tests/frontend integration pending. Recorded refund does not claim a bank transfer was executed.
- Exact Admin ticket userId filtering implemented with parameterized owner predicate; customer route preserves authenticated ownership. Domain CommerceError now uses a nonenumerable global-symbol brand to preserve safe error handling across Next route bundles; arbitrary status-shaped errors remain private. Focused error/redirect tests4/4 PASS.
- Focused taxonomy/config/promotions/profile/media PostgreSQL tests **43/43 PASS**. Historical promotions fixture was corrected to seed its pre-migration schema directly, preserving migration assertions. Previous full regression538 tests had536 PASS/2 FAIL from that fixture; full aggregate must be rerun, not promoted to PASS. Integrated current typecheck PASS: typecheck-v2-current.log. New exact-user ticket test still pending aggregate.
- Stable isolated development preview127.0.0.1:3000 uses opt-in QA webpack after observed Turbopack HMR hash-mismatch reload loop. Owner app bundler defaults unchanged. Preview must restart after backend error-brand fix and seed the final browser fixture. No production-build acceptance of V2 yet.
- Homepage06 actual screenshot recaptured at original1448x1086: home-integration-dark-1448-rerun.png. MASTER compared both images; service/voucher/process y positions now closely align (366/458/662 vs367/457/662). Typography/footer differences remain under review. This is an intermediate comparison, not full visual PASS. All17 reference images previously opened; full latest responsive/theme/locale/route/browser matrix still pending.
- Customer UI source frozen: seven sidebar parents, persisted icon rail/mobile drawer, profile+password in account, no standalone security sidebar item. Customer scoped lint and pure support/referral10/10 PASS reported by agent; integrated browser verification pending. Global/Admin/shopping localization and source completion still in progress.

Next: finish/freeze remaining four UI workstreams and full translation manifests; sequential full PostgreSQL regression and lint; restart/seed browser preview; one fresh production build; production HTTP and responsive/theme/locale/browser/visual matrix. GOAL IN PROGRESS, not completed. External SMTP/SePay NOT TESTED; deep security DEFERRED.

## GOAL MỚI ACTIVE — UI / Functional Completion, 2026-11-19

Theo yêu cầu mới, ưu tiên trang chủ06, shared typography/header/footer, tách route Admin, sidebar thu gọn, theme đen–cam và chức năng còn thiếu. **Security audit chuyên sâu DEFERRED**, không SECURITY PASS; giữ nguyên auth/RBAC/validation/payment/inventory protections. GOAL cũ security vẫn paused trong goal tracker; API tracker không có thao tác thay objective của goal chưa hoàn thành nên GOAL UI mới được theo dõi tại đây, không đánh dấu goal cũ complete để thay thế.

- CLI thực tế `codex-cli 0.170.0`. Config read-only: provider custom, model `gpt-6.1-sol`, reasoning `ultra`, tier `fast`; chưa có xác nhận upstream model/tier. Không sửa global config. Không tìm thấy thư mục custom agent definitions `.codex/agents` hoặc repo `.codex/.agents`.
- Tạo thành công3 Sub-Agent mới với override `model=gpt-6.1-sol`, `reasoning_effort=max`, `fork_turns=none`: `/root/homepage_global_v2`, `/root/shopping_v2`, `/root/admin_commerce_v2`. Công cụ không có tham số tier; metadata hỗ trợ priority, không xác minh Fast. Tạo agent4 bị từ chối `agent thread limit reached`: giới hạn thực tế MASTER+3, hai workstreams account/orders và Admin operations xếp hàng; MASTER chủ động xử lý report backend/operations. Ba agent cũ vẫn interrupted, không được tự chạy lại security audit.
- Ownership: homepage agent giữ home/header/footer/global3CSS; shopping giữ catalog/detail/cart/subscriptions và component đặc thù; Admin commerce giữ frame/nav/overview/new module routes/AdminCommerce*; MASTER giữ APIs/lib/runtime/config/operationsCSS/progress/QA. Không chạy nhiều build/DB suites/browser đồng thời.
- MASTER đã triển khai readonly PostgreSQL report DTO/store và `/api/admin/reports`, dùng `dashboard.read` hiện có, không cần migration mới. Tách receipts/refunds/wallet, zero-filled daily theo Vietnam calendar, không PII hoặc trend giả. Reports+config **17/17 PASS** trên PostgreSQL thật: `docs/qa/thienstore-ui/ui-functional-v2-20261119/reports-test-rerun.log`. Lượt đầu fixture refund thiếu registry bị FK chặn được giữ log, đã sửa fixture theo ràng buộc thật, không nới constraint.
- Assertion migration inventory được cập nhật14–16, giữ checksum validation. Mốc aggregate495/504 bên dưới chưa chạy lại, không biến thành PASS. Đang nâng typography scoped Admin operations; cần screenshot build mới.

**Tiếp theo:** homepage P0 + shopping + Admin module route source freeze → queued account/order/profile/security routes và operations functionality → focused API/DB → một build mới/lint/typecheck/regression → browser direct compare17ảnh / six viewport → sửa khác biệt → nghiệm thu thực tế. Không commit/push/deploy, không tạo resource hoặc giao dịch thật.

## PAUSED theo yêu cầu người dùng — 2026-11-19 15:11 +07:00

Goal **PAUSED**, không GOAL COMPLETED. MASTER đã nhận lệnh tạm dừng và interrupt cả ba Sub-Agent User Frontend, Admin Frontend và Backend/Security. Không tiếp tục triển khai, build hoặc test mới sau khi lưu checkpoint này. Giữ nguyên workspace chưa commit; không commit/push/deploy hoặc tác động dữ liệu chủ dự án. Các QA preview server đã có từ trước không được coi là agent đang tiếp tục công việc.

- Lượt aggregate mới nhất đã kết thúc: **504 tests, 495 PASS, 9 FAIL, 0 skip/cancel**. Log: `docs/qa/thienstore-ui/integrated-pg-20261119/next-batch-regression.log`. Có lỗi Windows sandbox `EPERM` khi hardlink backup và assertion danh sách migration còn dừng ở13 trong `tests/storage/postgres-config.test.ts:193`, trong khi source có14–16. Chưa sửa hoặc chạy lại; không đánh dấu PASS cho batch mới.
- Mốc production đã xác minh gần nhất vẫn là build `YlmkUnLlI5zMUBg3wW5Nq` tại `.next/ultimate-integrated-20261119`, trước source batch mới. Các PASS458/458 và HTTP baseline bên dưới không chứng minh source hiện tại.
- Source batch mới đã có referrals/wallet (migration14), notifications/outbox (15), site settings/footer/privacy (16), shared Admin visual fixes và inventory scoped styles. Có focused evidence theo module; chưa có production build/HTTP/browser tích hợp mới.
- Admin agent bị tạm dừng trong lúc hoàn thiện mixed-tender `AdminRefundForm`, `refund-form-state` và focused tests; cần kiểm tra trạng thái file thực tế khi resume. User agent đang làm visual fixes Forgot Password/Dashboard/Shopee Form; cần xác minh phần đã ghi. Backend agent đang read-only discovery Staff2FA, chưa được phép viết implementation.
- Reports/dashboard DTO, store và migration0017 mới chỉ được dự kiến, **chưa triển khai**. Chưa giao hợp đồng DTO cho Admin; không giả định đã có module này.
- Browser trước đó thuộc MASTER, fixture production `http://127.0.0.1:3119`, control58377, session72237, schema13. Không áp dụng migration14–16 vào fixture này để giả nghiệm thu source mới. Ba ảnh đầu07/08/09 trong `integrated-admin-20261119` cần đánh dấu INVALID do điều hướng runner; `11-staff-before-1672.png` là bằng chứng baseline hợp lệ.
- Chưa visual PASS toàn bộ17ảnh; SMTP/SePay/provider thật vẫn NOT TESTED.

**Khi người dùng cho tiếp tục:** kiểm tra Git/agents và các file dở dang → hoàn thiện freeze của ba agent → sửa migration inventory assertion đúng schema thực tế, giữ kiểm tra checksum → chạy lại fullPG serial `--test-concurrency=1`, escalated khi backup hardlink bị sandbox chặn → lint/typecheck → một production build mới vào thư mục riêng → HTTP settings/referrals/notifications và regression → browser visual/responsive trên build mới → tiếp tục reports/dashboard,2FA và các CRUD/acceptance còn thiếu. Chỉ MASTER cập nhật tiến độ tổng hợp.

## Mốc tích hợp đã xác minh — 2026-11-19, buildYlmk

Goal **ACTIVE / IN PROGRESS**. BuildYlmkUnLlI5zMUBg3wW5Nq tại .next/ultimate-integrated-20261119 là mốc source367 files đã snapshot và verify không drift lúc06:47UTC; các thay đổi module tiếp theo phải có kiểm thử/build riêng trước khi được kế thừa nghiệm thu này.

- **458/458 tests PASS,0 skip**, gồm PostgreSQL thật và backup/restore ngoài sandbox sau lỗi hardlink Windows; npm run lint và npm run typecheck PASS. Không xóa test cũ:48/48 committed literal titles và324/324 executed titles baseline được giữ.
- Production build PASS; artifact88 traces,86 có migration, đủ13 migrations, không mang .env/.qa-private/data/QA/images vào trace. Evidence: docs/qa/thienstore-ui/integrated-pg-20261119/.
- Production HTTP PG/TLS: main regression **48/48 PASS**, Staff/RBAC **8/8 nhóm PASS**, Ticket **11/11 nhóm PASS**, CMS/activity **10/10 nhóm PASS**, backup **13/13 nhóm PASS**, promotions **16/16 nhóm PASS**. Chỉ SMTP loopback/example.test và callback SePay ký tổng hợp; không xác minh provider thật hoặc giao dịch thật.
- CMS private route được kiểm tra API404 và rendered not-found/noindex không có nội dung riêng. Theo installed Next docs, streamed notFound giữ HTTP200; assertion hiện kiểm tra cả boundary và không lộ title/body, không đổi protection để thỏa status cứng.
- Browser fixture mới tại3119/control58377 dùng đúng production buildYlmk và PostgreSQL13, do User agent sở hữu trong lượt coupon/promotions/responsive. MASTER chờ release để kiểm tra home/CMS/audit/backup. Snapshot49 PNG buildX4 trước đó vẫn là baseline, không chứng minh source mới.
- Toàn bộ17ảnh chưa visual PASS. Affiliate/referrals, notifications/outbox, settings/reports, Staff2FA và một số CRUD vẫn còn thiếu; đây là công việc triển khai, không viện external credentials làm blocker cho những phần này. Backend đang chuẩn bị contract ảnh13/14; Admin đang đối chiếu ảnh07–12/15 từ bằng chứng có sẵn.

## Điểm tiếp tục mới nhất — 2026-11-19, lint và source integration

Goal **ACTIVE / IN PROGRESS**, chưa đủ điều kiện nghiệm thu. MASTER đang tiếp tục cùng ba chuyên trách User/Admin/Backend trong workspace hiện tại; không reset/commit/push/deploy hoặc tác động dữ liệu chủ dự án.

- Đã cài ESLint10 và eslint-config-next16.4.5 theo tài liệu Next cài sẵn, bổ sung npm run lint. Lượt aggregate đầu phát hiện70 thông báo (Link/router/effect/purity/image/dependency); không tắt rule. Admin sửa28 files được scan: **0 lỗi/0 cảnh báo**, Admin26/26 và adapter/form6/6 PASS. MASTER scoped layout/home/CMS/public pages lint và integrated typecheck PASS trước các chỉnh sửa tiếp theo. User agent đang sửa phần được giao cùng coupon UI.
- CMS PostgreSQL9/9, activity2/2, legacy+activity12/12 PASS trong lượt focused đã ghi. P0 lookup runtime nay bắt buộc authenticated owner, không cấp credential chỉ bằng mã đơn+số điện thoại; historical unlinked requests cũng bị từ chối đến khi liên kết hợp lệ. HTTP runner đã cập nhật, cần chạy trên build mới.
- Promotions+commerce focused40/40 PASS. FullPG source13:150 tests,142 PASS,8 FAIL do Windows sandbox từ chối hardlink atomic publication của backup. Đây là FAIL môi trường thực tế được giữ log; backend đang chạy focused backup ngoài sandbox theo approval, không đổi guarantee để né lỗi.
- Backup/restore thật đã có focused10/10 PASS và adapters2/2 theo Admin evidence. API/browser/build integration mới vẫn chờ. Activity UI và metadata-only API đã tích hợp; AsyncLocalStorage actor từ authenticated Admin principal được thêm vào adminApi, context isolation3/3 PASS; commerce attribution regression đang được Backend nối tiếp.
- MASTER đã sửa scoped homepage header/voucher/process spacing và nội bộ Link, theme đọc external store; chưa có screenshot/build mới nên không visual PASS. Baseline buildX4 và các PASS409/48/8/11 bên dưới chỉ là baseline cũ.
- CMS HTTP acceptance đang chạy trong isolated development PG/TLS fixture3118; đây chưa phải production acceptance. User agent giữ baseline browser3114 cho tới khi báo release. Admin đang bổ sung backup production HTTP runner; không có production build đồng thời.

**Tiếp theo:** hoàn tất source freeze/lint/coupon UI → full tests có PostgreSQL và backup ngoài sandbox khi cần → một production build mới vào thư mục riêng → artifact/source checks → production HTTP CMS/coupon/backup/lookup → browser responsive/visual17ảnh → tiếp tục các module affiliate/notifications/settings/reports/2FA/CRUD còn thiếu. SMTP/SePay/provider thật NOT TESTED khi chưa có sandbox credentials. Không GOAL COMPLETED.

## Điểm tiếp tục mới nhất — 2026-11-19, tích hợp CMS/khuyến mãi/backup

Goal **ACTIVE / IN PROGRESS**, không GOAL COMPLETED. Các trạng thái lịch sử bên dưới không thay thế bằng chứng của bản build hiện tại. Ba Sub-Agent thực tế đang chạy: User Frontend, Admin Frontend và Backend/Security. MASTER giữ shared runtime/config/RBAC, CMS, kiểm thử tích hợp và tài liệu này.

- Baseline PostgreSQL runtime/ticket: **409/409 tests PASS, không skip**, production build **X4TcAy1vD2KrKsSI0bT3g PASS** tại `.next/ultimate-pg-20261119`. HTTP production PG/TLS: **48/48 nhóm PASS**, Staff/RBAC **8/8 nhóm PASS**, Ticket **11/11 nhóm PASS**. Các kết quả này chưa bao phủ source CMS/khuyến mãi/backup đang tích hợp.
- Build artifact tracing đã kiểm tra73 traces, không mang theo `.env`, `.qa-private`, dữ liệu local hoặc ảnh QA; migration0001–0010 có trong output. Phải chạy lại sau build mới có migration0011–0013.
- Browser fixture production tại loopback3114 vẫn đang được User agent sử dụng độc quyền, buildX4. User agent đã báo PASS luồng cart/detail/selected checkout/subscription quantity và support create/reply/reopen/close/concurrency/XSS text; screenshot tại `docs/qa/thienstore-ui/production-user-20261119/`. MASTER chưa nghiệm thu toàn bộ17 ảnh.
- CMS source đã có Admin CRUD/archive/search/filter/pagination/version/audit bất biến, public published-only pages/API và banner trang chủ trong bố cục cũ. **9/9 kiểm thử CMS PostgreSQL PASS**, gồm migrations1–13 và race/permission checks. Đã sửa stale editor sau archive, Escape khi đang lưu và page clamping. HTTP/browser CMS còn chờ build mới.
- Backend agent đang hoàn tất promotional coupon CRUD, quote/checkout, reservation/consume/release/refund và concurrency. Migration0012 lỗi tên constraint đã sửa; CMS fresh schema đã xác minh chạy được. Chưa đánh dấu coupon PASS tổng thể.
- Admin agent đang hoàn tất backup/verify/restore PostgreSQL vào DB mới trống, bootstrap-only API/UI. Chưa nghiệm thu round-trip cho tới khi kiểm thử thật hoàn tất.
- Source integrated typecheck trước khi backend sửa cú pháp test promotion đã FAIL ở `tests/storage/postgres-promotions.test.ts:22`; backend vừa báo typecheck sau sửa PASS. MASTER sẽ chạy lại khi source ổn định. Không kế thừa PASS cũ cho source mới.

**Tiếp theo:** hoàn tất coupon và backup focused suites → CMS/coupon/backup HTTP acceptance → một production build mới, artifact tracing và source snapshot → browser QA production cho module mới → tiếp tục affiliate ledger, notifications/outbox, settings, Admin CRUD/2FA và những hạng mục còn thiếu. SePay/SMTP/provider thật vẫn NOT TESTED khi chưa có credentials sandbox hợp lệ. Không commit/push/deploy, không giao dịch thật và không xóa dữ liệu chủ dự án.

## Điểm tiếp tục mới nhất — 2026-11-19, PostgreSQL cutover

Goal **ACTIVE / IN PROGRESS**, đã tiếp tục sau lần chủ động tạm dừng của người dùng. Không GOAL COMPLETED. Bản ghi này ưu tiên hơn mọi trạng thái lịch sử bên dưới.

- Application imports đã chuyển từ storage/db sang storage/runtime; runtime chính là PostgreSQL, repository bất đồng bộ, không SQLite fallback. SQLite giữ riêng cho regression/tiện ích offline; dữ liệu cũ không bị xóa. Async Admin services và credential-bound auth đã được nối vào application. Typecheck đã PASS sau cutover, trước phần ticket mới.
- PG repositories auth/legacy/commerce/support/privacy/reconciliation/staff/carrier có kết quả agent xác minh mới nhất **94/94 PASS, 0 skip** gồm lazy runtime, concurrency, refund chain, migration và registry mã chuyển khoản chung (0001–0009). MASTER thêm lazy init/retry/reopen test: PASS. Phần ticket migration0010 đang được triển khai/kiểm thử riêng, chưa nằm trong kết quả94.
- scripts/qa/sandbox.mjs đã dùng schema PostgreSQL QA riêng, SMTP loopback và callback SePay tổng hợp; không dùng dữ liệu thật. PostgreSQL QA đã bật TLS và xác minh chứng chỉ thật kể cả khi Next chạy production mode. Không nới lỏng cấu hình production. Đã sửa lỗi Turbopack resolve URL thư mục migration; SQL được đưa vào output tracing.
- **HTTP regression PG 48/48 PASS** trong development fixture với rate-limit bật: docs/qa/acceptance-2026-11-19T05-06-11-173Z/. Gồm auth/OTP, session reset, IDOR/CSRF, Shopee fees/reservations, account lookup, cart/checkout, SePay replay, delivery, warranty/refund, subscription và privacy erasure. Fixture đã đóng/xóa schema tạm. Đây chưa phải production-build acceptance. Historical quarantine fixtures kiểm tra trạng thái đã cách ly, không chứng minh chuyển dữ liệu SQLite thật.
- **Staff/RBAC HTTP 8/8 nhóm PASS** trên PG/TLS (docs/qa/thienstore-ui/staff-*/results.json, lượt mới nhất thành công). Lần đầu lỗi sandbox junction và lần resolve migration lỗi được giữ như bằng chứng thất bại, không ghi PASS. Kiểm tra đúng actor audit, CSRF, quyền API/SSR và thu hồi session.
- Backend sửa thêm tính duy nhất mã chuyển khoản cross-domain bằng registry/trigger0009. SQL import batch500 giảm median279.387ms/1007queries xuống66.866ms/9queries; duplicate-last272.382ms xuống17.990ms. Có tradeoff duplicate-first chậm hơn; dữ liệu tổng hợp, không benchmark production. rust-anything đã đọc và profiling; không port Rust vì SQL batching là bottleneck chính. Bằng chứng: docs/qa/thienstore-ui/performance-20261119/.
- User agent hoàn thiện thêm detail ref17 với lượng mua/Mua ngay/giỏ hàng chọn riêng, typography/dark shell, thread UI /ho-tro; Admin agent đang làm /admin/support; Backend agent đang nối ticket API/store/migration0010 và test bảo mật. MASTER tích hợp facade, support permissions/nav; chưa đánh dấu module mới PASS.
- UI evidence còn tại docs/qa/thienstore-ui/current-user-20261119/ gồm manifest và trạng thái từng ảnh. Các ma trận auth/home/products/dashboard/tracking đã chụp nhưng cần đối chiếu lại sau PG; detail/cart cần chụp mới. Minh họa hero/font/spacing còn khác mẫu, không visual PASS toàn bộ.
- Logging API đã hạn chế raw database error để tránh lộ failing-row/PII; test logger PASS. Production build mới, toàn bộ suite sau ticket, E2E production/browser/responsive Admin và nghiệm thu17ảnh chưa hoàn tất.

**Tiếp theo:** hoàn tất ticket module và PG tests → một production build riêng → chạy lại HTTP/E2E trên production build/PG → browser screenshots và visual fixes → tiếp tục promotions/affiliate/CMS/notifications/backup/settings/reports/CRUD còn thiếu. SePay/SMTP/provider bên ngoài vẫn NOT TESTED khi chưa có sandbox credentials; không coi phần implementation còn thiếu là external blocker. Không commit/push/deploy.

## Trạng thái đang thực hiện — 2026-11-19 (ưu tiên bản ghi này)

Goal tổng thể **ACTIVE / IN PROGRESS**, chưa đủ điều kiện nghiệm thu. Các trạng thái BLOCKED/PASS ngày 18/11 phía dưới là lịch sử, không thay thế kiểm chứng source mới. Không thu hẹp phạm vi còn lại thành tích hợp provider.

- Ba agent thực tế đang chạy song song: User UI, Admin UI, Backend/PostgreSQL. MASTER giữ tích hợp, cấu hình, `db.ts` và tài liệu tổng hợp. Không commit/push/deploy.
- PostgreSQL 18.6 local riêng đã khởi tạo và kết nối thật tại loopback; credentials trong `.qa-private/` bị Git ignore. Không chạm service PostgreSQL hoặc dữ liệu SQLite cũ. Docker không dùng vì daemon bị từ chối; không còn xem thiếu PostgreSQL server là blocker. Script kiểm soát cụm QA: `scripts/qa/postgres-local.mjs`.
- Foundation PG gồm pool/TLS fail-closed, transaction helper, migration version/checksum/advisory lock và schema auth/legacy/commerce/support. Agent báo **23/23 test thật PASS, 0 skip**, gồm migration/concurrency/rollback/constraints/replay. MASTER sẽ chạy lại khi tích hợp ổn định. **Runtime vẫn SQLite; cutover PostgreSQL chưa hoàn thành.** Agent đang viết async auth repository trước khi chuyển domain tiếp theo.
- Đã thêm `listAdminCustomers` an toàn vào store: projection không hash/credential, tìm kiếm parameterized, phân trang tối đa 50, cộng đơn legacy/digital, trừ refund ledger, tính thuê bao còn hạn. Storage tests mới **3/3 PASS**; customer service tests agent báo **7/7 PASS**. `/admin/customers` đã có UI/API thật; browser QA đang chờ build.
- Agent Admin đang triển khai `/admin/shipping` với carrier registry thủ công có CRUD/archive/version/audit; MASTER đã nối `store.carriers`. Không giả kết nối provider và không thay shipment workflow cũ. Chưa nghiệm thu UI/API carrier.
- `RATE_LIMIT_ENABLED=false` chỉ bypass khi `NODE_ENV=test` hoặc `NODE_ENV=development` + `APP_ENV=local`; production/staging/unmarked development vẫn enforce. Commerce API đã dùng configurable limiter; OTP attempt/replay giữ nguyên. Limiter tests **4/4 PASS**. `.env.example`/README đã cập nhật.
- Root metadata đã sửa thành ThienStore. `devIndicators:false` có trong config, đã đọc docs Next cài sẵn; browser homepage mới không thấy nút N và không console error trong lượt kiểm tra. Bằng chứng hợp lệ: `docs/qa/thienstore-ui/2026-11-19-home-1440-final.png`; artifact `home-final-dev.png` trước đó không dùng nghiệm thu vì navigation bị chạy song song.
- Baseline mới nhất trước carrier integration: **252/252 unit tests PASS**; typecheck PASS; thêm 3 storage customer tests PASS riêng. Chưa có production build mới cho toàn bộ thay đổi hiện tại; không kế thừa build ngày18 làm nghiệm thu.
- User agent đang sửa khoảng trống security note của forgot-password; hero homepage còn khác minh họa ảnh06. Các ảnh authenticated03/04/05 chưa được nghiệm thu bằng guest redirect.

**Tiếp tục:** auth PG → domain PG còn lại → runtime async/API cutover được kiểm soát; hoàn thiện customer/carrier UI và các module Admin/User còn thiếu; build riêng duy nhất khi source ổn định; authenticated fixture E2E + screenshots tất cả viewport; đối chiếu17 ảnh và sửa khác biệt. SePay/SMTP/provider thật vẫn NOT TESTED ngoài fixture local. Không GOAL COMPLETED.

## Tiếp tục goal tổng thể — 2026-11-19

Trạng thái: **IN PROGRESS / BLOCKED cho nghiệm thu toàn hệ thống**. Làm việc trên branch `feat/shopee-request-site`; workspace có nhiều thay đổi chưa commit gồm route-group restructure và code đang triển khai, đã giữ nguyên. Git status chỉ đọc được sau khi dùng `-c safe.directory=...` do ownership Windows; không thay cấu hình Git global. Tài liệu phía dưới từ 18/11 là baseline lịch sử: build, E2E và screenshot cũ không được xem là bằng chứng cho source mới cho đến khi chạy lại.

Đã mở trực quan toàn bộ 17 ảnh trong `img_check`. Mapping hiện tại:

| Ảnh | Route/component | Trạng thái hiện tại | Agent | Screenshot mới |
|---|---|---|---|---|
| 01 forgot password | `/quen-mat-khau`, `PasswordResetForm` | Có route/luồng; cần đối chiếu sau tích hợp | User frontend | Chờ QA |
| 02 product/header | `/san-pham`, `ProductCatalog`, `SiteHeader` | Có route/API; cần visual QA và responsive | User frontend + Master shared header | Chờ QA |
| 03 dashboard | `/khach-hang`, customer shell | Có route/backend; mẫu có dữ liệu minh họa không được chép | User frontend | Chờ QA |
| 04 Shopee form | `/dat-ho`, `RequestForm` | Có route/fee logic; CSS module từng bị báo parser error, phải xác minh lại | User frontend | Chờ QA |
| 05 order tracking | `/don-hang`, detail components | Có route/backend; cần visual QA | User frontend | Chờ QA |
| 06 homepage/footer | `/`, `SiteFooter` | Trang chủ đang được dựng lại; footer chung vừa thay, chờ screenshot | User frontend + Master footer | Chờ QA |
| 07 Admin dashboard | `/admin` | Có route; Admin shell đang được restyle; số liệu mẫu ảnh không được chép | Admin frontend | Chờ QA |
| 08 Shopee order Admin | `/admin/requests`, request detail | Có API/route; danh sách cần xác minh phạm vi | Admin frontend | Chờ QA |
| 09 product Admin | `/admin/commerce#products` | Commerce route/API có một phần quản lý | Admin frontend | Chờ QA |
| 10 shipping Admin | Không có provider-management route/API hiện tại | BLOCKED, không dựng CRUD giả | Admin frontend | — |
| 11 staff/RBAC Admin | Chưa có route/API hiện tại | BLOCKED, không dựng CRUD giả | Admin frontend | — |
| 12 customer Admin | Chưa có route/API riêng hiện tại | BLOCKED, không dựng CRUD giả | Admin frontend | — |
| 13 referral user | Chưa thấy route/API referral-wallet hiện tại | BLOCKED, không tạo số dư/hoa hồng giả | User frontend + Backend | — |
| 14 referral Admin | Chưa có route/API referral ledger hiện tại | BLOCKED, không dựng CRUD giả | Admin frontend + Backend | — |
| 15 Admin overview/all | `/admin`, `/admin/commerce` | Có màn hình nền; nghiệp vụ mở rộng thiếu API | Admin frontend | Chờ QA |
| 16 cart | `/gio-hang`, `CartCheckout` | Có cart API/checkout; coupon/selection UI chưa thấy backend contract | User frontend | Chờ QA |
| 17 product detail | `/san-pham/[id]` | Có route/API; variant/gallery/reviews chưa có contract | User frontend | Chờ QA |

**Phân công:** Master giữ shared header/footer, cấu hình Next, tích hợp, QA tổng và chỉ người ghi phần tổng hợp này. `/root/user_frontend` sở hữu `app/(storefront)` và client auth/commerce components, không sửa shared layout/API. `/root/admin_frontend` sở hữu `app/(admin)` và admin-only styles, không làm giả backend. `/root/backend_security` sở hữu `app/(api)`, `lib`, migration/security tests. Backend agent đã xong lượt đầu và được giao follow-up kiểm tra test rate-limit. Không chạy nhiều build vào `.next`; User frontend đang khởi động preview duy nhất ở port 3012 để chụp UI.

**Đã làm trong lượt này:** xác nhận SQLite vẫn là runtime chính (`node:sqlite`, đồng bộ `DatabaseSync`), không có PostgreSQL driver; Docker daemon không khả dụng. Không chuyển database giữa chừng. Backend đã thêm `RATE_LIMIT_ENABLED=false` chỉ có tác dụng trong development/test, production vẫn enforce; unit tests limiter 4/4, security-focused tests 5/5, typecheck no-emit PASS được agent báo. Sửa dấu phẩy hỏng trong `tsconfig.json`. Thêm `devIndicators: false` theo hướng dẫn Next.js 16 đã đọc. Thay `SiteFooter` theo mẫu 06, nhóm liên kết đến route hiện có; social/email chỉ render nếu URL/email HTTPS/hợp lệ được cấu hình trong `NEXT_PUBLIC_*`. Cấu hình hiện trống nên chưa hiển thị kênh chưa xác minh. Các thay đổi shared mới chưa có integrated build.

**Còn mở:** hoàn tất visual fix các ảnh 01–06 và 16–17; kiểm tra Admin UI; screenshot thật tại viewport mẫu/1440/1024/768/390/320; tích hợp footer không xuất hiện trong auth; xác minh dev indicator khi restart preview; chạy typecheck/test/build/E2E sau khi mọi agent ngừng ghi; đánh giá các phần User/Admin chưa có APIs; thiết kế/chạy kiểm thử PostgreSQL trong môi trường có database server; cập nhật từng PASS/BLOCKED thực tế. Chưa có production/staging/provider credentials, chưa có PostgreSQL service kiểm thử; SePay/SMTP thật và các nhà cung cấp carrier/subscription/referral còn chưa xác minh. Không tuyên bố GOAL COMPLETED.

Cập nhật: **2026-11-18 16:04 UTC**. Trạng thái: **BLOCKED — chờ staging/provider và phê duyệt vận hành**. Nghiệm thu cục bộ PASS trên build `vnApRZnTPk201GAWEzd0i`; lượt kiểm chứng tiếp tục xác nhận 251/251 test, 40/40 regression sáu lỗi, typecheck, policy LIVE 4/4, source snapshot 197/197 không đổi và preview an toàn tại `http://localhost:3001`. Cổng `http://localhost:3000` đang do tiến trình có sẵn chiếm giữ nên không bị dừng hoặc ghi đè. Chủ website đã xác nhận chưa có staging/cấu hình thử; dự kiến tự cấu hình ngày **19/11/2026 (Asia/Bangkok)**. API tự động bên ngoài là yêu cầu cuối cùng nhưng được hoãn triển khai theo xác nhận hiện tại, chưa đăng ký nhà cung cấp. Chưa thể COMPLETED.

## Nghiệm thu cục bộ hiện tại

Nguồn kiểm thử là branch `feat/shopee-request-site`, HEAD `12e45a7`. Manifest có 197 tệp; kiểm tra lại lúc `2026-11-18T15:55:57Z` xác nhận build ID `vnApRZnTPk201GAWEzd0i`, không có tệp nguồn nào đổi sau khi build. Các acceptance dùng Next production build trên loopback, DB tạm, SMTP sink chỉ nhận địa chỉ tổng hợp và callback SePay ký giả; không gửi OTP ra ngoài và không chuyển tiền.

| Kiểm tra | Kết quả | Bằng chứng |
|---|---:|---|
| Unit/domain/SQLite/security/migration | 251/251 PASS; 0 fail, skip, cancel hoặc todo | `docs/qa/continuation-verification-2026-11-18-1555Z/npm-test.log` |
| Build và TypeScript | Build PASS trên `vnApRZnTPk201GAWEzd0i`; TypeScript `--noEmit` PASS ở lượt tiếp tục | `docs/qa/policy-draft-live-20261118/build.log`, `docs/qa/continuation-verification-2026-11-18-1555Z/typescript.log` |
| Dependency audit | 0 vulnerability | `docs/qa/final-credential-support-20261118/npm-audit.json` |
| Giữ regression | 48/48 test đã commit và 208/208 test của mốc trước còn được giữ; hiện chạy 251 test | `docs/qa/final-credential-support-20261118/regression-inventory.json` |
| Sáu lỗi P0/P1 gốc | Chạy riêng 40/40 regression trên nguồn hiện tại; 251/251 tổng; HTTP owner/auth/GET không Origin PASS; race/registry bao phủ | `docs/qa/continuation-verification-2026-11-18-1555Z/original-six.log`, `docs/qa/acceptance-2026-11-18T15-23-00-885Z/results.json`, `docs/qa/original-six-20261118.md` |
| HTTP/API chính: OTP, quyền sở hữu, cart, checkout, payment giả, giao hàng, support/refund, privacy | 48/48 PASS | `docs/qa/acceptance-2026-11-18T15-23-00-885Z/results.json` |
| Chính sách chặn LIVE chưa xác minh | 4/4 PASS; có kiểm tra banner dự thảo và câu chữ đóng bán, không lập ledger hoặc giao hàng | `docs/qa/live-sales-2026-11-18T15-54-49-817Z/results.json` |
| Payment preflight fail-closed | 6/6 PASS | `docs/qa/payment-preflight-2026-11-18T15-32-10-764Z/results.json` |
| Webhook HMAC/API key | 6/6 PASS | `docs/qa/webhook-authentication-2026-11-18T15-32-10-793Z/results.json` |
| Giới hạn giả mạo IP qua proxy không tin cậy | 2/2 PASS | `docs/qa/untrusted-proxy-2026-11-18T15-32-04-037Z/results.json` |
| Browser/E2E cùng build | 114/114 PASS: 33 kiểm tra chức năng, 80 responsive, 1 LIVE review; 0 skip, 0 lỗi JS chưa xử lý | `docs/qa/browser-credential-support-2026-11-18/results.json` |
| Responsive và ảnh | 320/390/768/1440 px, sáng/tối, không tràn ngang; 28 ảnh có SHA-256; đã xem trực tiếp ảnh policy LIVE mới cùng product detail, Admin, support và shipment | `docs/qa/browser-credential-support-2026-11-18/`, `docs/qa/policy-draft-live-20261118/` |
| Đối soát tồn kho sau reconciliation | Voucher 100: stock 6, reserved 1; gán đúng một hold và giải phóng một hold mồ côi; audit held 2/map 1/release 1 | `docs/qa/browser-credential-support-2026-11-18/results.json` |
| Cleanup | Hai Next fixture, SMTP/control và DB tạm đã dừng/xóa; cổng QA 3100/3104 không còn listener | Kiểm tra process, cổng và temp directory sau lượt nghiệm thu |
| Local preview | Bản build mới ở `http://localhost:3001`: health, catalogue, policy và Admin login 200; catalogue rỗng và cart ẩn danh 401; DB tạm, SMTP tắt, SePay sandbox. Cổng 3000 đang phục vụ nội dung chính sách cũ và bị chiếm; không dừng tiến trình không rõ quyền sở hữu | `docs/qa/continuation-verification-2026-11-18-1555Z/local-preview.json` |
| Source/build association | 197/197 tệp, 0 thay đổi sau build `vnApRZnTPk201GAWEzd0i` | `docs/qa/policy-draft-live-20261118/source-manifest.json`, `source-verification.json` |

Lượt xác minh tiếp tục lúc 15:58 UTC chạy lại toàn bộ **251/251 test**, riêng bảy file regression sáu lỗi **40/40**, TypeScript `--noEmit`, policy LIVE **4/4**, và đối chiếu source snapshot **197 tệp / 0 thay đổi**. Preview loopback lúc 15:57 UTC trả health, catalogue, policy và Admin login **200**, catalogue không lộ sản phẩm chưa duyệt, cart ẩn danh **401**; câu dự thảo/đóng bán hiện rõ. `git diff --check` sạch. Bằng chứng mới: `docs/qa/continuation-verification-2026-11-18-1555Z/` và `docs/qa/live-sales-2026-11-18T15-54-49-817Z/`. Vì nguồn không đổi và build ID khớp, browser/E2E **114/114** ở trên vẫn gắn với cùng build. Rà soát mã độc lập cũng không tìm thấy TODO, stub hoặc luồng thương mại cục bộ còn thiếu; các giới hạn còn lại là tích hợp/provider và thông tin/phê duyệt bên ngoài được liệt kê dưới đây.

Lượt browser trước có 8 timeout khi runner còn timeout 12 giây; artifact đó được giữ trong thư mục `intermediate-*`, không dùng làm nghiệm thu. Lượt hiện tại chạy trên fixture mới sau sửa timeout: 114/114 PASS, bao gồm shipping, legacy support/refund, responsive và LIVE review; ảnh policy LIVE mới được lưu riêng tại `docs/qa/policy-draft-live-20261118/`.

## Sáu lỗi gốc

| # | Vấn đề | Regression trọng tâm | Trạng thái hiện tại |
|---:|---|---|---|
| 1 | Tra cứu lộ thông tin tài khoản khi biết mã đơn/số điện thoại rỗng | Owner-bound lookup, phone bắt buộc cho guest, che dữ liệu chưa trả tiền; unit và HTTP/SSR | PASS cục bộ |
| 2 | Credential trùng có thể giao cho hai đơn | HMAC digest registry, transaction `BEGIN IMMEDIATE`, migration quarantine, race nhiều tiến trình và replay | PASS cục bộ |
| 3 | Hoàn tất → mở lại → hoàn tất làm sai voucher hold của đơn khác | Từ chối mở lại trạng thái kết thúc; reservation gắn chủ sở hữu/trạng thái | PASS cục bộ |
| 4 | Reset mật khẩu không thu hồi cookie cũ | Session đối chiếu fingerprint mật khẩu với DB; OTP chỉ dùng một lần | PASS cục bộ |
| 5 | Xóa khách còn ciphertext credential đã bán | Xóa delivery/inventory ciphertext, retired tombstone/digest giữ chống tái bán; mixed-scope isolation | PASS cục bộ |
| 6 | Polling GET yêu cầu Origin | GET kiểm tra session/owner, không yêu cầu Origin; anonymous/wrong owner bị từ chối | PASS cục bộ |

Đối chiếu chi tiết và tên test: `docs/qa/original-six-20261118.md`. Không phát hiện lỗi P0/P1 còn tồn tại trong sáu đường mã này ở lượt audit tĩnh hoặc regression hiện tại.

## Chức năng thương mại

Code cục bộ có catalogue sản phẩm số, cart/checkout, reservation và kho mã hóa, callback SePay fail-closed, giao số tự động/thủ công, lifecycle thuê bao, warranty claims, refund ledger, giao hàng thủ công và Admin Dashboard. Các migration, ownership, idempotency, concurrency và luồng rollback liên quan nằm trong bộ 251 test; web UI có 114 browser assertions. Hệ thống không tự thực hiện chuyển tiền hoàn, đặt carrier hay cấp/thu hồi quyền ở dịch vụ thuê bao bên ngoài.

Chính sách và consent có phiên bản; cơ chế LIVE yêu cầu fingerprint phê duyệt. Danh mục dịch vụ/sản phẩm chưa xác minh vẫn bị ẩn và không nhận thanh toán. Cấu hình môi trường chỉ được đối chiếu theo tên/placeholder trong `.env.example`; không đọc hoặc đưa secret vào báo cáo. Hướng dẫn staging: `docs/qa/STAGING_ACCEPTANCE.md`.

## BLOCKED và việc còn lại

- **Xác nhận của chủ website ngày 18/11/2026:** chưa có staging và cấu hình thử; chủ website dự kiến tự cấu hình ngày 19/11/2026 (Asia/Bangkok). Đây là kế hoạch của chủ website, chưa phải môi trường đã sẵn sàng hoặc quyền deploy được cấp. Chỉ cần bàn giao domain, trạng thái cấu hình và phạm vi thử được phép; không gửi secret vào chat/repository.
- Chưa được cung cấp staging HTTPS hoặc sandbox/provider credentials. SMTP deliverability/TLS thực, SePay callback trên HTTPS và quy trình provider thật chưa được kiểm chứng. Mọi kết quả hiện tại đều là mock/local fixture.
- Chưa có xác nhận đơn vị vận hành, giá, nội dung chính sách thương mại/bảo hành/hoàn phí hoặc quyền phân phối các thương hiệu/dịch vụ nêu trong yêu cầu. Giữ LIVE đóng cho các chào bán chưa được xác minh.
- **DEFERRED theo xác nhận của chủ website:** yêu cầu API tự động cho cấp/gia hạn/thu hồi thuê bao bên ngoài, đặt carrier và thực hiện hoàn tiền; hiện chưa đăng ký nhà cung cấp nên để tích hợp sau. Các luồng thủ công, kỳ hạn trong DB và sổ đối soát local không thay thế tiêu chí API tự động. Khi tiếp tục cần chỉ định provider, contract/tài liệu API và môi trường thử không phát sinh giao dịch thật. Không dùng adapter giả để báo tích hợp thật PASS.
- Preview local không gửi OTP thật, không phát sinh giao dịch, và dùng DB tạm nên không đại diện dữ liệu vận hành.

Các điều kiện staging/provider và phê duyệt bên ngoài đã lặp lại qua các lượt tiếp tục; các kiểm tra local độc lập đã hoàn tất, không còn hành động local cụ thể được xác định có thể đóng các mục này. Đặt goal **BLOCKED**, không đánh dấu hoàn tất và không tự thu hẹp phạm vi thành website chỉ vận hành thủ công. Khi có đầu vào mới, tiếp tục từ các mục còn mở theo `docs/qa/STAGING_ACCEPTANCE.md`, giữ nguyên bằng chứng PASS gắn với build hiện tại và kiểm tra lại phần bị thay đổi.

Không deploy production, commit/push, chạy migration trên dữ liệu vận hành, gửi OTP tới khách thật hoặc thực hiện giao dịch thật. Chỉ COMPLETED sau khi toàn bộ tiêu chí cuối cùng được kiểm chứng PASS.

## UI checkpoint — 2026-11-20: Footer và Sidebar

- Sửa `app/_components/layout/SiteFooter.module.css`: dành 24px cho đường cam uốn cong ngoài Footer, ngăn viền Sidebar che mất đoạn bên trái. Giữ nguyên màu, kiểu đường cong và nội dung Footer.
- Browser DOM/computed-layout: 24/24 trường hợp PASS trên `/san-pham`, Dark/Light, Sidebar expanded/collapsed, viewport 320/390/768/1024/1440/1920px. Footer bắt đầu tại x=0, rộng bằng vùng hiển thị; Sidebar không đè đường cong; không tràn ngang.
- Preview development vẫn chạy tại `http://127.0.0.1:3000`. Không chạy build thêm theo yêu cầu; không chụp screenshot. Kết quả này chỉ nghiệm thu lỗi Footer/Sidebar, không đánh dấu toàn bộ GOAL hoàn thành.

## UI checkpoint — 2026-11-20: Gallery và Sản phẩm liên quan

- Giữ nguyên kích thước ảnh chính, bố cục ba cột, hai card bên phải và nghiệp vụ mua hàng. Không áp dụng đề nghị giảm ảnh chính đã được người dùng rút lại.
- Hiển thị tối đa 2 thumbnail từ media thật, kích thước 95×70px; cách ảnh chính 8px, cách nhau 10px. Chọn thumbnail cập nhật ngay ảnh chính, giữ viền cam và đồng bộ với nút chuyển ảnh. Gallery không có margin/padding đáy dư.
- Sản phẩm liên quan dùng lại HomeProductStrip theo chiều rộng của trang chủ, bỏ nút mũi tên điều hướng. Card desktop giảm từ 150px xuống 126px (16%); ảnh giảm 80px xuống 68px. Mobile: card 144px xuống 122px. Giữ cỡ chữ tên, thời hạn và giá dễ đọc.
- Bổ sung kéo ngang bằng chuột riêng cho carousel liên quan; giữ vuốt native trên điện thoại. Tự chạy ở 24px/giây, dừng khi hover, focus, kéo/vuốt; tôn trọng reduced motion. Homepage không thêm nút mũi tên hay nút tạm dừng.
- Kiểm tra localhost: 12/12 responsive cases PASS (Dark/Light × 320/390/768/1024/1440/1920), không tràn ngang; thumbnail, viền active sau transition, chuyển ảnh, kéo chuột, vuốt native, hover pause, mở đúng sản phẩm và homepage regression PASS; không có page errors.
- Typecheck PASS; ESLint phạm vi sửa PASS; 23/23 focused tests PASS. Không chạy production build, không chụp screenshot theo chỉ dẫn đang áp dụng.
- Giới hạn media QA: hai URL ảnh gốc trả 404. Kiểm tra ảnh dùng response thay thế trong browser page riêng, không sửa media/database. Chưa nghiệm thu việc tải file ảnh gốc.
- Bằng chứng: docs/qa/thienstore-ui/product-detail-refinement-2026-11-20.json. Preview HMR tiếp tục tại http://127.0.0.1:3000. Không đánh dấu toàn bộ Master Goal hoàn thành.

## UI checkpoint — 2026-11-20: Thu gọn tiếp card liên quan

- Sau phản hồi chưa nhận ra thay đổi, chỉnh CSS trực tiếp: card liên quan 126px → 106px trên desktop, 122px → khoảng 103px trên mobile; ảnh liên quan 68px → 56px (desktop). Giữ nguyên chiều rộng và cỡ chữ tên/thời hạn/giá.
- Ảnh sản phẩm chính không thay đổi kích thước: browser so sánh trước/sau khớp 12/12 trường hợp. Giữ 2 thumbnail 95×70px, cách ảnh chính 8px, cách nhau 10px, gallery không có khoảng trống đáy.
- Browser localhost không mock response: Dark/Light × 320/390/768/1024/1440/1920, giảm chiều cao card 15,8–15,9%; không tràn ngang hoặc cắt giá, không nút điều hướng carousel; autoplay, hover pause và thumbnail active hoạt động. Không có page errors.
- Typecheck PASS; 23/23 focused tests PASS. Không chạy build hoặc chụp ảnh. Hai file media QA gốc vẫn không tải được; không sửa media/database.
- Bằng chứng kích thước mới: docs/qa/thienstore-ui/product-detail-sizing-followup-2026-11-20.json, thay thế số đo card 126px/122px của checkpoint trước.

## UI checkpoint — 2026-11-20: Thumbnail 125×90px

- Theo yêu cầu mới nhất, chỉ tăng kích thước hai thumbnail trong `ProductDetail.module.css` lên 125×90px; flex-shrink và aspect-ratio giữ tỷ lệ nếu container hẹp hơn. Không thay đổi ảnh chính, bố cục mua hàng, sản phẩm liên quan hoặc nghiệp vụ trong lần tinh chỉnh này.
- Giữ gap giữa hai thumbnail 10px, cách ảnh chính 8px, viền cam active và object-fit contain. Không thêm margin/padding đáy gallery.
- Browser localhost: 12/12 trường hợp Dark/Light × 320/390/768/1024/1440/1920px đo đúng hai thumbnail 125×90px, gap 10px/8px, khoảng dư đáy gallery 0px; không tràn ngang. Kích thước ảnh chính khớp baseline trước thay đổi ở cả 12 trường hợp.
- Click thumbnail, chuyển lại ảnh đầu và nút ảnh tiếp theo được kiểm tra tại 320/390/768/1440px; ảnh chính đổi đúng nguồn, active border cam đúng, URL và vị trí cuộn không đổi, không có page errors. Hai URL ảnh QA thật trả 404; kiểm tra hiển thị ảnh và chuyển nguồn dùng response ảnh thay thế trong browser context riêng, không sửa dữ liệu/file/API. Chưa nghiệm thu tải ảnh gốc.
- Typecheck PASS; ESLint phạm vi component PASS; 23/23 focused tests PASS. Không chạy production build, không chụp screenshot theo chỉ dẫn hiện hành. Preview development/HMR tiếp tục tại http://localhost:3000.
- Bằng chứng: docs/qa/thienstore-ui/product-thumbnails-125x90-2026-11-20.json. Checkpoint này thay thế số đo thumbnail 95×70/112×80 ở các ghi chú cũ, không xác nhận lại toàn bộ Master Goal.

## UI checkpoint — 2026-11-20: Thumbnail 145×105px

- Chỉ đổi flex-basis/width của thumbnail từ 125px lên 145px, aspect-ratio thành 29/21 để cao 105px. Không thay đổi ảnh chính hoặc các khu vực khác. Giữ gap 10px giữa hai thumbnail, cách ảnh chính 8px, object-fit contain và viền cam active.
- Kiểm tra trực tiếp browser localhost: 12/12 trường hợp Dark/Light × 320/390/768/1024/1440/1920px không tràn ngang, đúng hai thumbnail, khoảng dư đáy gallery 0px. Từ 390px trở lên đo đúng 145×105px; tại 320px tự thu đều còn 131,5×95,22px để vừa container, giữ tỷ lệ. Kích thước ảnh chính khớp baseline ở cả 12 trường hợp.
- Click thumbnail cập nhật trạng thái chọn/viền cam; URL và scroll không đổi, không có page errors. Chỉ kiểm tra kích thước và tương tác thực tế; không chạy lại build hoặc các test nghiệp vụ cho thay đổi CSS này. Giới hạn tải file media QA ở checkpoint trước vẫn chưa được nghiệm thu lại.

## UI checkpoint — 2026-11-20: Căn giữa grid Sản phẩm liên quan

- Grid dùng số sản phẩm thực tế kết hợp giới hạn cột theo container, căn giữa nhóm card và container. Nhóm 3 card không còn chừa cột trống ở desktop; giữ card tối đa 360×122px, ảnh/font/giá và gap 16px như trước, không kéo giãn card. Grid tĩnh, không carousel hoặc nút điều hướng.
- Tất cả `/san-pham/[id]` cùng dùng `ProductDetail`; cập nhật tự áp dụng cho mọi sản phẩm, không sao chép trang hoặc thay các nhánh nghiệp vụ theo loại sản phẩm. Không sửa Header, Sidebar, Footer, API, DB hoặc logic mua hàng.
- Rà khoảng cách giữa vùng mua hàng, mô tả, hỗ trợ và liên quan: desktop 32/18/23px, mobile 20/15/23px; không có khoảng trống bất thường nên giữ nguyên. Ảnh chính khớp baseline 12/12 trường hợp; thumbnail vẫn 145×105px (320px tự thu đều), cách nhau 10px và cách ảnh chính 8px, đáy gallery không dư.
- Browser localhost DOM/computed-layout: 48/48 trường hợp (4 sản phẩm hiện có × Dark/Light × 320/390/768/1024/1440/1920px) nhóm card cân giữa, không tràn ngang/cắt giá/card hoặc dư đáy. Header theme toggle thật được dùng để kiểm tra Light Mode. Không có page errors.
- Tương tác Dark/Light × 390/768/1440px: 24 lần đổi gói khớp giá API, không điều hướng/refresh/đổi vị trí cuộn; thumbnail active, 4 tab và phím mũi tên hoạt động; grid không tự chạy. Nhấn toàn card đến đúng trang/gói sản phẩm 6/6 trường hợp sau khi chờ trang đích render xong. Không tạo đơn, không ghi giỏ hàng hoặc dữ liệu DB.
- Typecheck PASS; scoped ESLint PASS; 23/23 focused tests PASS. Không chạy production build hoặc chụp ảnh theo chỉ dẫn hiện hành. Danh mục development hiện chỉ có 4 sản phẩm thuê bao bàn giao thủ công; các loại chưa có dữ liệu không được báo browser PASS. Giới hạn tải file ảnh QA cũ chưa được nghiệm thu lại.
- Bằng chứng: docs/qa/thienstore-ui/product-detail-centered-grid-2026-11-20.json. Các ghi chú carousel trước đây là lịch sử và không còn mô tả giao diện hiện tại. Preview HMR tiếp tục tại http://localhost:3000.

## UI checkpoint — 2026-11-20: Quản lý sản phẩm và nhập kho tài khoản

- Trang chính /admin/products có nút Nhập kho ngay tại từng sản phẩm, cùng Chỉnh sửa. Bảng bỏ các cột trùng thông tin; hiển thị rõ Có sẵn / Đang giữ / Đã bán, danh mục, thời hạn và cách bàn giao. Tablet/mobile chuyển thành các hàng dạng card để thao tác không bị khuất trong bảng rộng.
- Điều hướng thống nhất: Sản phẩm & tồn kho, Danh mục, Kho chi tiết. Giữ các route /admin/products, /admin/products?tab=categories và /admin/inventory. Giữ bộ lọc, tìm kiếm, phân trang, editor sản phẩm, danh mục và quản lý ảnh.
- Một modal nhập kho theo sản phẩm/thời hạn đang chọn thay cho nhiều form details phía dưới. Sản phẩm nhân viên bàn giao có Thêm số lượng hoặc Nhập danh sách mã nội bộ; mã kho được tạo riêng cho từng đơn vị bằng API hiện có, nội dung tài khoản thật vẫn nhập khi bàn giao. Sản phẩm giao tự động nhận danh sách tài khoản/mã thật, mỗi dòng một đơn vị. Giới hạn 1–500, kiểm tra dòng trùng, đếm trước khi lưu và thông báo lỗi tại form. Chặn submit kép và giữ nguyên mã manual khi thử lại cùng số lượng.
- Kho tài khoản cho đơn Shopee được tách thành khu mở/đóng có tên rõ, mặc định đóng. Không bỏ chức năng, đối soát legacy hoặc cảnh báo quarantine. Không sửa API/backend, PostgreSQL/schema, giá, thanh toán hoặc nghiệp vụ bàn giao.
- Browser localhost: 12/12 trường hợp Dark/Light × 320/390/768/1024/1440/1920px PASS cho bảng sản phẩm/modal, không tràn ngang; focus, Escape, phục hồi scroll và control tối thiểu 44px được kiểm tra. Thêm 8 trường hợp responsive trên route Kho chi tiết. Không có page errors. Các phần category/editor dùng chung CSS vẫn giữ bố cục cũ.
- 19/19 kiểm tra tương tác nhập kho PASS: số lượng sai, dòng trùng, dòng trống, giới hạn 500, lỗi API/thử lại, loading, chống bấm hai lần, đúng endpoint sản phẩm và cập nhật số lượng sau thành công. Các POST được chặn và trả response mô phỏng trong browser context riêng; không ghi thêm tồn kho thật. 16/16 kiểm tra tìm kiếm, editor/media, tabs, kho Shopee và ngôn ngữ PASS. Dữ liệu GET ban đầu đọc từ API development thật.
- Typecheck PASS; scoped ESLint PASS; 24/24 focused tests PASS. Không chạy production build, chụp screenshot, migration, commit/push hoặc deploy. Một số media sản phẩm cũ trả 404; fallback hoạt động, chưa sửa file ảnh gốc trong phạm vi này. Kiểm chứng giao diện bằng DOM/computed-layout và thao tác trực tiếp, không tuyên bố đã nghiệm thu bằng screenshot.
- Bằng chứng: docs/qa/thienstore-ui/admin-product-stock-2026-11-20.json. Preview HMR giữ tại http://127.0.0.1:3000/admin/products. Chỉ hoàn tất phần quản lý sản phẩm/nhập kho được yêu cầu; các blocker của Master Goal trước vẫn được giữ nguyên.

## UI checkpoint — 2026-11-20: Bỏ tab Kho chi tiết

- Theo yêu cầu mới, bỏ tab Kho chi tiết khỏi điều hướng trong AdminCommerce. Thanh tab còn Sản phẩm & tồn kho và Danh mục. Nhập kho tại từng sản phẩm vẫn dùng được.
- Kiểm tra trực tiếp localhost tại 1440px và 390px: hai tab điều hướng đúng, trạng thái active đúng, không tràn ngang, modal Nhập kho mở được, không có page errors. Scoped ESLint PASS. Không thực hiện ghi dữ liệu hoặc chạy build cho thay đổi điều hướng này.

## UI checkpoint — 2026-11-20: Bỏ nút làm mới dữ liệu dư

- Bỏ nút Làm mới dữ liệu dùng chung trong AdminCommerce, cùng CSS riêng của nút. Trang Đơn hàng và Theo dõi thời hạn không còn hàng actions rỗng. Mục Danh mục dùng nút Làm mới riêng để tải đúng API danh mục; các callback cập nhật sau thao tác và nút Thử lại khi lỗi vẫn hoạt động theo luồng hiện có.
- Browser localhost tại 1440px/390px: tab sản phẩm và danh mục chỉ có hai liên kết, không còn Kho chi tiết hoặc nút Làm mới dữ liệu, không tràn ngang. Modal nhập kho mở được; nút Làm mới danh mục duy nhất gọi API trả 200. Kiểm tra thêm /admin/orders và /admin/subscriptions không còn nút dư. Không có page errors; scoped ESLint PASS. Không ghi dữ liệu hoặc chạy build.

## UI checkpoint — 2026-11-20: Tự tạo đường dẫn ngắn từ tên

- Form thêm sản phẩm và danh mục dùng chung NameSlugFields: tự tạo slug từ tên, bỏ dấu tiếng Việt, chuyển đ/Đ thành d, thay khoảng trắng/ký tự đặc biệt bằng dấu gạch ngang và giới hạn đúng 100/80 ký tự. Không để dấu gạch ngang ở hai đầu. Giữ nguyên giao diện và tên field gửi API.
- Cho phép sửa slug thủ công; khi đã sửa, thay đổi tên không ghi đè slug. Khi chỉnh sản phẩm/danh mục đã lưu, giữ đường dẫn cũ để không tự thay đổi liên kết. Đóng/mở form mới khôi phục chế độ tự tạo. Không thay đổi API, database, dữ liệu hoặc logic kiểm tra slug trùng hiện có.
- Kiểm tra trực tiếp localhost: 22/22 assertions PASS cho tên tiếng Việt, thay đổi/xóa tên, giới hạn độ dài, sửa thủ công, form mới, bản ghi đã lưu, FormData/POST và giữ bản nháp sau lỗi API. Mobile 390px: nhập liệu hoạt động, ô slug nằm trong viewport. Không có page errors. Bốn POST được chặn và trả lỗi kiểm thử trong browser context riêng, không ghi database.
- Typecheck PASS; scoped ESLint trên ba component PASS. Không chạy production build hoặc chụp screenshot. Preview HMR tiếp tục tại http://127.0.0.1:3000/admin/products và tab Danh mục.

## Admin checkpoint — 2026-11-20: Popup xóa, mã voucher động và dịch sản phẩm

- Sản phẩm và danh mục dùng chung popup xác nhận xóa ở giữa viewport, không còn khối xác nhận phía trên bảng. Hủy/Escape/phục hồi focus và scroll đã kiểm tra. Nút thao tác danh mục được gom lại, bỏ nút làm mới dư.
- Quản lý mã voucher có popup thêm/chỉnh sửa mã, phí dịch vụ và số lượng; xóa có xác nhận, giữ lịch sử và chặn mã đang giữ cho đơn. Container Dark Mode đồng màu panel, card có surface riêng. Light Mode giữ palette hiện có.
- Trang chủ, Đặt hộ và nội dung phí chatbot đọc catalogue PostgreSQL; đặt hàng tính lại phí ở backend. Giữ phí/bảo hành và idempotency của đơn cũ; giá thay đổi không sửa lịch sử. Public catalogue đọc không tự hết hạn reservation. Migration cộng thêm 0024/0025 được kiểm tra trên schema PostgreSQL fixture cô lập, không sửa migration cũ.
- Chỉ tên/mô tả sản phẩm tự dịch VI sang EN khi lưu; không cần nút dịch trước khi đăng. Manual EN và trường nguồn không đổi được giữ lại. Header đổi ngôn ngữ dùng bản dịch đã lưu, không reload hoặc gọi MyMemory từ browser. Slug công khai và redirect UUID cũ được kiểm chứng.
- Kiểm tra lại sau thay đổi cuối: typecheck/build/scoped ESLint PASS; 59/59 storage/provider/order/policy tests và 31/31 UI/slug/preferences/assistant regressions PASS, không skipped. Localhost thật trên schema mới: 19 checks và 18 tổ hợp responsive Dark/Light x 390/768/1440px PASS, không page errors; browser/server riêng đóng và schema riêng đã gỡ.
- Preview development 3000 vẫn chạy/HMR; smoke chỉ đọc và mở/hủy popup, không submit thêm/sửa/xóa dữ liệu có sẵn: 4 nhóm kiểm tra và 18 tổ hợp responsive PASS. Không screenshot theo chỉ dẫn hiện hành. Media fixture cũ có URL 404, fallback vẫn hoạt động; không sửa ảnh nguồn trong lượt này.
- Tất cả yêu cầu là danh sách chung đơn Shopee và yêu cầu tài khoản mới legacy; Đơn đặt Shopee dùng cùng danh sách lọc sẵn type=order. Giữ cả hai menu vì người dùng mới hỏi phân biệt, chưa yêu cầu xóa.
- Báo cáo: docs/qa/ADMIN_CATALOG_VOUCHER_TRANSLATION_REPORT.md. Bằng chứng: docs/qa/product-translations/live-qa-2026-11-20.json và normal-preview-2026-11-20.json. Không commit/push/deploy, không tuyên bố Master Goal hoàn thành hoặc kiểm chứng provider thanh toán production.

## Admin checkpoint — 2026-11-20: Đổi tên menu yêu cầu

- Đổi Tất cả yêu cầu thành Yêu cầu dịch vụ trong Sidebar và danh sách điều hướng dùng chung; English dùng bản dịch có sẵn Service requests. Giữ route /admin/requests và quyền truy cập hiện tại.
- Scoped ESLint PASS; browser localhost xác nhận nhãn VI/EN và liên kết đúng. Chỉ đổi nhãn, không chạy build hoặc sửa nghiệp vụ.

## VI/EN checkpoint — 2026-11-20: Đồng bộ giao diện User và Admin

- Hoàn thiện từ điển giao diện còn thiếu: CTA trang chủ, phí dịch vụ, chính sách/quyền riêng tư, nội dung/hướng dẫn, nhãn quản trị, popup sản phẩm/danh mục/voucher, bản dịch sản phẩm, permission groups và lỗi validation/API. Không gọi dịch vụ dịch từ frontend.
- Các trạng thái tải/lỗi, form quyền riêng tư, metadata, aria-label auth/phân trang và thông báo hệ thống dùng locale chung. Chỉ dịch mẫu thông báo hệ thống; thông báo Admin tự soạn, tên người và nội dung bàn giao được giữ nguyên. State thông báo đơn giản giữ bản gốc và dịch khi render để theo được lựa chọn VI/EN.
- Browser localhost: 92 lượt trên 46 đường dẫn ở VI/EN, không residual system copy, không page exceptions hoặc horizontal overflow. Popup sản phẩm/danh mục, form dịch, voucher, form phân quyền và auth đã kiểm tra. 66 tổ hợp English × Dark/Light × 390/768/1440px ở 11 trang chính PASS.
- 78 browser interaction checks PASS; một lần đổi locale trang chủ timeout 5 giây đã chạy lại độc lập PASS cùng persistence/cookie sau reload và marker chứng minh không reload tài liệu. 5/5 focused switch/error checks PASS, gồm lỗi GET sản phẩm, lỗi POST voucher được intercept và phân biệt authored/system notifications. Không ghi thay đổi dữ liệu kinh doanh qua các luồng kiểm tra.
- 12 tổ hợp VI/EN × 390/768/1440px trên chi tiết đơn và bài CMS thực tế PASS. /admin/requests/[id] chưa có bản ghi phù hợp để kiểm tra browser; source và text thuộc kiểm tra i18n. Không báo PASS runtime cho route thiếu fixture.
- Source coverage bổ sung kiểm tra các nhãn hiện tại, static DOM bindings, lỗi domain, label phân quyền và template thông báo PostgreSQL, thay vì chỉ dựa manifest cũ. Typecheck, ESLint toàn app/lib i18n/tests i18n, build webpack cô lập và 54/54 tests liên quan PASS.
- Giữ tên/mô tả sản phẩm lấy bản dịch PostgreSQL; trường chưa có EN giữ VI dự phòng. Danh mục, tên biến thể, bài CMS, điều kiện chương trình và thông báo do Admin nhập không tự dịch bằng từ điển giao diện. Không sửa giá/tồn kho, API nghiệp vụ, schema hoặc luồng mua hàng.
- Không screenshot, commit/push/deploy hoặc security audit. Server development PID 25620 tiếp tục tại http://127.0.0.1:3000 với HMR. Báo cáo và bằng chứng: docs/qa/i18n/VI_EN_UI_AUDIT_2026-11-20.md. Không đánh dấu Master Goal trước hoàn tất.

## Homepage checkpoint — 2026-11-20: Thời hạn English và số lượng đơn Shopee

- Nhãn biến thể thời hạn chuẩn dùng bộ dịch chung: 1/3/6/12 tháng hiển thị month/months ở English, giữ nguyên tiếng Việt và nhãn tùy chỉnh chưa có bản dịch. Trang chủ dùng cùng helper, không gọi API dịch khi khách xem trang.
- Bảng phí Đặt hộ Shopee thêm cột Số lượng đơn / Available orders, đọc availableCount từ catalogue hiện có, đã trừ số đang giữ chỗ. Giá trị chưa thiết lập hiển thị dấu — với chú thích; không giả định số lượng hoặc không giới hạn. Trạng thái không có bảng phí dùng đủ 3 cột.
- Typecheck và scoped ESLint PASS; 19/19 focused tests PASS, gồm hồi quy nhãn tháng lấy từ dữ liệu biến thể. Browser localhost DOM/computed-layout: 16/16 tổ hợp VI/EN × Dark/Light × 320/390/768/1440px PASS; bảng không tràn ngang hoặc cắt chữ. Hai lần đổi ngôn ngữ EN→VI→EN cập nhật nhãn/cột và giữ nguyên tài liệu, không reload. Không có page errors.
- Lần chờ networkidle đầu timeout 20 giây; chạy lại bằng DOMContentLoaded cùng giới hạn chờ tài nguyên và xác nhận giao diện hoàn tất. Bằng chứng: docs/qa/i18n/home-months-fees-2026-11-20.json. Không screenshot, build, ghi dữ liệu kinh doanh, migration hoặc deploy.
