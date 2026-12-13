# Video giới thiệu EYE Orbit

Video dọc 9:16, 28 giây, dựng bằng Remotion. Timeline 30 fps bám nhịp nhạc 120 BPM. Nhạc nền là bản instrumental điện tử gốc được tạo bằng oscillator/noise trong `scripts/generate-audio.mjs`, không dùng vocal hay bản thu thương mại.

## Dựng lại

```sh
npm install
npm run audio
npm run render
```

Video xuất ra `out/eye-orbit-router-intro-vi.mp4`. Composition chính nằm trong `src/Composition.tsx`. Poster và MP4 đã xuất được lưu trong thư mục `assets/` ở project root.
