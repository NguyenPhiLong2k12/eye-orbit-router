<div align="center">

# EYE Orbit

### Giao việc một lần. EYE Orbit chọn đúng AI.

Ứng dụng desktop điều phối Claude, ChatGPT/Codex và Gemini — tự phân loại yêu cầu, gửi kèm ngữ cảnh dự án, rồi chuyển provider khi chạm hạn mức.

**Windows · macOS Apple Silicon · không cần tự chọn model**

</div>

## ⬇️ Tải ứng dụng

| macOS Apple Silicon | Windows 10/11 x64 |
|:--|:--|
| **[Tải bộ cài `.dmg`](../../releases/latest)** | **[Tải bộ cài `.exe`](../../releases/latest)** |

Mở trang **Latest release**, chọn đúng bộ cài trong mục **Assets**. Mỗi bản phát hành gồm `.dmg` cho Mac chip Apple và `.exe` cho Windows.

## EYE Orbit làm gì?

- **Tự chọn AI theo việc:** Claude ưu tiên cho code khó; ChatGPT/Codex cho code thường và tóm tắt; Gemini cho giao diện, hỏi đáp và yêu cầu khác.
- **Tự chuyển khi cần:** thử các profile đã chọn và chuyển provider khi gặp quota hoặc lỗi kết nối.
- **Làm việc cùng dự án:** đính kèm tệp và thư mục; công cụ chạy trên máy có thể đọc/sửa trong thư mục bạn cấp quyền. API từ xa nhận nội dung tệp được chọn, không truy cập trực tiếp ổ đĩa.
- **Dùng công cụ sẵn có:** ưu tiên ứng dụng desktop và CLI đã đăng nhập; API key là phương án dự phòng. Không có AI Browser.
- **Giữ thông tin đăng nhập an toàn:** key lưu trong kho bảo mật của macOS/Windows; quyền thư mục được cấp rõ ràng trên thiết bị.

## Bắt đầu nhanh

1. Tải bộ cài phù hợp ở mục trên và cài EYE Orbit.
2. Đăng nhập Google, thêm các profile muốn dùng rồi chọn profile cho phiên chat.
3. Trong **Accounts**, kết nối Codex/Claude/Gemini CLI hoặc thêm API key tương ứng.
4. Chọn thư mục dự án nếu muốn AI local đọc và sửa mã nguồn. Gửi yêu cầu; EYE Orbit tự phân loại và định tuyến.

> Tài khoản Google chỉ dùng để quản lý profile và đồng bộ workspace. Mỗi dịch vụ AI cần được kết nối riêng trong Accounts.

## Định tuyến mặc định

| Loại yêu cầu | Ưu tiên |
|:--|:--|
| Code khó, logic liên kết cao | Claude Code → Claude API |
| Code thường, tóm tắt dự án | Codex Desktop/CLI → OpenAI API |
| Thiết kế, câu hỏi đơn giản, yêu cầu khác | Gemini CLI/API |
| Phân loại và chia bước | Groq API nếu đã kết nối, nếu không dùng bộ phân loại cục bộ |

Model và effort được chọn tự động. Khi các tài khoản cùng loại hết quota, router thử provider còn khả dụng; nếu tất cả đều hết quota, khung chat báo rõ.

## Chạy từ mã nguồn

Cần Node.js và npm. Tạo `.env.local` từ `.env.example`, cấu hình Google Desktop Client ID và URL Cloudflare Worker, sau đó:

```sh
npm install
npm run desktop:dev
```

Google Client Secret chỉ dùng ở phía Cloudflare Worker, không đóng vào ứng dụng desktop. Không commit `.env.local`, API key hoặc credential.

### Đóng gói thủ công

```sh
npm run package:mac:arm64
npm run package:win
```

Các release tag `v*` tự build bộ cài macOS và Windows trên GitHub Actions, sau đó đính `.dmg` và `.exe` vào GitHub Release.

## Công nghệ

Electron · React · Vite · Cloudflare Workers/D1 · Accessibility API (macOS) · Windows UI Automation.
