# YouTube Video, Audio & Thumbnail Downloader

A full-stack YouTube Downloader web application built with Node.js, Express, `yt-dlp`, and `ffmpeg-static`. Supports downloading YouTube videos (144p up to 4K when available), YouTube Shorts, YouTube Music, MP3/M4A audio, SRT subtitles, and video thumbnails directly from the browser.

## Features

- **Video Downloader (`MP4`)**: Lists available resolutions (`144p`, `240p`, `360p`, `480p`, `720p`, `1080p`, `1440p / 2K`, `2160p / 4K`) with estimated file sizes and `Needs processing` / `Direct` badges. High-resolution video and audio streams are merged automatically via FFmpeg.
- **Audio Converter (`MP3` / `M4A`)**: Extract original `M4A` audio or convert to `MP3` at `320 kbps`, `192 kbps`, or `128 kbps`.
- **Subtitles Downloader (`SRT`)**: Detects creator subtitles and auto-generated captions and exports them in `.srt` format.
- **Thumbnail Downloader (`JPG`)**: Preview and download `Max Resolution (1280×720)`, `Standard (640×480)`, `High (480×360)`, and `Medium (320×180)` thumbnails.
- **Live Progress Updates**: Real-time Server-Sent Events (SSE) progress bar for downloading and FFmpeg processing, with automatic download trigger and a `Save file` fallback button.
- **UI & Customization**:
  - Light / Dark theme toggle
  - English / Roman Urdu (`EN` / `UR`) UI toggle
  - Tool modes for Video Downloader, YouTube to MP3, Shorts Downloader, and Thumbnail Downloader
  - Custom [logo.svg](logo.svg) branding in the header and footer

## Tech Stack

- **Backend**: Node.js, Express, `ffmpeg-static`, `yt-dlp` binary (auto-downloaded into `bin/` on first run)
- **Frontend**: Vanilla HTML, CSS, JavaScript (`public/index.html`, `public/styles.css`, `public/app.js`)

## Project Structure

```text
Youtube_downloader/
├── bin/                  # Auto-downloaded yt-dlp binary (created automatically)
├── public/
│   ├── index.html        # Main UI
│   ├── styles.css        # Light/Dark themes and responsive styles
│   └── app.js            # Client logic, SSE progress, tool/language switching
├── tmp_downloads/        # Temporary per-job download files (auto-cleaned)
├── logo.svg              # Brand logo served at /logo.svg
├── package.json
└── server.js             # Express API & download worker
```

## Prerequisites

- **Node.js** (v18+ recommended; tested on v24.13.1)
- Internet connection (to install npm packages, auto-download `yt-dlp` if missing from `bin/`, and fetch/download YouTube media)

## Installation & Running Locally

1. Open a terminal in the project folder:
   ```powershell
   cd "d:\F Y P\My-Projects\Youtube_downloader"
   ```

2. Install dependencies (if not already installed):
   ```powershell
   npm install
   ```

3. Start the server:
   ```powershell
   npm start
   ```
   Or run with file watching during development:
   ```powershell
   npm run dev
   ```

4. Open your browser and visit:
   ```text
   http://localhost:3000
   ```

> **Note**: On the very first startup (if `bin/yt-dlp.exe` is not present yet), the server automatically downloads the latest `yt-dlp` binary from GitHub into `bin/`.

## API Endpoints

- `GET /api/health` — Returns server status and whether `yt-dlp` and `ffmpeg` binaries are ready.
- `POST /api/info` — Accepts `{ "url": "..." }` and returns video metadata, available video/audio/subtitle formats, and thumbnail URLs.
- `POST /api/download/start` — Starts a video, audio, or subtitle download job and returns `{ "jobId": "..." }`.
- `GET /api/download/progress/:jobId` — SSE stream reporting job `status`, `progress`, `stage`, and errors.
- `GET /api/download/file/:jobId` — Downloads the completed output file.
- `GET /api/thumbnail` — Downloads a YouTube thumbnail image (`i.ytimg.com`) as a `.jpg` attachment.

## Deployment

### Vercel
This repository includes `vercel.json` and `api/index.js` for Vercel deployment, and `server.js` automatically uses `os.tmpdir()` when running under `VERCEL`.

> **Important Vercel Limitations**:
> - Vercel Serverless Functions have a **4.5 MB response payload limit**, a **read-only filesystem** outside `/tmp`, and **do not persist background processes/in-memory `jobs` across invocations**.
> - Because of this, large video/MP3 downloads (>4.5 MB), multi-step SSE progress jobs, and FFmpeg merges may fail on Vercel's serverless runtime. Also, YouTube frequently rate-limits/bot-checks cloud datacenter IPs.

### Recommended Hosting (Full Video & Audio Downloads)
For full 1080p/2K/4K FFmpeg merging, SSE progress tracking, and large file downloads without serverless limits, deploy as a standard Node.js Web Service on **Render**, **Railway**, **Fly.io**, or a **VPS** (`npm install` + `npm start`).

