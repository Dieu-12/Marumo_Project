# Plan: Ticket pricing

Trạng thái: **Đã triển khai cho môi trường phát triển; còn các cổng nghiệp vụ và phát hành trước production.**
Nguồn yêu cầu: `docs/ticket_pricing.md` (01/12/2026).
Task checklist: [`TASKS.md`](TASKS.md).

## Mục tiêu

Tính giá ở backend từ cấu hình có hiệu lực, cho khách thấy breakdown trước khi đặt vé, phát hiện thay đổi giữa quote và booking, và giữ snapshot giải thích được cho booking cũ. Quản trị viên được phân quyền cấu hình bảng giá, phụ thu, override theo suất chiếu và điều kiện promotion.

## Phạm vi triển khai

- Bộ tính giá không phụ thuộc UI: chọn rule theo phạm vi/độ cụ thể, priority, thời hạn; từ chối cấu hình xung đột.
- Giá cơ bản lấy từ rule phù hợp nhất. `showtimes.base_ticket_price` còn là fallback tường minh để tương thích dữ liệu cũ; không lấy giá từ ghế vật lý.
- Phụ thu theo loại ghế/vị trí; override theo suất chiếu chọn rõ chế độ thay thế giá cơ bản hoặc cộng điều chỉnh.
- Quote backend, xác nhận lại quote trong transaction tạo booking, khóa ghế và lưu snapshot breakdown/audit.
- Nhóm ghế đôi, vị trí wheelchair/companion và promotion dùng policy có cấu hình; frontend chỉ gửi lựa chọn/IDs, không quyết định tiền.
- Màn hình Admin cho cấu hình, preview và audit; giao diện khách hiển thị breakdown và yêu cầu thao tác xác nhận lại khi giá đổi.
- Schema SQL Server và dữ liệu nền đã thống nhất trực tiếp vào `SQL/MarumoDB.sql` và `SQL/MarumoDB_insert.sql`; `SQL/migrations/` đã được dọn dẹp theo yêu cầu.

## Quyết định phát triển hiện có

| Chủ đề | Mặc định triển khai | Cần xác nhận trước production |
| --- | --- | --- |
| Giá cơ bản | Rule khớp nhất thay giá fallback; fallback chỉ dùng khi không có rule phù hợp | Giá fallback có được giữ khi không có rule hay mọi suất phải có rule |
| Override | `REPLACE_BASE_PRICE` hoặc `ADD_ADJUSTMENT` được chọn tường minh | Semantics cụ thể cho từng cấu hình vận hành |
| Ghế đôi | Chọn đủ nhóm; `PAIR_TOTAL` tính một khoản cho cặp | Có cho phép bán từng vị trí và có dùng `PER_PERSON` không |
| Wheelchair/companion | Giá và liên kết có thể cấu hình; không tự mặc định miễn phí | Chính sách giá và điều kiện bắt buộc đi cùng |
| Loại vé | Chưa triển khai phân loại người lớn/trẻ em/thành viên | Có thuộc phạm vi phát hành đầu tiên không |
| Promotion | Một mã mỗi booking theo luồng sẵn có; điều kiện loại suất/ghế cấu hình | Thứ tự phối hợp và giới hạn cộng dồn |
| Thời điểm snapshot | Tại lúc tạo booking theo trạng thái luồng hiện tại; không tính lại booking cũ | Xác nhận phù hợp quy trình nghiệp vụ trước khi vận hành |
| IMAX/định dạng | Rule có thể giới hạn định dạng; tránh cộng trùng giá nền và phụ thu | Chọn giá nền riêng hay phụ thu định dạng cho từng cấu hình |

Các mức tiền trong ticket chỉ là dữ liệu minh họa. Không nạp chúng thành giá thật.

## Mapping yêu cầu sang code

| Phần | Thành phần |
| --- | --- |
| Engine/quote | `marumo_backend/src/services/ticketPricing.js`, `marumo_backend/src/repositories/ticketPricingRepository.js` |
| Tạo booking, khóa ghế, snapshot | `marumo_backend/src/repositories/bookingRepository.js`, `marumo_backend/src/controllers/bookingController.js`, `marumo_backend/src/services/bookingService.js` |
| API quản trị pricing | `marumo_backend/src/repositories/adminPricingRepository.js`, `marumo_backend/src/controllers/adminPricingController.js`, `marumo_backend/src/routes/adminPricingRoutes.js` |
| Customer quote và hiển thị | `marumo_web/src/pages/BookingPage.jsx`, `marumo_web/src/utils/bookingApi.js`, `marumo_web/src/utils/seatStore.js`, `marumo_web/src/components/SeatMap.jsx` |
| Admin UI | `marumo_admin/src/pages/Pricing/PricingPage.jsx`, `marumo_admin/src/utils/pricingApi.js` |
| Schema | `SQL/MarumoDB.sql`, `SQL/MarumoDB_insert.sql` |

## Tiến độ và kiểm chứng

- **Khảo sát/thiết kế:** hoàn tất; cấu trúc pricing mới bổ sung vào schema và repository hiện có.
- **Backend/schema:** triển khai xong; các thay đổi schema trước đây trong `SQL/migrations/` đã được gộp thống nhất vào `SQL/MarumoDB.sql` và `SQL/MarumoDB_insert.sql`, kiểm chứng khởi tạo sạch trên DB kiểm thử cô lập (`MarumoPricingUnifiedTest_20261201`, 9/9 integration test đạt), sau đó đã xóa `SQL/migrations/`. Bổ sung endpoint `GET /admin/pricing/showtimes/:showtimeId/seats` cho preview quản trị (không phụ thuộc proxy `/catalog` hay điều kiện mở bán public) và bổ sung `audit_log_id` (`id`) cho hoạt động dashboard (`readActivities`).
- **Admin/customer:** hoàn tất các mục dev/UI. Dòng F&B ở tóm tắt checkout dùng subtotal từ server quote; Admin preview chọn ghế và tính giá qua endpoint admin mới; cảnh báo React trùng key ở danh sách hoạt động dashboard (`PRICING_UPDATE`, cùng actor/giây) đã được xử lý bằng `audit_log_id`; `SWEETBOX` và các mã lỗi cặp/ghế tiếp cận được ánh xạ đồng bộ ở backend/frontend.
- **Test:** 33 unit/regression và 9 integration SQL đạt. Integration test phải trỏ tới DB cô lập có tiền tố `MarumoPricing...Test_`.
- **Build:** `marumo_web` (`tsc --noEmit`, `vite build`) và `marumo_admin` (lint bundle, `vite build`) đều thành công; cả hai báo cảnh báo chunk JS vượt 500 kB.
- **Database ứng dụng:** DB `MarumoDB` đã được nâng cấp đủ schema thống nhất theo yêu cầu không backup (khắc phục lỗi HTTP 500 `Invalid column name 'screening_type_code'` trên endpoint catalog/movie detail). DB production chưa áp dụng.
- **Còn mở:** xác nhận chính sách nghiệp vụ và giá thật (TP-04); hoàn tất kế hoạch phát hành theo môi trường.

## Trình tự hoàn tất

1. ~~Sửa/kiểm chứng các mục UI còn mở: dòng F&B dùng subtotal từ server quote; chạy lại preview Admin với API mới; bảo đảm audit history / dashboard activity row có key duy nhất.~~ (Đã hoàn tất và kiểm chứng trên browser trong phiên.)
2. ~~Nâng cấp `MarumoDB` phát triển, thống nhất schema vào `SQL/MarumoDB.sql` / `SQL/MarumoDB_insert.sql` và dọn `SQL/migrations/`.~~ (Đã hoàn tất và kiểm chứng trên DB sạch.)
3. Chủ dự án chốt các chính sách trong bảng quyết định và mục 15 của ticket.
4. Chuẩn bị cấu hình giá thật đã duyệt; kiểm tra dữ liệu hiện hành và kế hoạch khôi phục cho đúng môi trường production.
5. Triển khai cập nhật schema vào môi trường production khi phát hành; xác minh schema và dữ liệu snapshot cũ.
6. Chạy unit/integration, kiểm thử API và thao tác luồng khách/Admin trên môi trường đích.
7. Chỉ đánh dấu production-ready sau khi policy, giá cấu hình, schema và kiểm thử release đều đạt.

## Tiêu chí nghiệm thu

- Backend tự tính giá và từ chối ghế/quote không hợp lệ hoặc giá đã thay đổi.
- Không có hard-code giá ví dụ trong runtime; không áp phụ thu hai lần.
- Ghế đôi/accessible tuân thủ quan hệ đã cấu hình; snapshot booking cũ không đổi.
- Admin chỉ cho người có quyền thay đổi rule và ghi audit đủ tác nhân/lý do.
- Khách đọc được breakdown và phải tự xác nhận quote mới.
- Schema thống nhất `SQL/MarumoDB.sql` được kiểm chứng tạo DB sạch và đạt test; build và test liên quan đạt.
- Production chỉ bật sau khi xác nhận chính sách và nhập cấu hình giá thật.
