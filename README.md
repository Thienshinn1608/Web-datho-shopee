# ThienStore

Website tiếng Việt cho khách gửi yêu cầu đặt hộ Shopee hoặc yêu cầu tài khoản mới. Chủ web xem và xử lý ở `/admin`. Voucher 100.000đ có phí đặt hộ 25.000đ; các voucher còn lại 20.000đ; bảo hành tùy chọn thêm 5.000đ. Gói tài khoản email + số điện thoại là 20.000đ/tài khoản, gói chỉ có số điện thoại là 8.000đ/tài khoản. Sau khi gửi yêu cầu, web hiện QR và mã chuyển khoản riêng; SePay tự xác nhận khi webhook hợp lệ.

Khách **đăng ký bằng họ tên, email và mật khẩu**, sau đó nhập mã OTP 6 chữ số nhận qua email (hết hạn sau 10 phút) mới tạo tài khoản. Đăng nhập qua email và mật khẩu tại `/dang-nhap`; tài khoản cũ vẫn có thể đăng nhập bằng số điện thoại. Trang `/khach-hang` hiển thị lịch sử, trạng thái và tài khoản Shopee đã được cấp. **Cả hai form đặt hộ và yêu cầu tài khoản mới đều yêu cầu đăng nhập**, bao gồm cả API ghi dữ liệu. Yêu cầu mới tự vào lịch sử; chủ tài khoản cũ bằng số điện thoại có thể nhận lại đơn cũ bằng mã yêu cầu. Hai dịch vụ có trang riêng tại `/dat-ho` và `/tai-khoan-moi`.

QR dùng thông tin nhận tiền được cấu hình đầy đủ bằng `SEPAY_BANK_BIN`, `SEPAY_BANK_NAME`, `SEPAY_ACCOUNT_NUMBER` và `SEPAY_ACCOUNT_NAME`. API từ chối tạo đơn cần thanh toán nếu cấu hình thiếu; ứng dụng không tự chuyển khách tới tài khoản mặc định. Khách cần kiểm tra người nhận, số tiền và nội dung trong ứng dụng ngân hàng. Webhook SePay kiểm tra chữ ký, timestamp, tài khoản nhận, mã yêu cầu, số tiền và chống trùng giao dịch trước khi cập nhật trạng thái.

Với yêu cầu tài khoản, admin nhập mỗi tài khoản trên một dòng theo mẫu `email | mật khẩu` trong trang chi tiết và đánh dấu **Hoàn tất** sau khi xác nhận thanh toán. Nội dung bàn giao chỉ được trả cho chủ sở hữu đã đăng nhập; mã đơn và số điện thoại không cấp quyền xem credential. Đơn lịch sử chưa liên kết phải được xác minh quyền sở hữu trước khi nhận. Khách cũng có thể xem tại lịch sử tài khoản của mình. Mật khẩu được mã hóa trong PostgreSQL bằng khóa dẫn xuất từ `SESSION_SECRET`; phải giữ nguyên khóa này và sao lưu an toàn để còn đọc được tài khoản đã lưu. Khách nên đổi mật khẩu sau khi nhận.

## Yêu cầu

- Node.js 24.15 trở lên
- PostgreSQL 16 trở lên và tài khoản database riêng; runtime không tự chuyển sang SQLite khi PostgreSQL lỗi.

## Chạy trên máy

1. Chạy `npm install`.
2. Sao chép `.env.example` thành `.env.local`.
3. Tạo mật khẩu hash bằng lệnh dưới đây trong PowerShell. Lệnh hỏi mật khẩu qua bàn phím rồi in `salt:hash` để dán vào `ADMIN_PASSWORD_SCRYPT`:

   ```powershell
   node -e "const c=require('node:crypto'),r=require('node:readline').createInterface({input:process.stdin,output:process.stdout});r.question('Mat khau quan tri: ',p=>{const s=c.randomBytes(16).toString('hex');console.log(s+':'+c.scryptSync(p,s,64).toString('hex'));r.close()})"
   ```

4. Tạo khóa phiên bằng `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"` và dán vào `SESSION_SECRET`.
5. Cấu hình dịch vụ SMTP gửi email OTP trong `.env.local` bằng `OTP_FROM_EMAIL`, `OTP_FROM_NAME`, `OTP_SMTP_HOST`, `OTP_SMTP_PORT`, `OTP_SMTP_USERNAME`, `OTP_SMTP_PASSWORD` và `OTP_SMTP_USE_TLS`. Với Gmail, cần bật xác minh 2 bước và dùng App Password, không dùng mật khẩu Gmail thông thường. Chỉ gửi OTP bằng máy chủ, không đưa khóa vào trình duyệt. Nếu chưa có cấu hình hoặc gửi thư thất bại, API đăng ký trả lỗi `503`; website **không tự tạo mã OTP giả hay bỏ qua xác minh**.
6. Chạy `npm run dev`, mở `http://localhost:3000`. Trang quản trị: `http://localhost:3000/admin/login`.

Trước khi chạy ứng dụng, cấu hình DATABASE_URL, POSTGRES_SCHEMA và giới hạn pool theo .env.example. Runtime dùng PostgreSQL qua lib/storage/runtime.ts. Migration SQL có phiên bản/checksum trong lib/storage/postgres-migrations được chạy bằng advisory lock khi khởi tạo repository lần đầu, không phải khi import module hoặc build.

Kết nối production và kết nối không phải loopback luôn xác minh TLS. POSTGRES_SSL_MODE=verify-full; POSTGRES_CA_CERT là PEM CA tùy chọn, để trống nếu dùng CA hệ thống. Chỉ môi trường test/development được đánh dấu local mới được tắt TLS ở loopback. Không public cổng PostgreSQL; dùng tài khoản/quyền tối thiểu và giữ tổng connection pool của các instance trong giới hạn máy chủ.

Docker Compose local có tại docker-compose.postgres.yml. Công cụ node scripts/qa/postgres-local.mjs start tạo cụm QA riêng trên loopback khi cần kiểm thử; không thay cấu hình database của ứng dụng. Cấu hình QA được lưu riêng dưới .qa-private và không được đưa lên Git.

DATA_DIR chỉ còn phục vụ các tiện ích SQLite offline/regression. Dữ liệu SQLite cũ không được tự động nhập hoặc xóa khi chuyển runtime; phải kiểm kê, xuất và kiểm tra riêng trước khi di chuyển dữ liệu thực tế.

`RATE_LIMIT_ENABLED=false` chỉ được áp dụng khi `NODE_ENV=test`, hoặc trong development khi `.env.local` xác định `APP_ENV=local`. Máy chủ luôn giữ rate limit trong production, staging và các môi trường không được đánh dấu local.

Giao diện web được tối ưu responsive cho điện thoại (iOS/Android), tablet và desktop, bao gồm màn hình đăng nhập, đăng ký, xác minh OTP và đặt hàng. Đây là **website chạy trên trình duyệt di động**, chưa phải ứng dụng iOS/Android phát hành qua App Store/Google Play. Khi phát triển app native cần thêm cấu trúc ứng dụng, phương án đăng nhập/API và quy trình phát hành riêng.

## Kiểm thử và build

Chạy npm test để kiểm tra xác thực, dữ liệu và lưu trữ. Bộ kiểm thử PostgreSQL cần TEST_POSTGRES_URL tới database QA riêng; có thể chạy node --env-file=.qa-private/postgres-test.env --test --experimental-strip-types tests sau khi khởi động cụm QA. Không dùng database production làm fixture. Chạy npx tsc --noEmit --incremental false và npm run build để kiểm tra nguồn/bản sản xuất. Sau build, npm run start chạy ứng dụng. Chưa cấu hình lint trong package.json; typecheck không thay thế lint.

Kiểm thử vòng kín an toàn sau build: `node scripts/qa/acceptance.mjs`. Script tự mở Next trên loopback, dùng thư mục dữ liệu tạm, SMTP chỉ nhận địa chỉ `example.test` và webhook giả có chữ ký; không gọi ngân hàng hay gửi thư ra ngoài. Không chạy với URL production. Bằng chứng được ghi vào `docs/qa/acceptance-*/results.json`. `QA_KEEP_SERVER=true` giữ fixture để kiểm thử trình duyệt; dừng bằng Ctrl+C tại đúng tiến trình script sau khi xong.

`PAYMENT_SANDBOX=true` hiển thị nhãn thử nghiệm và hình SANDBOX không thể quét chuyển tiền. Cờ này chỉ dành cho local/acceptance; đặt `false` trước nghiệm thu staging thật. Kiểm thử mô phỏng không thay thế xác nhận cấu hình tài khoản nhận/SMTP thực tế. Chế độ live yêu cầu BIN ngân hàng 6 chữ số, tài khoản nhận 6–19 chữ số theo định dạng VietQR quick-link, tên ngân hàng/tài khoản hợp lệ và xác thực webhook: HMAC 32–1024 ký tự hoặc API Key 16–1024 ký tự ASCII không khoảng trắng. HMAC đã cấu hình luôn được ưu tiên; HMAC sai không hạ xuống API Key. Các điều kiện này áp dụng cả khi `SEPAY_ENABLED=false` vì đơn hàng vẫn cần webhook để xác nhận tự động; cấu hình thiếu trả HTTP 503 trước khi tạo đơn hoặc giữ tồn kho.

## Sản phẩm số, thuê bao và quản trị

LIVE mặc định chưa mở bán. Chủ website phải xác minh đơn vị vận hành, giá, điều khoản và quyền phân phối; hiện chưa có thông tin xác minh cho YouTube, ChatGPT Plus, Valorant, Spotify, Netflix hoặc các chào bán khác. Server chỉ cho mở bán sản phẩm commerce có fingerprint trong `COMMERCE_APPROVED_PRODUCT_HASHES`; đổi nội dung chào bán hoặc phiên bản điều khoản làm mất phê duyệt cũ. Admin hiển thị trạng thái và fingerprint chỉ đọc, không có quyền tự gửi trường `approved` từ trình duyệt. Luồng đặt hộ/tài khoản cũ dùng `LEGACY_APPROVED_SALES_FINGERPRINT` cho toàn bộ bảng phí và phiên bản chính sách. Cả hai cấu hình mặc định rỗng; không dùng fingerprint fixture để duyệt kinh doanh thật.

`PAYMENT_SANDBOX=true` chỉ mở luồng thử với nhãn SANDBOX, giá/nội dung thử nghiệm và hình không thể chuyển tiền. Khi LIVE chưa duyệt, catalogue/cart/checkout/gia hạn/nhận thanh toán cho đơn chờ bị chặn; nghĩa vụ của các đơn đã thanh toán vẫn được phục vụ. Cấu hình fingerprint là chốt kỹ thuật sau khi có phê duyệt, không thay thế hồ sơ pháp lý hoặc quyền phân phối.

- Khách xem `/san-pham`, quản lý `/gio-hang`, theo dõi `/don-hang` và `/thue-bao`. Tạo đơn yêu cầu đăng nhập và đồng ý phiên bản chính sách/điều khoản hiện hành. Giá được tính lại ở server; giá, thời hạn và bảo hành được lưu theo từng dòng đơn.
- `/admin/commerce` quản lý sản phẩm, bật/tắt bán, kho, đơn, bàn giao thủ công, thuê bao, yêu cầu bảo hành/hoàn tiền, doanh thu và nhật ký thay đổi. Nhập mỗi đơn vị sản phẩm vào một dòng; nội dung kho được mã hóa AES-GCM và không xuất ra catalogue/API công khai. Với sản phẩm giao thủ công, mã kho là chỗ phục vụ; admin phải nhập nội dung bàn giao thực.
- Checkout giữ kho 30 phút trong transaction PostgreSQL và hỗ trợ `Idempotency-Key`. Hủy/hết hạn chỉ giải phóng hàng chưa giao. Giao dịch SePay chính xác chỉ ghi nhận một lần trên cả đơn cũ và commerce. Đơn đủ tiền giao tự động hoặc chờ admin tùy sản phẩm.
- Thuê bao bắt đầu khi giao hàng. Hủy gia hạn vẫn giữ kỳ đã mua; không tự động trừ tiền. Gia hạn là đơn thanh toán mới. Hệ thống quản lý quyền và kỳ hạn tại website; việc cấp/thu hồi quyền ở nhà cung cấp bên ngoài cần quy trình hoặc tích hợp tương ứng.
- Bảo hành thay thế từ kho mới trong thời hạn đã lưu. Hoàn tiền cần yêu cầu, phê duyệt và mã đối soát giao dịch ngoài hệ thống; website không tự chuyển tiền. Nội dung đã lộ không bao giờ được đưa bán lại. Chi tiết tại `/chinh-sach`.
- Với đơn đặt hộ vật lý đã thanh toán, Admin cập nhật chuẩn bị hàng → giao đơn vị vận chuyển → đã giao/hoàn về, kèm tên đơn vị và mã vận đơn. Khách xem lịch sử tại `/khach-hang`; phiên bản cập nhật ngăn hai tab ghi đè trạng thái. Khi đã bắt đầu vận chuyển, trạng thái kết thúc được cập nhật qua luồng vận chuyển để tồn voucher chỉ được tiêu thụ một lần. Hoàn về không tự hoàn tiền, đặt vận chuyển hoặc đồng bộ API hãng giao hàng.
- Với yêu cầu đặt hộ/tài khoản cũ, chủ sở hữu đăng nhập gửi đề nghị hỗ trợ tại `/khach-hang`; Admin xem xét ở trang chi tiết yêu cầu. Bảo hành chỉ áp dụng cho đơn đặt hộ đã mua tùy chọn bảo hành và đã hoàn tất, được xem xét thủ công; hệ thống không tự thêm thời hạn bảo hành cho dữ liệu lịch sử. Hoàn phí chỉ tính trong phí dịch vụ/tài khoản website đã thu, không gồm giá hàng trên Shopee. Duyệt hoàn và ghi nhận giao dịch hoàn thành công ở kênh bên ngoài là hai bước riêng; mã tham chiếu hoàn không được dùng lại giữa legacy và commerce. Website không thực hiện chuyển tiền.
- Duyệt hoặc ghi nhận hoàn phí yêu cầu cũ sẽ chặn cấp tài khoản/lượt gửi hàng mới. Khi đã ghi nhận hoàn phí, quyền xem credential đã cấp bị thu hồi. Hoàn đủ phí cho đơn chưa giao sẽ hủy đơn và chỉ giải phóng hàng chưa dùng thuộc chính đơn; credential đã được chuẩn bị để bàn giao bị loại khỏi kho bán lại. Đơn đã bắt đầu vận chuyển vẫn được cập nhật đã giao/hoàn về để kết thúc nghĩa vụ và giữ đúng tồn kho.
- Quyền xóa từ chối khi còn đơn, claim hoặc kỳ thuê bao đang xử lý; khi đủ điều kiện, xóa liên hệ/nội dung bàn giao và giữ số tiền/mã giao dịch phục vụ đối soát, ẩn danh người dùng.

Runtime PostgreSQL có khóa ngoại, unique/check constraints, ledger và transaction cho identity, đơn legacy/commerce, kho, thanh toán, hỗ trợ và quyền riêng tư. Công cụ SQLite được giữ để kiểm thử dữ liệu lịch sử offline, không phải runtime dự phòng. Kho voucher cũ chỉ được tự gắn reservation khi dữ liệu xác định được chủ sở hữu. Phần tổng giữ chỗ không khớp được cách ly, giữ nguyên số tồn và số giữ; đơn cũ liên quan bị chặn xác nhận thanh toán/hoàn tất cho đến khi đối soát. Đơn mới có reservation riêng và không thể sử dụng phần kho đang cách ly. Không sửa/xóa bản gốc để thử migration.

Tại `/admin/commerce`, mục đối chiếu migration liệt kê số giữ chỗ đang cách ly và các yêu cầu cũ có thể liên quan. Đối chiếu với sổ vận hành, chọn chính xác các yêu cầu còn cần giữ, ghi lý do rồi xác nhận. Các yêu cầu được chọn nhận reservation riêng; phần giữ không được gán sẽ được giải phóng trong cùng transaction. Hệ thống giữ nhật ký bất biến, từ chối gán sai/trùng/vượt số giữ và cho phép gửi lại đúng nội dung đã thành công mà không giải phóng lần hai. Không chọn đơn chỉ dựa vào thứ tự tạo hoặc thử xác nhận thanh toán để bỏ qua đối soát.

Kho tài khoản cũ dùng registry HMAC duy nhất xuyên hai gói và cả bàn giao thủ công. Một credential không thể được nhập hoặc giao lại cho đơn khác; dấu vết digest được giữ sau xóa dữ liệu riêng tư để ngăn bán lại credential cũ. Migration kiểm tra cả kho và ciphertext bàn giao lịch sử. Các nguồn trùng hoặc không khớp định danh bị cách ly, không tự chọn một dòng làm người thắng; lịch sử và quyền sở hữu đơn đã thanh toán được giữ để đối soát.

Tại `/admin`, mục **Tài khoản được cách ly** chỉ hiển thị mã nguồn, mã yêu cầu và lý do an toàn, không lộ credential hay digest và không có thao tác chọn người thắng/xóa dòng. Với các dòng giữ chỗ bị cách ly, Admin có thể bàn giao credential mới duy nhất cho chính yêu cầu đó; không bỏ các dòng giữ chỗ sạch hoặc lấy hàng của đơn khác. Nếu có định danh lịch sử không thể khôi phục, hệ thống chặn nhập/giao tài khoản, tạo yêu cầu account và xác nhận thanh toán account cho đến khi dữ liệu được đối soát. Giữ nguyên và sao lưu an toàn `SESSION_SECRET`; thiếu khóa hợp lệ làm migration rollback, còn khóa khác có thể khiến ciphertext cũ không giải mã được.

## Triển khai

Chạy sau reverse proxy HTTPS và PostgreSQL riêng qua kết nối TLS đã xác minh. Hiện bộ đếm chống lạm dụng còn trong RAM nên chỉ chạy một instance ứng dụng cho đến khi có limiter dùng chung; PostgreSQL pool không tự giải quyết giới hạn này. Health check GET /api/health trả 200 khi repository PostgreSQL đọc được và 503 khi DB/cấu hình không khả dụng.

Thiết lập `ADMIN_PASSWORD_SCRYPT`, `SESSION_SECRET`, nhóm biến `OTP_*`, `PRIVACY_CONTROLLER_NAME` và `PRIVACY_CONTACT_EMAIL` qua biến môi trường bí mật/cấu hình của hosting; không đưa `.env.local` lên Git. Cần điền tên cá nhân/đơn vị chịu trách nhiệm dữ liệu trước khi công khai. Cookie đăng nhập dùng `Secure` trong production, vì vậy cần HTTPS ở tên miền triển khai.

### Sao lưu PostgreSQL runtime

Chỉ tài khoản quản trị gốc được tạo/xác minh backup tại `/admin/backups`. Cài `pg_dump` và `pg_restore` tương thích phiên bản server, khai báo `PG_DUMP_PATH`, `PG_RESTORE_PATH` bằng đường dẫn tuyệt đối trong production và chọn `POSTGRES_BACKUP_DIR` riêng tư ngoài thư mục public. Không đưa mật khẩu/URL database vào đối số lệnh. Bản sao lưu custom-format đi cùng manifest và SHA-256, có lịch sử bất biến; chứa dữ liệu nhạy cảm nên cần mã hóa ổ lưu, quyền truy cập hẹp và bản sao tách máy.

```powershell
npm run backup:postgres -- create
npm run backup:postgres -- list
npm run backup:postgres -- verify <backup-id>
```

Phục hồi chỉ qua CLI. Người vận hành tạo một database mới trống, tách biệt database runtime, rồi đặt `RESTORE_DATABASE_URL` bằng kênh cấu hình bí mật. Dùng đúng `POSTGRES_SCHEMA` của backup và xác nhận tên database mới:

```powershell
npm run restore:postgres -- "E:\backups\<backup-id>.dump" thienstore_recovery
```

Công cụ từ chối database nguồn, database có dữ liệu hoặc client khác đang kết nối, manifest/checksum sai và migration không khớp. Không dùng `--clean`, không ghi đè database đang chạy. Kiểm tra round-trip và nghiệp vụ trên database phục hồi trước khi tự chuyển cấu hình ứng dụng; giữ nguyên `SESSION_SECRET` để giải mã dữ liệu đã bàn giao. Backup không chứa khóa môi trường, vì vậy phải lưu khóa riêng bằng hệ thống quản lý bí mật.

### Tiện ích SQLite lịch sử, chỉ dùng offline

Các lệnh dưới đây chỉ sao lưu dữ liệu SQLite cũ; chúng không sao lưu PostgreSQL runtime. Giữ riêng để phục hồi/đối chiếu dữ liệu cũ. Script xác minh integrity và khóa ngoại trước khi báo thành công:

```powershell
npm run backup:db -- "E:\backups\requests-2026-10-21.sqlite"
```

Lệnh dùng `DATA_DIR` từ biến môi trường hoặc `.env.local`, mặc định là `./data`. Cất bản sao trên ổ lưu trữ khác máy chủ và bảo vệ như dữ liệu khách hàng.

Khôi phục luôn tạo `requests.sqlite` trong thư mục đích mới hoặc rỗng; từ chối thư mục có sẵn nội dung, DB hoặc sidecar WAL/SHM/journal. Không tự xóa các file này vì WAL cũ có thể làm sai dữ liệu sau phục hồi ngay cả khi integrity check vẫn thành công. Backup cũng từ chối tên đích có sidecar cũ. Ví dụ:

```powershell
npm run restore:db -- "E:\backups\requests-2026-10-21.sqlite" "E:\restore\shopee-data"
```

Thử khôi phục định kỳ vào thư mục riêng và kiểm tra dữ liệu bằng công cụ SQLite offline. Đặt DATA_DIR không chuyển ứng dụng hiện tại sang SQLite: runtime chỉ dùng PostgreSQL. Giữ nguyên SESSION_SECRET của dữ liệu lịch sử để kiểm tra nội dung mã hóa; việc nhập dữ liệu thật sang PostgreSQL cần quy trình đối soát riêng.

API đọc JSON có giới hạn dung lượng theo luồng. Giới hạn gửi form (30 lần/phút), đăng nhập quản trị (5 lần/phút), đăng nhập/đăng ký khách (10 lần/phút), tra cứu (20 lần/phút) và nhận yêu cầu cũ (20 lần/phút) áp dụng trong từng tiến trình. Mặc định `TRUST_PROXY_HEADERS=false`: không tin `X-Forwarded-For` do client gửi, các request chưa xác thực dùng bucket chung để không thể đổi header nhằm bỏ qua giới hạn. Chỉ bật `TRUST_PROXY_HEADERS=true` khi ứng dụng nằm sau reverse proxy tin cậy, chặn truy cập trực tiếp vào cổng Node và proxy luôn xóa/ghi đè `X-Forwarded-For` bằng IP kết nối thực tế. Khi đó giới hạn được tách theo IP khách. Đăng nhập còn có giới hạn riêng theo hash tên tài khoản/email/số điện thoại, không thể bỏ qua chỉ bằng đổi IP. Bộ đếm trong RAM không đồng bộ giữa nhiều tiến trình, nên hiện triển khai một tiến trình Node. Nếu cần nhiều instance, cần thêm kho rate-limit dùng chung và kiểm thử khả năng chịu tải của PostgreSQL/pool trước khi mở rộng; database runtime hiện đã là PostgreSQL.

Quyền xóa dữ liệu được admin xử lý thủ công; hiện chưa có job tự xóa theo lịch. Đánh giá thời hạn lưu cuối cùng theo nghĩa vụ giao dịch/bảo hành trước khi vận hành thật.

## Cấu trúc thư mục

- `app/(storefront)/`: các trang khách hàng; route group này không làm đổi URL.
- `app/(admin)/admin/`: trang quản trị; `app/(api)/api/`: các API route, đều giữ nguyên URL.
- `app/_components/account/`: tra cứu và nhận tài khoản; `auth/`: đăng nhập, đăng ký và đăng xuất.
- `app/_components/orders/`: form đặt hàng; `privacy/`: biểu mẫu quyền riêng tư; `layout/`: header và footer.
- `app/_styles/`: CSS dùng chung của ứng dụng.
- `lib/auth/`: phiên đăng nhập và OTP email; `orders/`: yêu cầu, registry credential, giao tài khoản/vận chuyển, hỗ trợ/hoàn phí và thanh toán.
- lib/storage/: PostgreSQL runtime/pool/migrations/repositories; db.ts và sqlite-backup.ts là tiện ích lịch sử offline. commerce/: sản phẩm, kho, đơn, kỳ thuê bao, claims/hoàn tiền; support/: ticket; privacy/: quyền dữ liệu; shared/: HTTP, logging và giới hạn yêu cầu.
- `tests/{auth,commerce,orders,privacy,security,storage,shared}/`: kiểm thử theo miền chức năng; `scripts/qa/`: fixture nghiệm thu cô lập; `docs/qa/`: bằng chứng chạy.

## Cập nhật nội dung

Văn bản và nhãn dịch vụ nằm trong `app/(storefront)/page.tsx`. Các lựa chọn voucher và quy tắc tính tiền công nằm trong `lib/orders/requests.ts`; thông tin nhận tiền nằm trong `lib/orders/payment.ts`. Hãy cập nhật thông tin nhận tiền và kiểm thử QR trước khi dùng tài khoản ngân hàng khác.

## Thanh toán SePay

Website tạo một mã chuyển khoản riêng cho từng yêu cầu và QR VietQR có thể quét bằng ứng dụng ngân hàng. Khi dùng SePay, tạo webhook public trỏ tới `/api/webhooks/sepay`, chọn sự kiện tiền vào, bộ lọc tiền tố `DATHO` và xác thực HMAC-SHA256. Đặt `SEPAY_WEBHOOK_SECRET` cùng thông tin tài khoản nhận tiền trong biến môi trường của máy chủ; không gửi secret qua chat hoặc commit vào Git.

Webhook chỉ xác nhận khi chữ ký, timestamp, tài khoản nhận, mã đơn duy nhất, loại giao dịch và số tiền đều hợp lệ. `id` giao dịch được khóa duy nhất cho cả đơn cũ và commerce; retry không giao hàng lần hai. Nội dung biên nhận lưu tối thiểu mã giao dịch, mã đơn, số tiền và SHA-256 của body đã xác minh. Kiểm thử local dùng runner mô phỏng ở trên; chỉ nghiệm thu provider thật trên staging HTTPS được phép. Kho tài khoản cũ có quản lý chỉ nhận yêu cầu khi đủ hàng giữ chỗ hợp lệ và giao tự động sau xác nhận tiền; gói chưa dùng kho quản lý cần Admin bàn giao thủ công sau thanh toán. Website không nhận hoặc lưu cookie phiên Shopee.

Quy tắc định dạng và độ dài khóa áp dụng tại cả preflight lẫn endpoint webhook, kể cả với đơn đang chờ khi cấu hình nhận callback bị thay đổi. Cấu hình HMAC không hợp lệ luôn bị từ chối, không hạ xuống API Key. Kiểm thử SMTP có thêm trường hợp bắt buộc STARTTLS nhưng máy chủ thử không hỗ trợ: ứng dụng dừng trước khi gửi thông tin xác thực hoặc nội dung OTP. Đây là kiểm tra cục bộ, chưa chứng minh gửi email hoặc callback qua provider staging.
