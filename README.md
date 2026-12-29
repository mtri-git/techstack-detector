# Techstack Detector

Extension Chrome nhỏ: bấm icon để xem trang đang mở được xây bằng gì, kèm bằng chứng cho từng công nghệ. So với hơn 7.700 mẫu.

## Cài

1. Tải code về: `git clone https://github.com/mtri-git/techstack-detector.git`
2. Mở `chrome://extensions`, bật **Developer mode**.
3. Bấm **Load unpacked**, chọn thư mục vừa tải.
4. Mở một website rồi bấm icon của extension.

Không cần build. Sửa code xong thì bấm nút reload của extension trong `chrome://extensions`.

## Đọc những dấu vết nào

Biến JS, DOM, meta, HTML gốc và HTML sau khi chạy JS, nội dung file JS/CSS, URL tài nguyên, response header, cookie (kể cả `HttpOnly`), `robots.txt`.

Công tắc **Tra thêm DNS và đường dẫn** (mặc định tắt) đọc thêm bản ghi DNS và thử vài đường dẫn như `/magento_version`. Khi bật, tên miền đang xem được gửi tới `dns.google`.

Phần **Chưa chắc** ở cuối là dấu vết yếu, ví dụ chỉ thấy một chuỗi trong mã JS. Bấm vào một công nghệ để xem bằng chứng.

## Quyền

Cần quyền đọc mọi trang (`<all_urls>`) và `cookies` để đọc file JS/CSS ở CDN và cookie `HttpOnly`. Extension chỉ chạy khi bạn bấm icon. Nó tải lại trang đang mở cùng các file JS/CSS của trang; ngoài ô DNS ở trên, không gửi kết quả đi đâu.

## Giới hạn

- Backend, database không để lại dấu vết ở phía trình duyệt thì không thấy được. Một số mục (vd. MySQL từ WordPress) là suy ra, có ghi rõ trong bằng chứng.
- Thư viện đóng gói chung (Zustand, Redux, Zod…) chỉ thấy được nếu nằm trong phần mã đã tải. Phần tải muộn thì phải mở đúng trang dùng nó.
- Extension Chrome không đọc được chứng chỉ TLS, nên bỏ qua 6 mẫu nhà cấp chứng chỉ.
- Chỉ xét trang đang mở, không quét các trang khác của site và không đọc bên trong iframe.

## Code

- `src/popup.js`, `src/popup.css`: giao diện, viết bằng Preact + htm nên không cần build. `src/sections.js`: gom nhóm.
- `src/scan.js`: điều phối một lần quét.
- `src/collect.js`: thu dấu vết trong trang. `src/gather.js`: tải file, robots.txt, DNS.
- `src/engine.js`: chỉ mục ngược (dấu hiệu → công nghệ), so từng lô dấu vết, rồi suy luận. Chạy trong `src/worker.js`.
- `src/matcher.js`: dò nhiều chuỗi trong một lượt. `src/pattern.js`: cú pháp mẫu và phiên bản.
- `src/data/`: bộ mẫu cộng đồng và logo. Cập nhật bằng `npm run update-data` (tải khoảng 30 MB, cần Chrome để thu nhỏ logo lớn).
- `src/rules.js`: mẫu tự viết, thêm công nghệ mới ở đây. Logo đi kèm nằm trong `src/logos/`.

Test: `npm test`

## Giấy phép

GPL-3.0, xem `LICENSE`. Bộ mẫu lấy từ [enthec/webappanalyzer](https://github.com/enthec/webappanalyzer), giấy phép GPL-3.0 (`src/data/LICENSE`). Logo là nhãn hiệu của chủ sở hữu tương ứng; một phần lấy từ Simple Icons (CC0). Preact (MIT) và htm (Apache-2.0) nằm trong `src/vendor/`.
