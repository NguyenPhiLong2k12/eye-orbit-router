<div align="center">

<img src="assets/eye-orbit-hero.svg" alt="EYE Orbit — giao việc một lần, đúng AI tự hoàn thành" width="100%" />

### Một yêu cầu. Đúng AI. Làm đến cùng.

**EYE Orbit** là ứng dụng desktop điều phối Claude, ChatGPT/Codex và Gemini cho công việc thật trên máy tính của bạn.

<a href="../../releases/latest"><img alt="macOS Apple Silicon · DMG" src="https://img.shields.io/badge/T%E1%BA%A3i%20cho-macOS%20%C2%B7%20.dmg-142D3B?style=for-the-badge&logo=apple&logoColor=white" /></a>
<a href="../../releases/latest"><img alt="Windows x64 · EXE" src="https://img.shields.io/badge/T%E1%BA%A3i%20cho-Windows%20%C2%B7%20.exe-173A4A?style=for-the-badge&logo=windows&logoColor=white" /></a>
<a href="https://github.com/NguyenPhiLong2k12/eye-orbit-router"><img alt="Mã nguồn công khai trên GitHub" src="https://img.shields.io/badge/M%C3%A3%20ngu%E1%BB%93n-GitHub%20public-315C8C?style=for-the-badge&logo=github&logoColor=white" /></a>
<a href="../../releases/download/v0.1.0/eye-orbit-router-intro-vi.mp4"><img alt="Xem video giới thiệu 28 giây" src="https://img.shields.io/badge/Xem%20video-28%20gi%C3%A2y-3D78B8?style=for-the-badge&logo=youtube&logoColor=white" /></a>

<br />
**[Xem bản phát hành mới nhất và tải bộ cài](../../releases/latest)**

<br /><br />
<a href="../../releases/download/v0.1.0/eye-orbit-router-intro-vi.mp4"><img src="assets/eye-orbit-video-cover.png" alt="Xem video giới thiệu EYE Orbit" width="230" /></a>
<br />
**[Xem video](../../releases/download/v0.1.0/eye-orbit-router-intro-vi.mp4)** · **[Mã nguồn EYE Orbit trên GitHub](https://github.com/NguyenPhiLong2k12/eye-orbit-router)**

</div>

---

## Không cần chọn model. Chỉ cần nói việc cần làm.

EYE Orbit phân loại yêu cầu, chọn provider phù hợp và ưu tiên công cụ có thể trực tiếp hoàn thành công việc. Khi AI cần làm việc với dự án, gửi kèm thư mục hoặc tệp để có đúng ngữ cảnh.

| Việc cần làm | AI ưu tiên |
|:--|:--|
| Code khó, nhiều logic liên kết | Claude Code → Claude API |
| Code thường, phân tích và tóm tắt dự án | Codex CLI → OpenAI API |
| Thiết kế giao diện, hỏi đáp và yêu cầu khác | Gemini CLI → Gemini API |
| Phân loại, chia nhỏ việc | Groq nếu đã kết nối; nếu không, bộ phân loại cục bộ |

Khi tài khoản chạm hạn mức, router thử provider và profile còn dùng được. Nếu không còn lựa chọn khả dụng, khung chat báo rõ.

## Làm việc trực tiếp trên máy

- Kết nối CLI AI hoặc API key trong **Accounts**; router thử công cụ local trước, API sau.
- Bật **Full access** trong **Device Access** để AI chạy lệnh và tạo, sửa, xóa tệp trong phạm vi tài khoản máy Mac hoặc Windows.
- Chọn thư mục dự án để gửi nội dung làm ngữ cảnh và đặt working directory. Thư mục đã chọn không giới hạn quyền của AI.
- Thông tin API key được mã hóa và giữ riêng trên thiết bị. Không có AI Browser.

## Bắt đầu trong vài phút

1. Tải `.dmg` cho Mac Apple Silicon hoặc `.exe` cho Windows ở mục **Latest release**.
2. Mở EYE Orbit, đăng nhập Google và chọn profile dùng cho cuộc trò chuyện.
3. Trong **Accounts**, kết nối Codex, Claude Code, Gemini CLI hoặc thêm API key.
4. Bật **Full access** trong **Device Access** nếu muốn AI tự chạy lệnh và sửa tệp. Chọn thư mục dự án rồi gửi yêu cầu.

> Google dùng để quản lý profile và đồng bộ workspace. Mỗi dịch vụ AI vẫn cần được kết nối riêng trong **Accounts**.

## Chạy từ mã nguồn

Cần Node.js 22 và npm. Tạo `.env.local` từ `.env.example`, điền Google Desktop Client ID và URL Cloudflare Worker, rồi chạy:

```sh
npm install
npm run desktop:dev
```

Đóng gói thủ công:

```sh
npm run package:mac:arm64
npm run package:win
```

Các tag release `v*` tự build `.dmg` và `.exe` trên GitHub Actions rồi đính chúng vào GitHub Release. Cần đặt repository variable `VITE_CLOUDFLARE_API_URL` trước khi build release.

Google Client Secret chỉ đặt ở Cloudflare Worker, không đóng vào ứng dụng. Không commit `.env.local`, API key hay credential.

## Công nghệ

Electron · React · Vite · Cloudflare Workers/D1 · macOS Accessibility · Windows UI Automation

<div align="center">

**EYE Orbit — để AI phù hợp tự làm phần việc của mình.**

[Tải cho macOS](../../releases/latest) · [Tải cho Windows](../../releases/latest) · [Xem mã nguồn](.)

</div>
