# Task: Ticket pricing

Nguồn nghiệp vụ: `docs/ticket_pricing.md` (01/12/2026).
Trạng thái tổng thể: **Đã triển khai và kiểm chứng ở môi trường phát triển; chưa sẵn sàng rollout production.**

## TP-00 — Khảo sát và chốt cách triển khai

- [x] Đối chiếu flow catalog, ghế, booking, promotion và schema SQL Server hiện tại.
- [x] Chọn thay đổi bổ sung tương thích: giữ `showtimes.base_ticket_price` làm fallback tường minh, không dùng giá từ ghế vật lý.
- [x] Chốt mặc định phát triển cho couple pair, override, snapshot và một promotion mỗi booking; xem `PLAN.md`.

## TP-01 — Engine giá và dữ liệu

- [x] Tính giá theo phạm vi, độ cụ thể, hiệu lực và priority; báo lỗi khi cấu hình hòa không phân giải được.
- [x] Hỗ trợ phụ thu cấu hình, hai loại override có semantics rõ và validation giá.
- [x] Thống nhất toàn bộ schema rule, surcharge, override, metadata loại suất, snapshot và các thay đổi DB trước đó vào `SQL/MarumoDB.sql` / `SQL/MarumoDB_insert.sql` và dọn `SQL/migrations/`; không thêm giá minh họa làm giá production.
- [x] Kiểm chứng nâng cấp trên `MarumoDB`, khởi tạo DB sạch từ `SQL/MarumoDB.sql` + `SQL/MarumoDB_insert.sql`, dữ liệu booking cũ và snapshot bất biến trên DB kiểm thử cô lập.

## TP-02 — Quote và booking

- [x] Backend tạo quote từ showtime/seat IDs, điều kiện promotion và dữ liệu hiện hành; không nhận giá do client quyết định.
- [x] Booking tính lại quote trong transaction, khóa và xác thực ghế, từ chối quote cũ để khách xác nhận giá mới.
- [x] Xử lý nhóm ghế đôi thành một đơn vị tính; kiểm tra quan hệ wheelchair/companion đã cấu hình.
- [x] Lưu breakdown và tham chiếu quy tắc trong snapshot cùng booking; không sửa snapshot khi bảng giá thay đổi.
- [x] Giữ tương thích promotion hiện có và cấu hình điều kiện theo loại suất/ghế.
- [x] Unit/regression: 33/33 đạt; integration SQL: 9/9 đạt trên DB test cô lập.

## TP-03 — Admin và giao diện khách

- [x] Admin có màn hình rule/surcharge, override kèm lý do, preview, audit history và promotion policy có phân quyền.
- [x] Khách xem breakdown và cần chủ động xác nhận lại khi giá đổi sau quote.
- [x] Build `marumo_web` và `marumo_admin` thành công.
- [x] UI smoke test đã thao tác các tab Admin và CRUD rule/override; UI khách đã kiểm tra breakdown, quote cũ và trạng thái yêu cầu xác nhận lại.
- [x] Chạy lại preview từ Admin đến response có giá trên API mới (`/admin/pricing/showtimes/:showtimeId/seats` + `/admin/pricing/preview`, xác nhận breakdown hiển thị đúng mã ghế và tổng tiền).
- [x] Điều tra React warning về key trùng ở danh sách audit history (`PRICING_UPDATE`, cùng actor/thời điểm); bảo đảm mỗi row có key ổn định và duy nhất (bổ sung `audit_log_id` cho `readActivities` trên Dashboard và giữ `row.id` trên tab Lịch sử; xác nhận 0 cảnh báo console khi có hai `PRICING_UPDATE` cùng giây).
- [x] Sửa dòng F&B trong tóm tắt checkout để hiển thị cùng subtotal do quote server trả về (`totals.fnbSubtotal` / `pendingBooking.fnbOrder.totalAmount`), đã kiểm chứng trên browser khi giá combo trên server khác catalog đã tải.

## TP-04 — Điều kiện trước production

- [ ] Chủ dự án xác nhận các quyết định thương mại ở mục 15 của `ticket_pricing.md`: chính sách cặp, wheelchair/companion, loại vé, IMAX, cách phối hợp promotion và thời điểm chốt giá.
- [ ] Duyệt và nhập bảng giá/phụ thu/override thật; không dùng giá minh họa trong ticket.
- [ ] Rà soát bản sao lưu, dữ liệu, thời gian bảo trì và runbook; áp cập nhật schema vào đúng DB production theo quy trình phát hành đã duyệt.
- [ ] Chạy lại integration test và smoke test trên môi trường production sau nâng cấp; xác nhận kế hoạch khôi phục theo quy trình vận hành.
- [ ] Chỉ phát hành sau khi schema, chính sách và cấu hình giá thật đã được duyệt.

## Ghi chú kiểm chứng

- Integration test cần `TICKET_PRICING_TEST_DATABASE` trỏ tới DB `MarumoPricing...Test_` cô lập; không chạy lên DB production.
- DB `MarumoDB` phát triển đã được nâng cấp đủ schema thống nhất (theo yêu cầu không backup); `SQL/migrations/` đã được xóa sau khi thống nhất vào `SQL/MarumoDB.sql`.
- Cả hai bản build có cảnh báo chunk JavaScript lớn hơn 500 kB; build vẫn hoàn tất thành công.
