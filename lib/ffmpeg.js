'use strict';

const fs = require('fs');
const path = require('path');
const { spawn, spawnSync } = require('child_process');
const {
  isTextSubtitleCodec,
  parseSubtitleFileContent,
  generateStyledAss,
} = require('./subtitle');

let cachedBins = null;
let cachedEncoders = null;

function isWorkingBinary(binPath) {
  if (!binPath) return false;
  try {
    const res = spawnSync(binPath, ['-version'], { encoding: 'utf8', timeout: 5000 });
    return res.status === 0;
  } catch (_) {
    return false;
  }
}

function findFileRecursive(rootDir, targetFileName, maxDepth = 4) {
  if (!rootDir || maxDepth < 0 || !fs.existsSync(rootDir)) return null;
  let entries;
  try {
    entries = fs.readdirSync(rootDir, { withFileTypes: true });
  } catch (_) {
    return null;
  }
  for (const entry of entries) {
    const full = path.join(rootDir, entry.name);
    if (entry.isFile() && entry.name.toLowerCase() === targetFileName.toLowerCase()) {
      return full;
    }
  }
  if (maxDepth === 0) return null;
  for (const entry of entries) {
    if (entry.isDirectory()) {
      const found = findFileRecursive(path.join(rootDir, entry.name), targetFileName, maxDepth - 1);
      if (found) return found;
    }
  }
  return null;
}

function resolveBinaries() {
  if (cachedBins) return cachedBins;

  let ffmpegPath = null;
  let ffprobePath = null;

  const bundledDirs = [
    process.resourcesPath ? path.join(process.resourcesPath, 'bin') : null,
    path.join(__dirname, '..', 'bin'),
  ].filter(Boolean);

  for (const binDir of bundledDirs) {
    if (!ffmpegPath) {
      const c = path.join(binDir, 'ffmpeg.exe');
      if (isWorkingBinary(c)) ffmpegPath = c;
    }
    if (!ffprobePath) {
      const c = path.join(binDir, 'ffprobe.exe');
      if (isWorkingBinary(c)) ffprobePath = c;
    }
  }

  if (!ffmpegPath && isWorkingBinary('ffmpeg')) ffmpegPath = 'ffmpeg';
  if (!ffprobePath && isWorkingBinary('ffprobe')) ffprobePath = 'ffprobe';

  const wingetDir = path.join(
    process.env.LOCALAPPDATA || '',
    'Microsoft',
    'WinGet',
    'Packages'
  );

  if ((!ffmpegPath || !ffprobePath) && fs.existsSync(wingetDir)) {
    try {
      const pkgs = fs.readdirSync(wingetDir, { withFileTypes: true });
      for (const pkg of pkgs) {
        if (!pkg.isDirectory() || !/ffmpeg/i.test(pkg.name)) continue;
        const pkgPath = path.join(wingetDir, pkg.name);
        if (!ffmpegPath) {
          const candidate = findFileRecursive(pkgPath, 'ffmpeg.exe', 4);
          if (isWorkingBinary(candidate)) ffmpegPath = candidate;
        }
        if (!ffprobePath) {
          const candidate = findFileRecursive(pkgPath, 'ffprobe.exe', 4);
          if (isWorkingBinary(candidate)) ffprobePath = candidate;
        }
      }
    } catch (_) {
      // Ignore scan error
    }
  }

  for (const fallbackDir of ['C:\\ffmpeg\\bin', 'C:\\Program Files\\ffmpeg\\bin']) {
    if (!ffmpegPath) {
      const c = path.join(fallbackDir, 'ffmpeg.exe');
      if (isWorkingBinary(c)) ffmpegPath = c;
    }
    if (!ffprobePath) {
      const c = path.join(fallbackDir, 'ffprobe.exe');
      if (isWorkingBinary(c)) ffprobePath = c;
    }
  }

  cachedBins = {
    ffmpeg: ffmpegPath,
    ffprobe: ffprobePath,
    ok: Boolean(ffmpegPath && ffprobePath),
  };
  return cachedBins;
}

function detectEncoders() {
  if (cachedEncoders) return cachedEncoders;
  const bins = resolveBinaries();
  const candidates = [
    { id: 'h264_nvenc', label: 'NVIDIA NVENC H.264 (硬件加速)', family: 'h264', hw: true },
    { id: 'hevc_nvenc', label: 'NVIDIA NVENC HEVC (硬件加速)', family: 'hevc', hw: true },
    { id: 'h264_qsv', label: 'Intel QSV H.264 (硬件加速)', family: 'h264', hw: true },
    { id: 'hevc_qsv', label: 'Intel QSV HEVC (硬件加速)', family: 'hevc', hw: true },
    { id: 'h264_amf', label: 'AMD AMF H.264 (硬件加速)', family: 'h264', hw: true },
    { id: 'hevc_amf', label: 'AMD AMF HEVC (硬件加速)', family: 'hevc', hw: true },
    { id: 'libx264', label: 'x264 CPU 软编 (兼容性最佳)', family: 'h264', hw: false },
    { id: 'libx265', label: 'x265 CPU 软编 (HEVC 高压缩)', family: 'hevc', hw: false },
  ];

  const available = [];
  if (bins.ffmpeg) {
    for (const enc of candidates) {
      if (!enc.hw) {
        available.push(enc);
        continue;
      }
      const res = spawnSync(
        bins.ffmpeg,
        [
          '-hide_banner',
          '-v',
          'error',
          '-f',
          'lavfi',
          '-i',
          'color=c=black:s=256x256:d=0.1',
          '-pix_fmt',
          'yuv420p',
          '-c:v',
          enc.id,
          '-f',
          'null',
          '-',
        ],
        { encoding: 'utf8', timeout: 5000 }
      );
      if (res.status === 0) {
        available.push(enc);
      }
    }
  } else {
    available.push(candidates[6], candidates[7]);
  }

  const defaultEncoder =
    (available.find((e) => e.hw && e.family === 'h264') ||
      available.find((e) => e.id === 'libx264') ||
      available[0]).id;

  cachedEncoders = { encoders: available, defaultEncoder };
  return cachedEncoders;
}

function runFfprobe(filePath) {
  const bins = resolveBinaries();
  if (!bins.ffprobe) {
    throw new Error('未找到 ffprobe 可执行文件');
  }
  return new Promise((resolve, reject) => {
    const args = [
      '-v',
      'error',
      '-show_entries',
      'format=duration,size',
      '-show_entries',
      'stream=index,codec_type,codec_name,width,height,pix_fmt,r_frame_rate:stream_tags=language,title',
      '-of',
      'json',
      filePath,
    ];
    const proc = spawn(bins.ffprobe, args, { windowsHide: true });
    let stdout = '';
    let stderr = '';
    proc.stdout.on('data', (d) => {
      stdout += d.toString('utf8');
    });
    proc.stderr.on('data', (d) => {
      stderr += d.toString('utf8');
    });
    proc.on('error', reject);
    proc.on('close', (code) => {
      if (code !== 0) {
        return reject(new Error(stderr.trim() || `ffprobe exited with code ${code}`));
      }
      try {
        resolve(JSON.parse(stdout));
      } catch (err) {
        reject(new Error(`解析 ffprobe 输出失败: ${err.message}`));
      }
    });
  });
}

async function probeVideo(filePath) {
  const raw = await runFfprobe(filePath);
  const streams = Array.isArray(raw.streams) ? raw.streams : [];
  const videoStream = streams.find((s) => s.codec_type === 'video');
  if (!videoStream) {
    throw new Error('未在文件中检测到视频流');
  }

  const audioStreams = streams
    .filter((s) => s.codec_type === 'audio')
    .map((s) => ({
      index: s.index,
      codec: s.codec_name || '',
      language: s.tags?.language || '',
      title: s.tags?.title || '',
    }));

  const subtitleStreams = streams
    .filter((s) => s.codec_type === 'subtitle')
    .map((s) => {
      const codec = s.codec_name || '';
      const lang = s.tags?.language || '';
      const title = s.tags?.title || '';
      return {
        index: s.index,
        codec,
        language: lang,
        title,
        isText: isTextSubtitleCodec(codec),
        label: [
          `#${s.index}`,
          title || lang || '未知语言',
          lang && title ? `(${lang})` : '',
          `[${codec}]`,
        ]
          .filter(Boolean)
          .join(' '),
      };
    });

  return {
    path: filePath,
    fileName: path.basename(filePath),
    width: Number(videoStream.width) || 1920,
    height: Number(videoStream.height) || 1080,
    pixFmt: videoStream.pix_fmt || 'yuv420p',
    videoCodec: videoStream.codec_name || '',
    duration: Number(raw.format?.duration) || 0,
    size: Number(raw.format?.size) || 0,
    audioStreams,
    subtitleStreams,
  };
}

function runFfmpegSimple(args, cwd) {
  const bins = resolveBinaries();
  if (!bins.ffmpeg) {
    throw new Error('未找到 ffmpeg 可执行文件');
  }
  return new Promise((resolve, reject) => {
    const proc = spawn(bins.ffmpeg, args, { cwd, windowsHide: true });
    let stderr = '';
    proc.stderr.on('data', (d) => {
      stderr += d.toString('utf8');
    });
    proc.on('error', reject);
    proc.on('close', (code) => {
      if (code !== 0) {
        return reject(new Error(stderr.trim() || `ffmpeg exited with code ${code}`));
      }
      resolve();
    });
  });
}

async function extractSubtitleToText(filePath, streamIndex, codecName, outPath) {
  const isAss = ['ass', 'ssa'].includes(String(codecName || '').toLowerCase());
  const targetCodec = isAss ? 'ass' : 'srt';
  await runFfmpegSimple([
    '-y',
    '-v',
    'error',
    '-i',
    filePath,
    '-map',
    `0:${streamIndex}`,
    '-c:s',
    targetCodec,
    outPath,
  ]);
  return { outPath, format: targetCodec };
}

async function extractFrame(filePath, timestampSec, outJpgPath, maxWidth = 1280) {
  const t = Math.max(0, Number(timestampSec) || 0).toFixed(3);
  await runFfmpegSimple([
    '-y',
    '-v',
    'error',
    '-ss',
    t,
    '-i',
    filePath,
    '-frames:v',
    '1',
    '-vf',
    `scale='min(${maxWidth},iw)':-2`,
    '-q:v',
    '3',
    outJpgPath,
  ]);
  return outJpgPath;
}

function buildEncoderArgs(encoderId, qualityVal) {
  const q = Math.max(10, Math.min(40, Number(qualityVal) || 20));
  switch (encoderId) {
    case 'h264_nvenc':
      return ['-c:v', 'h264_nvenc', '-preset', 'p4', '-rc', 'vbr', '-cq', String(q), '-b:v', '0'];
    case 'hevc_nvenc':
      return ['-c:v', 'hevc_nvenc', '-preset', 'p4', '-rc', 'vbr', '-cq', String(q), '-b:v', '0'];
    case 'h264_qsv':
      return ['-c:v', 'h264_qsv', '-preset', 'medium', '-global_quality', String(q)];
    case 'hevc_qsv':
      return ['-c:v', 'hevc_qsv', '-preset', 'medium', '-global_quality', String(q)];
    case 'h264_amf':
      return ['-c:v', 'h264_amf', '-quality', 'balanced', '-rc', 'cqp', '-qp_i', String(q), '-qp_p', String(q)];
    case 'hevc_amf':
      return ['-c:v', 'hevc_amf', '-quality', 'balanced', '-rc', 'cqp', '-qp_i', String(q), '-qp_p', String(q)];
    case 'libx265':
      return ['-c:v', 'libx265', '-preset', 'medium', '-crf', String(q)];
    case 'libx264':
    default:
      return ['-c:v', 'libx264', '-preset', 'medium', '-crf', String(q)];
  }
}

function buildAudioArgs(container, audioStreams) {
  if (container !== 'mp4') {
    return ['-c:a', 'copy'];
  }
  const mp4Safe = new Set(['aac', 'mp3', 'alac']);
  const allSafe =
    Array.isArray(audioStreams) &&
    audioStreams.length > 0 &&
    audioStreams.every((a) => mp4Safe.has(String(a.codec || '').toLowerCase()));
  if (allSafe) {
    return ['-c:a', 'copy'];
  }
  return ['-c:a', 'aac', '-b:a', '192k'];
}

function burnVideo(options, onProgress) {
  const bins = resolveBinaries();
  if (!bins.ffmpeg) {
    throw new Error('未找到 ffmpeg 可执行文件');
  }

  const {
    inputPath,
    outputPath,
    streamIndex,
    streamCodec,
    videoWidth,
    videoHeight,
    duration,
    audioStreams,
    style,
    encoder = 'libx264',
    quality = 20,
    container = 'mkv',
    tempRoot,
    jobId,
    clipStart = 0,
    clipDuration = 0,
  } = options;

  const jobTempDir = path.join(tempRoot, jobId);
  fs.mkdirSync(jobTempDir, { recursive: true });
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });

  let proc = null;
  let cancelled = false;

  const promise = (async () => {
    const ext = ['ass', 'ssa'].includes(String(streamCodec || '').toLowerCase()) ? 'ass' : 'srt';
    const rawSubPath = path.join(jobTempDir, `raw.${ext}`);
    await extractSubtitleToText(inputPath, streamIndex, streamCodec, rawSubPath);
    if (cancelled) throw new Error('任务已取消');

    const rawContent = fs.readFileSync(rawSubPath, 'utf8');
    const cues = parseSubtitleFileContent(rawContent, ext);
    if (cues.length === 0) {
      throw new Error('所选字幕流未解析出任何有效文本字幕');
    }

    const startOffset = Math.max(0, Number(clipStart) || 0);
    const clipLen = Math.max(0, Number(clipDuration) || 0);
    const assContent = generateStyledAss(cues, videoWidth, videoHeight, style, {
      timeOffsetSec: startOffset,
      maxDurationSec: clipLen,
    });
    const burnAssPath = path.join(jobTempDir, 'burn.ass');
    fs.writeFileSync(burnAssPath, assContent, 'utf8');

    const totalTargetDuration =
      clipLen > 0
        ? Math.min(clipLen, Math.max(0.1, (Number(duration) || clipLen) - startOffset))
        : Math.max(0.1, Number(duration) || 1);

    const args = ['-y', '-hide_banner', '-loglevel', 'error', '-progress', 'pipe:1', '-nostats'];
    if (startOffset > 0) {
      args.push('-ss', startOffset.toFixed(3));
    }
    args.push('-i', inputPath);
    if (clipLen > 0) {
      args.push('-t', clipLen.toFixed(3));
    }

    // In clip-preview mode (startOffset > 0), re-encoding audio allows sample-accurate
    // trimming at startOffset instead of keeping earlier audio frames from the prior keyframe.
    const audioArgs = startOffset > 0
      ? ['-c:a', 'aac', '-b:a', '192k']
      : buildAudioArgs(container, audioStreams);

    args.push(
      '-map',
      '0:v:0',
      '-map',
      '0:a?',
      '-vf',
      'ass=burn.ass',
      '-pix_fmt',
      'yuv420p',
      '-avoid_negative_ts',
      'make_zero',
      ...buildEncoderArgs(encoder, quality),
      ...audioArgs
    );

    if (container === 'mp4') {
      args.push('-movflags', '+faststart');
    }
    args.push(outputPath);

    await new Promise((resolve, reject) => {
      proc = spawn(bins.ffmpeg, args, { cwd: jobTempDir, windowsHide: true });
      let stderrBuf = '';
      let stdoutBuf = '';
      let lastSpeed = '';
      let lastTimeSec = 0;

      const parseProgressLines = (chunk) => {
        stdoutBuf += chunk.toString('utf8');
        const lines = stdoutBuf.split(/\r?\n/);
        stdoutBuf = lines.pop() || '';
        for (const line of lines) {
          const eq = line.indexOf('=');
          if (eq === -1) continue;
          const k = line.slice(0, eq).trim();
          const v = line.slice(eq + 1).trim();
          if (k === 'out_time_us' || k === 'out_time_ms') {
            const us = Number(v);
            if (Number.isFinite(us) && us >= 0) {
              lastTimeSec = us / 1_000_000;
            }
          } else if (k === 'speed') {
            lastSpeed = v;
          } else if (k === 'progress') {
            const pct =
              v === 'end'
                ? 100
                : Math.min(99.9, Math.max(0, (lastTimeSec / totalTargetDuration) * 100));
            const speedNum = parseFloat(String(lastSpeed).replace('x', ''));
            const etaSec =
              Number.isFinite(speedNum) && speedNum > 0
                ? Math.max(0, (totalTargetDuration - lastTimeSec) / speedNum)
                : null;
            if (onProgress) {
              onProgress({
                percent: Number(pct.toFixed(1)),
                speed: lastSpeed || '-',
                currentTime: lastTimeSec,
                totalDuration: totalTargetDuration,
                etaSec: etaSec !== null ? Math.round(etaSec) : null,
              });
            }
          }
        }
      };

      proc.stdout.on('data', parseProgressLines);
      proc.stderr.on('data', (d) => {
        stderrBuf += d.toString('utf8');
        if (stderrBuf.length > 8000) stderrBuf = stderrBuf.slice(-8000);
      });
      proc.on('error', reject);
      proc.on('close', (code) => {
        proc = null;
        if (cancelled) {
          return reject(new Error('任务已取消'));
        }
        if (code !== 0) {
          return reject(new Error(stderrBuf.trim() || `FFmpeg 编码失败 (code ${code})`));
        }
        if (onProgress) {
          onProgress({
            percent: 100,
            speed: lastSpeed || '-',
            currentTime: totalTargetDuration,
            totalDuration: totalTargetDuration,
            etaSec: 0,
          });
        }
        resolve();
      });
    });

    return { outputPath, cueCount: cues.length };
  })().finally(() => {
    try {
      fs.rmSync(jobTempDir, { recursive: true, force: true });
    } catch (_) {
      // Ignore cleanup failure
    }
  });

  return {
    promise,
    cancel() {
      cancelled = true;
      if (proc) {
        try {
          proc.kill('SIGKILL');
        } catch (_) {
          // Ignore
        }
      }
    },
  };
}

module.exports = {
  resolveBinaries,
  detectEncoders,
  probeVideo,
  extractSubtitleToText,
  extractFrame,
  burnVideo,
};
