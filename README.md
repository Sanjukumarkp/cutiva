# Cutiva — AI Video Editor for UGC & Short-Form Creators

Cutiva is a talking-head AI video editor built with **Next.js 16**, **TypeScript**, **FFmpeg / libass**, and pluggable AI adapters. Designed for UGC creators, short-form videos, and affiliate clips.

[![Deploy to Render](https://render.com/images/deploy-to-render-button.svg)](https://render.com/deploy?repo=https://github.com/Sanjukumarkp/cutiva)

## Features
- **Auto-cut & dead-space removal:** FFmpeg `silencedetect` + padding sliders, filler & retake phrase detection, soft-cut reversible timeline.
- **Highlight finding:** Ranks short-form hook & affiliate CTA clips with one-click isolation.
- **Auto captions & SRT export:** Animated word-highlight ASS captions burned into MP4 exports (`Inter` font) plus synced `.srt` downloads.
- **Inline transcript editor:** Seek/Cut and Edit Text modes with **Find & Replace** for product names, prices, and discount codes.
- **Teleprompter recorder:** In-browser `getUserMedia` camera + scrolling script overlay linked directly to the AI editor.
- **Batch editing (up to 10 videos):** Shared Brand Presets, concurrent processing, bulk MP4 + SRT export bundled into a downloadable **ZIP**.
- **Watermark-free exports up to 4K (`2160×3840`):** Proxy-to-source relinking with server-side plan entitlement checks (`Free` / `Creator` / `Pro 4K`).
- **Swappable cloud adapters:** Works out of the box locally; set `DEEPGRAM_API_KEY`, `GEMINI_API_KEY`, or `R2_BUCKET_NAME` to upgrade.

## Quick Start (Local)
```bash
npm install
npm run dev
```
Requires `ffmpeg` and `ffprobe` on `PATH` (plus `fonts-inter` recommended for caption burn-in).

## Deployment
See [DEPLOY.md](./DEPLOY.md) for **Render Blueprint** (`render.yaml`), **Railway**, and **Docker Compose** instructions.
