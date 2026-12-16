'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { URL } = require('url');

const {
  resolveBinaries,
  detectEncoders,
  probeVideo,
  extractSubtitleToText,
  extractFrame,
  burnVideo,
} = require('./lib/ffmpeg');
const {
  parseSubtitleFileContent,
  pickDefaultSubtitleTrack,
} = require('./lib/subtitle');
const {
  getInstalledFonts,
  openFileDialog,
  openFolderDialog,
  scanMediaPaths,
} = require('./lib/system');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
};

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk.toString('utf8');
      if (raw.length > 10 * 1024 * 1024) {
        reject(new Error('请求体过大'));
        req.destroy();
      }
    });
    req.on('end', () => {
      if (!raw.trim()) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch (err) {
        reject(new Error(`JSON 解析失败: ${err.message}`));
      }
    });
    req.on('error', reject);
  });
}

function hashKey(str) {
  return crypto.createHash('md5').update(String(str)).digest('hex').slice(0, 12);
}

function buildUniqueOutputPath(inputPath, outputDir, container, isClip = false) {
  const baseName = path.basename(inputPath, path.extname(inputPath));
  const suffix = isClip ? '_sub_clip' : '_sub';
  const ext = container === 'mp4' ? '.mp4' : '.mkv';
  let candidate = path.join(outputDir, `${baseName}${suffix}${ext}`);
  let counter = 1;
  while (
    path.resolve(candidate).toLowerCase() === path.resolve(inputPath).toLowerCase() ||
    fs.existsSync(candidate)
  ) {
    candidate = path.join(outputDir, `${baseName}${suffix}_${counter}${ext}`);
    counter += 1;
  }
  return candidate;
}

function startServer(options = {}) {
  const port = options.port !== undefined ? Number(options.port) : Number(process.env.PORT || 3456);
  const publicDir = path.resolve(options.publicDir || path.join(__dirname, 'public'));
  const tempDir = path.resolve(options.tempDir || path.join(__dirname, 'temp'));
  const framesDir = path.join(tempDir, 'frames');
  const cuesDir = path.join(tempDir, 'cues');
  const defaultOutputDir = path.resolve(options.defaultOutputDir || path.join(__dirname, 'output'));
  const dialogs = options.dialogs || {};

  fs.mkdirSync(framesDir, { recursive: true });
  fs.mkdirSync(cuesDir, { recursive: true });
  fs.mkdirSync(defaultOutputDir, { recursive: true });

  const cuesCache = new Map();
  let activeBatch = null;
  let activeCancelHandle = null;

  async function runBatchQueue(batch) {
    for (const item of batch.items) {
      if (batch.cancelRequested) {
        item.status = 'cancelled';
        continue;
      }

      item.status = 'running';
      item.error = null;
      item.progress = {
        percent: 0,
        speed: '-',
        currentTime: 0,
        totalDuration: item.duration,
        etaSec: null,
      };

      const targetDir = batch.settings.useSourceSubdir
        ? path.join(path.dirname(item.path), 'burned')
        : batch.settings.outputDir || defaultOutputDir;
      const isClip = Boolean(batch.settings.clipEnabled && Number(batch.settings.clipDuration) > 0);
      const outputPath = buildUniqueOutputPath(
        item.path,
        targetDir,
        batch.settings.container || 'mkv',
        isClip
      );

      const handle = burnVideo(
        {
          inputPath: item.path,
          outputPath,
          streamIndex: item.selectedStreamIndex,
          streamCodec: item.selectedStreamCodec,
          videoWidth: item.width,
          videoHeight: item.height,
          duration: item.duration,
          audioStreams: item.audioStreams,
          style: batch.style,
          encoder: batch.settings.encoder,
          quality: batch.settings.quality,
          container: batch.settings.container || 'mkv',
          tempRoot: tempDir,
          jobId: `${batch.id}_${item.id}`,
          clipStart: isClip ? Number(batch.settings.clipStart || 0) : 0,
          clipDuration: isClip ? Number(batch.settings.clipDuration || 0) : 0,
        },
        (progress) => {
          item.progress = progress;
        }
      );

      activeCancelHandle = handle;

      try {
        const result = await handle.promise;
        item.status = 'done';
        item.outputPath = result.outputPath;
        item.cueCount = result.cueCount;
        item.progress.percent = 100;
      } catch (err) {
        if (batch.cancelRequested || /取消/.test(err.message)) {
          item.status = 'cancelled';
        } else {
          item.status = 'error';
          item.error = err.message;
        }
      } finally {
        activeCancelHandle = null;
      }
    }

    batch.status = batch.cancelRequested ? 'cancelled' : 'completed';
    batch.finishedAt = Date.now();
  }

  function serveStatic(reqPath, res) {
    const cleanPath = reqPath === '/' ? '/index.html' : reqPath;
    const resolved = path.resolve(publicDir, `.${cleanPath}`);
    if (!resolved.startsWith(publicDir)) {
      res.writeHead(403);
      return res.end('Forbidden');
    }
    if (!fs.existsSync(resolved) || fs.statSync(resolved).isDirectory()) {
      res.writeHead(404);
      return res.end('Not Found');
    }
    const ext = path.extname(resolved).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
    });
    fs.createReadStream(resolved).pipe(res);
  }

  const server = http.createServer(async (req, res) => {
    const urlObj = new URL(req.url, `http://${req.headers.host || '127.0.0.1'}`);
    const pathname = urlObj.pathname;

    try {
      if (req.method === 'GET' && pathname === '/api/system/info') {
        const bins = resolveBinaries();
        const encInfo = detectEncoders();
        const fonts = getInstalledFonts();
        return sendJson(res, 200, {
          ffmpegOk: bins.ok,
          ffmpegPath: bins.ffmpeg,
          ffprobePath: bins.ffprobe,
          encoders: encInfo.encoders,
          defaultEncoder: encInfo.defaultEncoder,
          fonts,
          defaultOutputDir,
        });
      }

      if (req.method === 'POST' && pathname === '/api/dialog/files') {
        const fn = dialogs.openFileDialog || openFileDialog;
        const paths = await Promise.resolve(fn());
        return sendJson(res, 200, { paths: Array.isArray(paths) ? paths : [] });
      }

      if (req.method === 'POST' && pathname === '/api/dialog/folder') {
        const fn = dialogs.openFolderDialog || openFolderDialog;
        const folderPath = await Promise.resolve(fn());
        const paths = folderPath ? scanMediaPaths([folderPath]) : [];
        return sendJson(res, 200, { folderPath, paths });
      }

      if (req.method === 'POST' && pathname === '/api/dialog/output-folder') {
        const fn = dialogs.openOutputFolderDialog || dialogs.openFolderDialog || openFolderDialog;
        const folderPath = await Promise.resolve(fn());
        return sendJson(res, 200, { folderPath });
      }

      if (req.method === 'POST' && pathname === '/api/media/import') {
        const body = await readJsonBody(req);
        const rawPaths = Array.isArray(body.paths) ? body.paths : [];
        const defaultRule = body.defaultRule || 'chs';
        const expanded = scanMediaPaths(rawPaths);

        const items = [];
        const errors = [];

        for (const filePath of expanded) {
          try {
            const info = await probeVideo(filePath);
            const pickedIndex = pickDefaultSubtitleTrack(info.subtitleStreams, defaultRule);
            const pickedTrack = info.subtitleStreams.find((s) => s.index === pickedIndex) || null;
            items.push({
              id: hashKey(filePath),
              ...info,
              selectedStreamIndex: pickedTrack ? pickedTrack.index : null,
              selectedStreamCodec: pickedTrack ? pickedTrack.codec : null,
            });
          } catch (err) {
            errors.push({ path: filePath, error: err.message });
          }
        }

        return sendJson(res, 200, { items, errors });
      }

      if (req.method === 'GET' && pathname === '/api/media/frame') {
        const filePath = urlObj.searchParams.get('path');
        const timeSec = Math.max(0, Number(urlObj.searchParams.get('time') || 0));
        if (!filePath || !fs.existsSync(filePath)) {
          return sendJson(res, 404, { error: '视频文件不存在' });
        }
        const key = `${hashKey(filePath)}_${timeSec.toFixed(2)}.jpg`;
        const jpgPath = path.join(framesDir, key);
        if (!fs.existsSync(jpgPath)) {
          await extractFrame(filePath, timeSec, jpgPath, 1280);
        }
        res.writeHead(200, {
          'Content-Type': 'image/jpeg',
          'Cache-Control': 'public, max-age=3600',
        });
        return fs.createReadStream(jpgPath).pipe(res);
      }

      if (req.method === 'GET' && pathname === '/api/media/cues') {
        const filePath = urlObj.searchParams.get('path');
        const streamIndex = Number(urlObj.searchParams.get('stream'));
        const codec = urlObj.searchParams.get('codec') || 'subrip';
        if (!filePath || !fs.existsSync(filePath) || !Number.isFinite(streamIndex)) {
          return sendJson(res, 400, { error: '参数无效或文件不存在' });
        }
        const cacheKey = `${filePath}::${streamIndex}`;
        if (cuesCache.has(cacheKey)) {
          return sendJson(res, 200, { cues: cuesCache.get(cacheKey) });
        }
        const ext = ['ass', 'ssa'].includes(codec.toLowerCase()) ? 'ass' : 'srt';
        const outPath = path.join(cuesDir, `${hashKey(cacheKey)}.${ext}`);
        await extractSubtitleToText(filePath, streamIndex, codec, outPath);
        const raw = fs.readFileSync(outPath, 'utf8');
        const cues = parseSubtitleFileContent(raw, ext);
        cuesCache.set(cacheKey, cues);
        return sendJson(res, 200, { cues });
      }

      if (req.method === 'POST' && pathname === '/api/jobs/start') {
        if (activeBatch && activeBatch.status === 'running') {
          return sendJson(res, 409, { error: '已有批量烧录任务正在运行，请等待完成或先取消' });
        }
        const body = await readJsonBody(req);
        const items = Array.isArray(body.items) ? body.items : [];
        if (items.length === 0) {
          return sendJson(res, 400, { error: '任务队列为空' });
        }
        for (const it of items) {
          if (it.selectedStreamIndex === null || it.selectedStreamIndex === undefined) {
            return sendJson(res, 400, { error: `文件 ${it.fileName || it.path} 未选择字幕轨道` });
          }
        }

        const batchId = `batch_${Date.now()}`;
        activeBatch = {
          id: batchId,
          status: 'running',
          cancelRequested: false,
          startedAt: Date.now(),
          finishedAt: null,
          style: body.style || {},
          settings: body.settings || {},
          items: items.map((it, idx) => ({
            id: `item_${idx}`,
            path: it.path,
            fileName: it.fileName || path.basename(it.path),
            width: Number(it.width) || 1920,
            height: Number(it.height) || 1080,
            duration: Number(it.duration) || 0,
            audioStreams: it.audioStreams || [],
            selectedStreamIndex: Number(it.selectedStreamIndex),
            selectedStreamCodec: it.selectedStreamCodec || 'subrip',
            status: 'pending',
            progress: {
              percent: 0,
              speed: '-',
              currentTime: 0,
              totalDuration: Number(it.duration) || 0,
              etaSec: null,
            },
            outputPath: null,
            error: null,
          })),
        };

        runBatchQueue(activeBatch).catch((err) => {
          if (activeBatch) {
            activeBatch.status = 'error';
            activeBatch.error = err.message;
          }
        });

        return sendJson(res, 200, { batchId, total: activeBatch.items.length });
      }

      if (req.method === 'GET' && pathname === '/api/jobs/status') {
        return sendJson(res, 200, { batch: activeBatch });
      }

      if (req.method === 'POST' && pathname === '/api/jobs/cancel') {
        if (!activeBatch || activeBatch.status !== 'running') {
          return sendJson(res, 200, { ok: true, message: '当前无运行中任务' });
        }
        activeBatch.cancelRequested = true;
        if (activeCancelHandle) {
          activeCancelHandle.cancel();
        }
        return sendJson(res, 200, { ok: true });
      }

      if (req.method === 'GET') {
        return serveStatic(pathname, res);
      }

      res.writeHead(404);
      res.end('Not Found');
    } catch (err) {
      sendJson(res, 500, { error: err.message || '服务器内部错误' });
    }
  });

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => {
      server.removeListener('error', reject);
      const addr = server.address();
      const boundPort = typeof addr === 'object' && addr ? addr.port : port;
      const url = `http://127.0.0.1:${boundPort}`;
      resolve({
        server,
        port: boundPort,
        url,
        close: () =>
          new Promise((resClose) => {
            if (activeCancelHandle) {
              activeCancelHandle.cancel();
            }
            server.close(() => resClose());
          }),
      });
    });
  });
}

if (require.main === module) {
  startServer()
    .then(({ url }) => {
      console.log(`Subtitle Burner Server running at ${url}`);
    })
    .catch((err) => {
      console.error('Failed to start server:', err);
      process.exit(1);
    });
}

module.exports = { startServer };
