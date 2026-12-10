const express = require('express');
const cors = require('cors');
const path = require('path');
const fs = require('fs');
const os = require('os');
const crypto = require('crypto');
const { spawn } = require('child_process');
const https = require('https');
const ffmpegPath = require('ffmpeg-static');

const app = express();
const PORT = process.env.PORT || 3000;
const IS_VERCEL = Boolean(process.env.VERCEL);

const BIN_DIR = IS_VERCEL ? path.join(os.tmpdir(), 'ytsave-bin') : path.join(__dirname, 'bin');
const TMP_DIR = IS_VERCEL ? path.join(os.tmpdir(), 'ytsave-tmp') : path.join(__dirname, 'tmp_downloads');
const YT_DLP_ASSET =
  process.platform === 'win32'
    ? 'yt-dlp.exe'
    : process.platform === 'darwin'
    ? 'yt-dlp_macos'
    : 'yt-dlp_linux';
const YT_DLP_BIN = path.join(BIN_DIR, YT_DLP_ASSET);

fs.mkdirSync(BIN_DIR, { recursive: true });
fs.mkdirSync(TMP_DIR, { recursive: true });

app.use(cors());
app.use(express.json({ limit: '1mb' }));
app.get('/logo.svg', (req, res, next) => {
  const rootLogo = path.join(__dirname, 'logo.svg');
  if (fs.existsSync(rootLogo)) {
    return res.sendFile(rootLogo);
  }
  return next();
});
app.use(express.static(path.join(__dirname, 'public')));

// Active download jobs keyed by jobId
const jobs = new Map();

function sanitizeFilename(name) {
  return String(name || 'video')
    .replace(/[<>:"/\\|?*\x00-\x1F]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120) || 'download';
}

function isValidYouTubeUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return false;
  try {
    const u = new URL(rawUrl.trim());
    const host = u.hostname.toLowerCase();
    return (
      host === 'youtube.com' ||
      host === 'www.youtube.com' ||
      host === 'm.youtube.com' ||
      host === 'music.youtube.com' ||
      host === 'youtu.be' ||
      host === 'www.youtu.be'
    );
  } catch {
    return false;
  }
}

function downloadBinary(url, destPath) {
  return new Promise((resolve, reject) => {
    const follow = (targetUrl, redirects = 0) => {
      if (redirects > 8) return reject(new Error('Too many redirects downloading yt-dlp'));
      https
        .get(targetUrl, { headers: { 'User-Agent': 'YTSave-Downloader/1.0' } }, (res) => {
          if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
            res.resume();
            return follow(res.headers.location, redirects + 1);
          }
          if (res.statusCode !== 200) {
            res.resume();
            return reject(new Error(`HTTP ${res.statusCode} downloading yt-dlp`));
          }
          const tmpFile = `${destPath}.tmp`;
          const file = fs.createWriteStream(tmpFile);
          res.pipe(file);
          file.on('finish', () => {
            file.close(() => {
              fs.renameSync(tmpFile, destPath);
              if (process.platform !== 'win32') {
                fs.chmodSync(destPath, 0o755);
              }
              resolve(destPath);
            });
          });
          file.on('error', (err) => {
            fs.rmSync(tmpFile, { force: true });
            reject(err);
          });
        })
        .on('error', reject);
    };
    follow(url);
  });
}

let ytDlpDownloadPromise = null;
async function ensureYtDlp() {
  if (fs.existsSync(YT_DLP_BIN) && fs.statSync(YT_DLP_BIN).size > 1024 * 1024) {
    return YT_DLP_BIN;
  }
  if (!ytDlpDownloadPromise) {
    const releaseUrl = `https://github.com/yt-dlp/yt-dlp/releases/latest/download/${YT_DLP_ASSET}`;
    console.log(`[setup] Downloading ${YT_DLP_ASSET} from GitHub...`);
    ytDlpDownloadPromise = downloadBinary(releaseUrl, YT_DLP_BIN)
      .then((p) => {
        console.log(`[setup] yt-dlp ready at ${p}`);
        return p;
      })
      .catch((err) => {
        ytDlpDownloadPromise = null;
        throw err;
      });
  }
  return ytDlpDownloadPromise;
}

let cachedCookiesValue = null;
let cachedCookiesFile = null;

/**
 * Resolve optional YouTube cookies file for yt-dlp authentication on cloud hosts.
 * Supports YT_COOKIES_PATH, YT_COOKIES (raw Netscape cookies.txt or base64), or local cookies.txt.
 */
function resolveCookiesFile() {
  const envPath = process.env.YT_COOKIES_PATH && process.env.YT_COOKIES_PATH.trim();
  if (envPath && fs.existsSync(envPath)) {
    return envPath;
  }

  const rawEnv = process.env.YT_COOKIES && process.env.YT_COOKIES.trim();
  if (rawEnv) {
    const targetPath = path.join(os.tmpdir(), 'ytsave-yt-cookies.txt');
    if (cachedCookiesValue === rawEnv && cachedCookiesFile && fs.existsSync(cachedCookiesFile)) {
      return cachedCookiesFile;
    }

    let content = rawEnv;
    const looksLikeNetscape =
      content.includes('\t') ||
      content.includes('\n') ||
      content.startsWith('# Netscape') ||
      content.startsWith('# HTTP Cookie');

    if (!looksLikeNetscape) {
      try {
        const decoded = Buffer.from(content, 'base64').toString('utf8');
        if (decoded.includes('\t') || decoded.includes('youtube.com')) {
          content = decoded;
        }
      } catch {
        // Keep raw value if not valid base64
      }
    }

    // Normalize escaped \n if pasted as a single-line string in env vars
    if (!content.includes('\n') && content.includes('\\n')) {
      content = content.replace(/\\n/g, '\n');
    }
    content = content.replace(/\r\n/g, '\n');

    fs.writeFileSync(targetPath, content, { encoding: 'utf8', mode: 0o600 });
    cachedCookiesValue = rawEnv;
    cachedCookiesFile = targetPath;
    return targetPath;
  }

  const localCookies = path.join(__dirname, 'cookies.txt');
  if (fs.existsSync(localCookies)) {
    return localCookies;
  }

  return null;
}

function getYtDlpAuthArgs() {
  const cookiesFile = resolveCookiesFile();
  return cookiesFile ? ['--cookies', cookiesFile] : [];
}

function runYtDlpJson(url) {
  return new Promise(async (resolve, reject) => {
    try {
      const bin = await ensureYtDlp();
      const args = [
        '--dump-single-json',
        '--no-warnings',
        '--no-playlist',
        '--skip-download',
        ...getYtDlpAuthArgs(),
        url,
      ];
      const child = spawn(bin, args, { windowsHide: true });
      let stdout = '';
      let stderr = '';
      child.stdout.on('data', (d) => (stdout += d.toString()));
      child.stderr.on('data', (d) => (stderr += d.toString()));
      child.on('error', reject);
      child.on('close', (code) => {
        if (code !== 0) {
          const msg = stderr.trim() || `yt-dlp exited with code ${code}`;
          return reject(new Error(msg));
        }
        try {
          resolve(JSON.parse(stdout));
        } catch (e) {
          reject(new Error('Failed to parse video metadata from yt-dlp'));
        }
      });
    } catch (err) {
      reject(err);
    }
  });
}

function formatDuration(seconds) {
  const total = Math.max(0, Math.floor(Number(seconds) || 0));
  const hrs = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

function formatBytes(bytes) {
  const num = Number(bytes);
  if (!num || num <= 0) return null;
  const mb = num / (1024 * 1024);
  if (mb >= 1024) return `${(mb / 1024).toFixed(2)} GB`;
  if (mb >= 1) return `${mb.toFixed(2)} MB`;
  return `${Math.max(1, Math.round(num / 1024))} KB`;
}

function estimateStreamBytes(format, duration) {
  if (!format) return 0;
  if (format.filesize && format.filesize > 0) return format.filesize;
  if (format.filesize_approx && format.filesize_approx > 0) return format.filesize_approx;
  if (format.tbr && duration > 0) return Math.round((format.tbr * 1000 * duration) / 8);
  return 0;
}

function getQualityBadge(height) {
  if (height >= 2160) return '4K';
  if (height >= 1440) return '2K';
  if (height >= 1080) return 'Full HD';
  if (height >= 720) return 'HD';
  if (height >= 480) return 'SD';
  return `${height}p`;
}

const LANGUAGE_NAMES = {
  en: 'English',
  'en-US': 'English (US)',
  'en-GB': 'English (UK)',
  ur: 'Urdu',
  hi: 'Hindi',
  ar: 'Arabic',
  es: 'Spanish',
  fr: 'French',
  de: 'German',
  pt: 'Portuguese',
  ru: 'Russian',
  ja: 'Japanese',
  ko: 'Korean',
  zh: 'Chinese',
  'zh-Hans': 'Chinese (Simplified)',
  'zh-Hant': 'Chinese (Traditional)',
  tr: 'Turkish',
  id: 'Indonesian',
  it: 'Italian',
  nl: 'Dutch',
  pl: 'Polish',
  vi: 'Vietnamese',
  th: 'Thai',
  bn: 'Bengali',
  pa: 'Punjabi',
};

function buildFormats(info) {
  const formats = Array.isArray(info.formats) ? info.formats : [];
  const duration = Number(info.duration) || 0;

  // Best audio stream for size estimation
  const audioOnly = formats
    .filter((f) => f.acodec && f.acodec !== 'none' && (!f.vcodec || f.vcodec === 'none'))
    .sort((a, b) => (b.abr || b.tbr || 0) - (a.abr || a.tbr || 0));

  const bestM4a = audioOnly.find((f) => f.ext === 'm4a') || audioOnly[0] || null;
  const bestAudioBytes = estimateStreamBytes(bestM4a, duration);

  // Target resolutions matching standard YouTube tiers
  const standardHeights = [2160, 1440, 1080, 720, 480, 360, 240, 144];
  const videoStreams = formats.filter((f) => f.vcodec && f.vcodec !== 'none' && f.height);

  // Collect distinct heights present in videoStreams
  const availableHeights = new Set();
  for (const f of videoStreams) {
    // Map close heights (e.g. 1080x1920 shorts where width=1080, height=1920 -> use min(w,h) for vertical videos!)
    const effectiveRes = f.width && f.height ? Math.min(f.width, f.height) : f.height;
    for (const h of standardHeights) {
      if (effectiveRes >= h * 0.9 && effectiveRes <= h * 1.15) {
        availableHeights.add(h);
      }
    }
  }

  // Fallback if unusual aspect ratio
  if (availableHeights.size === 0 && videoStreams.length > 0) {
    for (const f of videoStreams) {
      const effectiveRes = f.width && f.height ? Math.min(f.width, f.height) : f.height;
      availableHeights.add(effectiveRes);
    }
  }

  const sortedHeights = Array.from(availableHeights).sort((a, b) => b - a);

  const videoOptions = sortedHeights.map((h) => {
    const matching = videoStreams.filter((f) => {
      const effectiveRes = f.width && f.height ? Math.min(f.width, f.height) : f.height;
      return effectiveRes >= h * 0.9 && effectiveRes <= h * 1.15;
    });

    // Check if a progressive MP4 (video+audio already muxed) exists at this height
    const progressive = matching.find(
      (f) => f.ext === 'mp4' && f.acodec && f.acodec !== 'none'
    );

    // Pick best video-only or best overall stream for size estimate
    const h264 = matching.find((f) => (f.vcodec || '').startsWith('avc1') && f.ext === 'mp4');
    const mp4Stream = matching.find((f) => f.ext === 'mp4');
    const bestMatch = h264 || mp4Stream || progressive || matching[0];

    const needsProcessing = !progressive;
    const videoBytes = estimateStreamBytes(bestMatch, duration);
    const totalBytes = needsProcessing ? videoBytes + bestAudioBytes : videoBytes;
    const fps = bestMatch && bestMatch.fps && bestMatch.fps > 30 ? ` ${Math.round(bestMatch.fps)}fps` : '';

    return {
      id: `video-${h}`,
      label: `${h}p${fps}`,
      height: h,
      ext: 'MP4',
      qualityTag: getQualityBadge(h),
      sizeText: formatBytes(totalBytes) || 'Estimated',
      needsProcessing,
      progressiveFormatId: progressive ? progressive.format_id : null,
      fps: bestMatch?.fps || 30,
    };
  });

  // Audio options
  const m4aBytes = bestAudioBytes || (duration > 0 ? Math.round((128 * 1000 * duration) / 8) : 0);
  const audioOptions = [
    {
      id: 'audio-mp3-320',
      label: '320 kbps',
      ext: 'MP3',
      qualityTag: 'Studio Quality',
      bitrate: 320,
      audioFormat: 'mp3',
      sizeText: formatBytes(duration > 0 ? Math.round((320 * 1000 * duration) / 8) : 0) || 'Estimated',
      needsProcessing: true,
    },
    {
      id: 'audio-mp3-192',
      label: '192 kbps',
      ext: 'MP3',
      qualityTag: 'High Quality',
      bitrate: 192,
      audioFormat: 'mp3',
      sizeText: formatBytes(duration > 0 ? Math.round((192 * 1000 * duration) / 8) : 0) || 'Estimated',
      needsProcessing: true,
    },
    {
      id: 'audio-mp3-128',
      label: '128 kbps',
      ext: 'MP3',
      qualityTag: 'Standard',
      bitrate: 128,
      audioFormat: 'mp3',
      sizeText: formatBytes(duration > 0 ? Math.round((128 * 1000 * duration) / 8) : 0) || 'Estimated',
      needsProcessing: true,
    },
    {
      id: 'audio-m4a-orig',
      label: bestM4a?.abr ? `${Math.round(bestM4a.abr)} kbps` : 'Original',
      ext: 'M4A',
      qualityTag: 'Original Audio',
      bitrate: 0,
      audioFormat: 'm4a',
      sizeText: formatBytes(m4aBytes) || 'Estimated',
      needsProcessing: false,
    },
  ];

  // Subtitles options (manual captions prioritized, then top auto-captions)
  const subOptions = [];
  const seenLangs = new Set();

  const manualSubs = info.subtitles && typeof info.subtitles === 'object' ? info.subtitles : {};
  for (const [lang, entries] of Object.entries(manualSubs)) {
    if (lang === 'live_chat') continue;
    seenLangs.add(lang);
    const first = Array.isArray(entries) ? entries[0] : null;
    subOptions.push({
      id: `sub-manual-${lang}`,
      lang,
      label: first?.name || LANGUAGE_NAMES[lang] || lang.toUpperCase(),
      ext: 'SRT',
      subType: 'manual',
      qualityTag: 'Creator Subtitles',
      needsProcessing: false,
    });
  }

  const autoSubs =
    info.automatic_captions && typeof info.automatic_captions === 'object'
      ? info.automatic_captions
      : {};
  const priorityAutoLangs = ['en', 'en-orig', 'ur', 'hi', 'ar', 'es', 'fr', 'de'];
  for (const lang of priorityAutoLangs) {
    if (autoSubs[lang] && !seenLangs.has(lang)) {
      seenLangs.add(lang);
      const first = Array.isArray(autoSubs[lang]) ? autoSubs[lang][0] : null;
      subOptions.push({
        id: `sub-auto-${lang}`,
        lang,
        label: first?.name || LANGUAGE_NAMES[lang] || lang.toUpperCase(),
        ext: 'SRT',
        subType: 'auto',
        qualityTag: 'Auto-generated',
        needsProcessing: false,
      });
    }
  }

  // Thumbnails for Thumbnail Downloader tool
  const vidId = info.id;
  const thumbnails = vidId
    ? [
        {
          id: 'thumb-maxres',
          label: 'Max Resolution (HD)',
          resolution: '1280 × 720',
          ext: 'JPG',
          url: `https://i.ytimg.com/vi/${vidId}/maxresdefault.jpg`,
        },
        {
          id: 'thumb-sd',
          label: 'Standard Definition',
          resolution: '640 × 480',
          ext: 'JPG',
          url: `https://i.ytimg.com/vi/${vidId}/sddefault.jpg`,
        },
        {
          id: 'thumb-hq',
          label: 'High Quality',
          resolution: '480 × 360',
          ext: 'JPG',
          url: `https://i.ytimg.com/vi/${vidId}/hqdefault.jpg`,
        },
        {
          id: 'thumb-mq',
          label: 'Medium Quality',
          resolution: '320 × 180',
          ext: 'JPG',
          url: `https://i.ytimg.com/vi/${vidId}/mqdefault.jpg`,
        },
      ]
    : [];

  return { videoOptions, audioOptions, subOptions, thumbnails };
}

app.get('/api/health', (req, res) => {
  res.json({
    ok: true,
    ytDlpExists: fs.existsSync(YT_DLP_BIN),
    ffmpegExists: Boolean(ffmpegPath && fs.existsSync(ffmpegPath)),
    cookiesConfigured: Boolean(resolveCookiesFile()),
  });
});

app.post('/api/info', async (req, res) => {
  const { url } = req.body || {};
  if (!isValidYouTubeUrl(url)) {
    return res.status(400).json({
      error: 'Please enter a valid YouTube, Shorts, or YouTube Music URL.',
    });
  }

  try {
    const info = await runYtDlpJson(url.trim());
    const { videoOptions, audioOptions, subOptions, thumbnails } = buildFormats(info);

    const bestThumb =
      info.thumbnail ||
      (info.id ? `https://i.ytimg.com/vi/${info.id}/hqdefault.jpg` : '');

    res.json({
      id: info.id,
      url: info.webpage_url || url.trim(),
      title: info.title || 'Untitled Video',
      description: info.description || '',
      channel: info.channel || info.uploader || 'YouTube Channel',
      channelUrl: info.channel_url || info.uploader_url || '',
      thumbnail: bestThumb,
      duration: info.duration || 0,
      durationText: info.duration_string || formatDuration(info.duration),
      viewCount: info.view_count || 0,
      likeCount: info.like_count || 0,
      uploadDate: info.upload_date || '',
      isShort:
        String(info.webpage_url || url).includes('/shorts/') ||
        (info.duration && info.duration <= 60 && info.height > info.width),
      formats: {
        video: videoOptions,
        audio: audioOptions,
        subtitles: subOptions,
      },
      thumbnails,
    });
  } catch (err) {
    console.error('[api/info] error:', err.message);
    res.status(500).json({
      error:
        err.message.includes('Private video')
          ? 'This video is private and cannot be downloaded.'
          : err.message.includes('Video unavailable')
          ? 'This video is unavailable or has been removed.'
          : `Could not fetch video info: ${err.message.split('\n')[0]}`,
    });
  }
});

function emitJobUpdate(job) {
  const payload = JSON.stringify({
    jobId: job.id,
    status: job.status,
    progress: job.progress,
    stage: job.stage,
    fileName: job.fileName || null,
    fileSize: job.fileSize || null,
    error: job.error || null,
  });
  for (const client of job.clients) {
    client.write(`data: ${payload}\n\n`);
  }
}

app.post('/api/download/start', async (req, res) => {
  const {
    url,
    type,
    height,
    progressiveFormatId,
    audioFormat,
    bitrate,
    subLang,
    subType,
    title,
  } = req.body || {};

  if (!isValidYouTubeUrl(url)) {
    return res.status(400).json({ error: 'Invalid YouTube URL.' });
  }

  const jobId = crypto.randomBytes(12).toString('hex');
  const jobDir = path.join(TMP_DIR, jobId);
  fs.mkdirSync(jobDir, { recursive: true });

  const safeTitle = sanitizeFilename(title || 'youtube_video');
  const job = {
    id: jobId,
    dir: jobDir,
    status: 'starting',
    progress: 0,
    stage: 'Preparing download...',
    filePath: null,
    fileName: null,
    fileSize: null,
    error: null,
    clients: new Set(),
    createdAt: Date.now(),
  };
  jobs.set(jobId, job);

  res.json({ jobId });

  try {
    const bin = await ensureYtDlp();
    const outTemplate = path.join(jobDir, `${safeTitle}.%(ext)s`);
    const args = [
      '--newline',
      '--no-warnings',
      '--no-playlist',
      '--ffmpeg-location',
      ffmpegPath,
      ...getYtDlpAuthArgs(),
    ];

    if (type === 'video') {
      const h = Number(height) || 1080;
      if (progressiveFormatId) {
        args.push('-f', String(progressiveFormatId));
      } else {
        args.push(
          '-f',
          `bestvideo[height<=${h}][vcodec^=avc1]+bestaudio[ext=m4a]/bestvideo[height<=${h}][ext=mp4]+bestaudio[ext=m4a]/bestvideo[height<=${h}]+bestaudio/best[height<=${h}]`,
          '--merge-output-format',
          'mp4'
        );
      }
      args.push('-o', outTemplate, url.trim());
    } else if (type === 'audio') {
      if (audioFormat === 'm4a') {
        args.push('-f', 'bestaudio[ext=m4a]/bestaudio', '-x', '--audio-format', 'm4a');
      } else {
        const kbps = Number(bitrate) || 192;
        args.push('-f', 'bestaudio/best', '-x', '--audio-format', 'mp3', '--audio-quality', `${kbps}K`);
      }
      args.push('-o', outTemplate, url.trim());
    } else if (type === 'subtitle') {
      const lang = subLang || 'en';
      args.push('--skip-download');
      if (subType === 'auto') {
        args.push('--write-auto-sub');
      } else {
        args.push('--write-sub');
      }
      args.push('--sub-lang', lang, '--convert-subs', 'srt', '-o', outTemplate, url.trim());
    } else {
      throw new Error('Unsupported download type.');
    }

    job.status = 'downloading';
    job.stage = type === 'subtitle' ? 'Fetching subtitles...' : 'Downloading from YouTube...';
    emitJobUpdate(job);

    const child = spawn(bin, args, { windowsHide: true });
    let stderr = '';

    child.stdout.on('data', (chunk) => {
      const lines = chunk.toString().split(/\r?\n/);
      for (const line of lines) {
        if (!line.trim()) continue;
        const pctMatch = line.match(/\[download\]\s+(\d+(?:\.\d+)?)%/);
        if (pctMatch) {
          const pct = Math.min(99, Math.round(parseFloat(pctMatch[1])));
          job.progress = pct;
          job.status = 'downloading';
          job.stage = `Downloading... ${pct}%`;
          emitJobUpdate(job);
        } else if (line.includes('[Merger]') || line.includes('Merging formats')) {
          job.status = 'processing';
          job.progress = 96;
          job.stage = 'Merging video & audio with FFmpeg...';
          emitJobUpdate(job);
        } else if (line.includes('[ExtractAudio]')) {
          job.status = 'processing';
          job.progress = 95;
          job.stage = 'Converting audio...';
          emitJobUpdate(job);
        } else if (line.includes('[SubtitlesConvertor]')) {
          job.status = 'processing';
          job.progress = 95;
          job.stage = 'Converting subtitles to SRT...';
          emitJobUpdate(job);
        }
      }
    });

    child.stderr.on('data', (d) => {
      stderr += d.toString();
    });

    child.on('error', (err) => {
      job.status = 'error';
      job.error = err.message;
      emitJobUpdate(job);
    });

    child.on('close', (code) => {
      if (code !== 0) {
        job.status = 'error';
        job.error = stderr.trim().split('\n').pop() || `Download failed (code ${code})`;
        emitJobUpdate(job);
        return;
      }

      const files = fs
        .readdirSync(jobDir)
        .filter((f) => !f.endsWith('.part') && !f.endsWith('.ytdl'));
      if (files.length === 0) {
        job.status = 'error';
        job.error =
          type === 'subtitle'
            ? 'No subtitle file was available for this language.'
            : 'Output file was not generated.';
        emitJobUpdate(job);
        return;
      }

      // Prefer .mp4, .mp3, .m4a, .srt if multiple files exist
      const preferred =
        files.find((f) => /\.(mp4|mp3|m4a|srt|vtt|webm)$/i.test(f)) || files[0];
      const fullPath = path.join(jobDir, preferred);
      const stat = fs.statSync(fullPath);

      job.filePath = fullPath;
      job.fileName = preferred;
      job.fileSize = stat.size;
      job.progress = 100;
      job.status = 'ready';
      job.stage = 'Ready! Starting file download...';
      emitJobUpdate(job);
    });
  } catch (err) {
    job.status = 'error';
    job.error = err.message;
    emitJobUpdate(job);
  }
});

app.get('/api/download/progress/:jobId', (req, res) => {
  const job = jobs.get(req.params.jobId);
  if (!job) {
    return res.status(404).json({ error: 'Job not found' });
  }

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders();

  job.clients.add(res);
  res.write(
    `data: ${JSON.stringify({
      jobId: job.id,
      status: job.status,
      progress: job.progress,
      stage: job.stage,
      fileName: job.fileName,
      fileSize: job.fileSize,
      error: job.error,
    })}\n\n`
  );

  req.on('close', () => {
    job.clients.delete(res);
  });
});

app.get('/api/download/file/:jobId', (req, res) => {
  const job = jobs.get(req.params.jobId);
  if (!job || !job.filePath || !fs.existsSync(job.filePath)) {
    return res.status(404).send('File not found or expired.');
  }

  res.download(job.filePath, job.fileName, (err) => {
    if (err) {
      console.error('[download/file] stream error:', err.message);
    }
    // Keep file available briefly in case user clicks "Save file" fallback, then clean up after 5 min
    setTimeout(() => {
      fs.rmSync(job.dir, { recursive: true, force: true });
      jobs.delete(job.id);
    }, 5 * 60 * 1000);
  });
});

app.get('/api/thumbnail', (req, res) => {
  const thumbUrl = req.query.url;
  const name = sanitizeFilename(req.query.name || 'youtube-thumbnail') + '.jpg';
  if (!thumbUrl || !/^https:\/\/i\.ytimg\.com\//i.test(String(thumbUrl))) {
    return res.status(400).send('Invalid thumbnail URL');
  }

  https
    .get(String(thumbUrl), (upstream) => {
      if (upstream.statusCode !== 200) {
        upstream.resume();
        return res.status(upstream.statusCode || 404).send('Thumbnail not available at this resolution');
      }
      res.setHeader('Content-Disposition', `attachment; filename="${name}"`);
      res.setHeader('Content-Type', upstream.headers['content-type'] || 'image/jpeg');
      upstream.pipe(res);
    })
    .on('error', () => res.status(500).send('Failed to fetch thumbnail'));
});

// Cleanup stale temp folders every 15 minutes
const cleanupTimer = setInterval(() => {
  const cutoff = Date.now() - 30 * 60 * 1000;
  for (const [id, job] of jobs.entries()) {
    if (job.createdAt < cutoff) {
      fs.rmSync(job.dir, { recursive: true, force: true });
      jobs.delete(id);
    }
  }
}, 15 * 60 * 1000);
if (cleanupTimer.unref) cleanupTimer.unref();

if (require.main === module) {
  app.listen(PORT, () => {
    console.log(`YTSave Downloader running at http://localhost:${PORT}`);
    ensureYtDlp().catch((err) => {
      console.warn('[setup] yt-dlp pre-fetch deferred:', err.message);
    });
  });
}

module.exports = app;
