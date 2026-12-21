# Cài đặt bằng Docker Compose

Ảnh GHCR theo tag `vX.Y.Z` được tạo từ GitHub Actions. Kho này công khai, nên gói GHCR có thể công khai theo cấu hình quyền gói của GitHub; kiểm tra quyền gói trước khi dùng dữ liệu riêng. Không đưa khóa vào Git.

## Chạy trên máy chủ

1. Cài Docker Engine và Docker Compose plugin. Sao chép `compose.yaml` và `.dev.vars.compose.example` vào thư mục riêng; đổi tên bản mẫu thành `.dev.vars` và giới hạn quyền đọc (`chmod 600 .dev.vars`).
2. Chọn tag đã kiểm và đặt `OPENSEO_IMAGE=ghcr.io/tranminh1236/seo-multisite:vX.Y.Z` trong `.env` cùng thư mục. Mẫu chỉ mở cổng trên `127.0.0.1:8787`; đặt reverse proxy HTTPS trước dịch vụ nếu cần truy cập từ xa.
3. Chạy một lệnh: `docker compose up -d --pull always`. Kiểm tra `docker compose ps` và `curl -f http://127.0.0.1:8787/api/status`.

Volume `openseo_data` chứa D1 local. Khởi động lại hoặc recreate container giữ nguyên volume. Lệnh khởi động áp dụng `schema.sql` dạng `CREATE IF NOT EXISTS`; trước khi nâng phiên bản, sao lưu volume và kiểm tra thay đổi schema. Không dùng `docker compose down -v` nếu cần giữ dữ liệu.

## Rollback

Sửa `OPENSEO_IMAGE` về tag cũ trong `.env`, rồi chạy `docker compose up -d --pull always`. Nếu phiên bản mới đã thay đổi schema không tương thích, dừng dịch vụ và khôi phục bản sao volume trước khi chạy bản cũ. Không sửa hoặc chuyển tag cũ sang SHA khác.

## Giới hạn cấu hình

Mẫu mặc định không cho đăng thật. Đăng theo lịch cho WordPress local yêu cầu cấu hình site và `ENABLE_LOCAL_PUBLISH=true`; chỉ bật sau khi kiểm thử với site giả lập. Tính năng hàng đợi Clawnify và các khóa bên ngoài cần được cấu hình riêng; Compose không tự tạo hàng đợi đó. D1 local qua Wrangler thích hợp một container và một volume, không phải dịch vụ D1 phân tán.
