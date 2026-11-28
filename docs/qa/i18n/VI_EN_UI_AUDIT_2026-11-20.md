# ThienStore — Rà soát giao diện VI/EN

Ngày: 20/11/2026. Preview development: http://127.0.0.1:3000. Phạm vi: ngôn ngữ giao diện User/Admin; giữ thiết kế, nghiệp vụ và dữ liệu kinh doanh hiện có.

## Kết quả

- Bổ sung bản dịch còn thiếu ở trang chủ, giá dịch vụ, chính sách, quyền riêng tư, nội dung/hướng dẫn, trạng thái tải/lỗi và biểu mẫu.
- Đồng bộ nhãn quản trị, popup xóa sản phẩm/danh mục, thêm/sửa/xóa voucher, bản dịch sản phẩm, nhóm quyền và mô tả phân quyền.
- Dịch mẫu thông báo hệ thống cố định; thông báo do Admin soạn vẫn giữ nguyên nội dung. Không dịch tên người, email, mã đơn, thông tin bàn giao hoặc dữ liệu cá nhân.
- Thông báo trạng thái/lỗi dùng bản gốc làm state và dịch khi hiển thị để đổi ngôn ngữ theo lựa chọn hiện tại. Sửa các lỗi API đang được hiển thị trực tiếp bằng tiếng Việt.
- Tiêu đề và mô tả trình duyệt dùng cùng cookie ngôn ngữ. Header đổi VI/EN bằng cập nhật client và làm mới React Server Components; đã kiểm chứng tài liệu trang không tải lại.
- Bản dịch tên/mô tả sản phẩm tiếp tục lấy từ PostgreSQL. Không gọi MyMemory/LibreTranslate từ browser hay khi khách đổi ngôn ngữ.

## Kiểm chứng đã chạy

| Kiểm tra | Kết quả |
| --- | --- |
| npm run typecheck | PASS trên source cuối |
| npx eslint app lib/i18n tests/i18n --max-warnings 0 | PASS |
| Build webpack cô lập tại .next/product-translation-qa | PASS, không thay server development đang chạy |
| i18n + checkout/cart + product selection/media + referral form + assistant + remembered login | 54/54 PASS, không skipped |
| Source coverage | Kiểm tra trực tiếp nhãn trong app, validation messages, permission labels và mẫu thông báo PostgreSQL |
| Route sweep | 92 lượt / 46 đường dẫn, VI và EN; 0 residual system copy, 0 page errors, 0 overflow |
| Browser interactions | 78 PASS; case đổi ngôn ngữ trang chủ có một timeout 5 giây, đã kiểm tra lại độc lập thành công |
| Focused language/error checks | 5/5 PASS: chuyển VI/EN, persistence, không reload tài liệu, lỗi API, thông báo authored |
| Responsive | 66 tổ hợp English × Dark/Light × 390/768/1440px ở 11 trang chính, không tràn ngang |
| Nested routes | 12 tổ hợp VI/EN × 390/768/1440px trên chi tiết đơn hàng và bài nội dung thực tế; PASS |

Các popup chỉ mở/đóng, không xác nhận xóa. Lỗi POST voucher và GET sản phẩm được mô phỏng bằng intercept riêng của browser, không gửi thao tác thay đổi tới backend. Đăng nhập bằng tài khoản QA có sẵn; không sửa tài khoản thật hoặc tạo dữ liệu kinh doanh. Không chụp screenshot theo chỉ dẫn hiện hành; kiểm chứng bằng thao tác browser, DOM và kích thước layout.

## Route đã kiểm tra

| Route | VI | EN |
| --- | --- | --- |
| / | PASS | PASS |
| /chinh-sach | PASS | PASS |
| /dang-ky | PASS | PASS |
| /dang-nhap | PASS | PASS |
| /dat-ho | PASS | PASS |
| /don-hang | PASS | PASS |
| /gio-hang | PASS | PASS |
| /gioi-thieu | PASS | PASS |
| /ho-tro | PASS | PASS |
| /khach-hang | PASS | PASS |
| /noi-dung | PASS | PASS |
| /quen-mat-khau | PASS | PASS |
| /quyen-rieng-tu | PASS | PASS |
| /san-pham | PASS | PASS |
| /tai-khoan-moi | PASS | PASS |
| /thong-bao | PASS | PASS |
| /thong-tin-tai-khoan | PASS | PASS |
| /thue-bao | PASS | PASS |
| /admin | PASS | PASS |
| /admin/access-denied | PASS | PASS |
| /admin/audit | PASS | PASS |
| /admin/backups | PASS | PASS |
| /admin/commerce | PASS | PASS |
| /admin/content | PASS | PASS |
| /admin/customers | PASS | PASS |
| /admin/inventory | PASS | PASS |
| /admin/knowledge | PASS | PASS |
| /admin/login | PASS | PASS |
| /admin/notifications | PASS | PASS |
| /admin/orders | PASS | PASS |
| /admin/payments | PASS | PASS |
| /admin/privacy | PASS | PASS |
| /admin/products | PASS | PASS |
| /admin/promotions | PASS | PASS |
| /admin/referrals | PASS | PASS |
| /admin/reports | PASS | PASS |
| /admin/requests | PASS | PASS |
| /admin/settings | PASS | PASS |
| /admin/shipping | PASS | PASS |
| /admin/shopee-orders | PASS | PASS |
| /admin/shopee-vouchers | PASS | PASS |
| /admin/staff | PASS | PASS |
| /admin/subscriptions | PASS | PASS |
| /admin/support | PASS | PASS |
| /admin/warranties | PASS | PASS |
| /san-pham/goi-hoc-tap-qa | PASS | PASS |

## Giới hạn và nội dung dự phòng

- Tên/mô tả sản phẩm chưa có bản EN giữ tiếng Việt dự phòng. Danh mục, tên biến thể, CMS, điều kiện chương trình và thông báo do Admin tự nhập không được tự dịch bằng từ điển giao diện. Không mở rộng dịch tự động ngoài tên/mô tả sản phẩm đã chốt.
- /admin/requests/[id]: chưa có bản ghi phù hợp để kiểm tra browser trực tiếp; source và nhãn dùng chung đã nằm trong kiểm tra i18n.
- Case timeout ban đầu được giữ nguyên trong interactions-2026-11-20.json. Kết quả kiểm tra lại VI → EN → VI, marker tài liệu và cookie sau reload nằm trong switch-and-errors-2026-11-20.json. Không đổi timeout thành PASS nếu chưa chạy lại.
- Một số ảnh fixture cũ có URL 404 từ checkpoint trước; fallback vẫn hoạt động. Không sửa nguồn ảnh trong nhiệm vụ ngôn ngữ.
- Không chạy thanh toán production, audit bảo mật, migration, commit, push hoặc deploy. Báo cáo này không đánh dấu Master Goal cũ hoàn tất.

## Nhóm file cập nhật

- lib/i18n/messages.ts, ui-completion.ts, system-errors.ts, server.ts: bản dịch bổ sung và metadata theo locale.
- tests/i18n/source-coverage.test.ts: kiểm tra nhãn source hiện tại, DOM attributes, thông báo lỗi, permission labels và mẫu notification.
- app/layout.tsx và metadata của các trang User/Admin: tiêu đề/mô tả theo cookie VI/EN.
- Các trang chính sách, quyền riêng tư, nội dung, auth, trạng thái tải/lỗi và tài khoản: nối text/aria-label vào cùng bộ dịch.
- AdminShell, CustomerNotifications, PrivacyRequestForm, ShipmentStatus, LegacySalesReview và SandboxNotice: text hệ thống theo locale; dữ liệu cá nhân/authored được giữ nguyên.
- Các component thao tác User/Admin: dịch thông báo ở lúc render, không đổi điều kiện xử lý hoặc payload gửi API.

## Bằng chứng

- final-2026-11-20.json: sweep 46 đường dẫn ở VI/EN.
- interactions-2026-11-20.json: popup, form, auth, responsive, browser exceptions và số request tới dịch vụ dịch.
- switch-and-errors-2026-11-20.json: chuyển ngôn ngữ, persistence, lỗi API và phân biệt thông báo authored/system.
- nested-2026-11-20.json: các trang chi tiết với dữ liệu development đang có.

Server preview tiếp tục ở 127.0.0.1:3000, có HMR. Nếu cần khởi động lại tại repository, dùng npm run dev -- --hostname 127.0.0.1 --port 3000. Thông tin tài khoản QA vẫn theo docs/qa/UI_PREVIEW_ACCESS.md; báo cáo này không chứa mật khẩu hoặc token.
