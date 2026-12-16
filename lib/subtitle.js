'use strict';

const TEXT_SUBTITLE_CODECS = new Set([
  'subrip',
  'srt',
  'ass',
  'ssa',
  'webvtt',
  'mov_text',
  'text',
  'ttml',
]);

function isTextSubtitleCodec(codec) {
  return TEXT_SUBTITLE_CODECS.has(String(codec || '').toLowerCase());
}

function parseTimestampToSeconds(ts) {
  const clean = String(ts || '').trim().replace(',', '.');
  const parts = clean.split(':');
  if (parts.length !== 3) return 0;
  const h = Number(parts[0]) || 0;
  const m = Number(parts[1]) || 0;
  const s = Number(parts[2]) || 0;
  return h * 3600 + m * 60 + s;
}

function formatSecondsToAss(sec) {
  const clamped = Math.max(0, Number(sec) || 0);
  const totalCentis = Math.round(clamped * 100);
  const cs = totalCentis % 100;
  const totalSec = Math.floor(totalCentis / 100);
  const s = totalSec % 60;
  const totalMin = Math.floor(totalSec / 60);
  const m = totalMin % 60;
  const h = Math.floor(totalMin / 60);
  return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
}

function cleanSubtitleText(raw) {
  return String(raw || '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/\{\\[^}]*\}/g, '')
    .replace(/<\/?(i|b|u|s|font|span)[^>]*>/gi, '')
    .trim();
}

function parseSrt(content) {
  const text = String(content || '').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const blocks = text.split(/\n{2,}/);
  const cues = [];
  for (const block of blocks) {
    const lines = block.split('\n').map((l) => l.trimEnd());
    if (lines.length < 2) continue;
    let timeLineIdx = 0;
    if (/^\d+$/.test(lines[0].trim())) {
      timeLineIdx = 1;
    }
    const timeLine = lines[timeLineIdx];
    if (!timeLine) continue;
    const match = timeLine.match(
      /(\d{1,2}:\d{2}:\d{2}[.,]\d{1,3})\s*-->\s*(\d{1,2}:\d{2}:\d{2}[.,]\d{1,3})/
    );
    if (!match) continue;
    const start = parseTimestampToSeconds(match[1]);
    const end = parseTimestampToSeconds(match[2]);
    const body = cleanSubtitleText(lines.slice(timeLineIdx + 1).join('\n'));
    if (!body) continue;
    cues.push({
      index: cues.length + 1,
      start,
      end: Math.max(end, start + 0.05),
      text: body,
    });
  }
  return cues;
}

function parseAss(content) {
  const text = String(content || '').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const lines = text.split('\n');
  let inEvents = false;
  let formatFields = [];
  const cues = [];

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    if (line.startsWith('[')) {
      inEvents = line.toLowerCase() === '[events]';
      continue;
    }
    if (!inEvents) continue;

    if (line.toLowerCase().startsWith('format:')) {
      formatFields = line
        .slice(7)
        .split(',')
        .map((f) => f.trim().toLowerCase());
      continue;
    }
    if (line.toLowerCase().startsWith('dialogue:')) {
      const rest = line.slice(9).trim();
      const fieldCount = formatFields.length || 10;
      const parts = [];
      let cursor = 0;
      for (let i = 0; i < fieldCount - 1; i++) {
        const comma = rest.indexOf(',', cursor);
        if (comma === -1) break;
        parts.push(rest.slice(cursor, comma).trim());
        cursor = comma + 1;
      }
      parts.push(rest.slice(cursor));

      const startIdx = formatFields.indexOf('start');
      const endIdx = formatFields.indexOf('end');
      const textIdx = formatFields.indexOf('text');
      const start = parseTimestampToSeconds(parts[startIdx >= 0 ? startIdx : 1]);
      const end = parseTimestampToSeconds(parts[endIdx >= 0 ? endIdx : 2]);
      const rawBody = (parts[textIdx >= 0 ? textIdx : parts.length - 1] || '')
        .replace(/\\N/g, '\n')
        .replace(/\\n/g, '\n');
      const body = cleanSubtitleText(rawBody);
      if (!body) continue;
      cues.push({
        index: cues.length + 1,
        start,
        end: Math.max(end, start + 0.05),
        text: body,
      });
    }
  }
  return cues;
}

function parseSubtitleFileContent(content, codecOrExt) {
  const hint = String(codecOrExt || '').toLowerCase();
  if (hint === 'ass' || hint === 'ssa' || /^\s*\[script info\]/im.test(content)) {
    return parseAss(content);
  }
  return parseSrt(content);
}

function pickDefaultSubtitleTrack(subtitleStreams, rule = 'chs') {
  if (!Array.isArray(subtitleStreams) || subtitleStreams.length === 0) {
    return null;
  }
  const textTracks = subtitleStreams.filter((s) => s.isText !== false);
  const pool = textTracks.length > 0 ? textTracks : subtitleStreams;

  const normalizedRule = String(rule || 'chs').toLowerCase();

  const scoreTrack = (track) => {
    const lang = String(track.language || '').toLowerCase();
    const title = String(track.title || '').toLowerCase();
    const combined = `${lang} ${title}`;

    if (normalizedRule === 'chs') {
      if (/简体|chs|zh-hans|sc\b|simplified/.test(combined)) return 100;
      if (/中文|汉语|国语|chi|zho|zh\b/.test(combined) && !/繁体|繁體|cht|zh-hant|traditional/.test(combined)) return 80;
      if (/chi|zho|zh/.test(lang)) return 60;
      return 0;
    }
    if (normalizedRule === 'cht') {
      if (/繁体|繁體|cht|zh-hant|tc\b|traditional/.test(combined)) return 100;
      if (/chi|zho|zh/.test(lang)) return 50;
      return 0;
    }
    if (normalizedRule === 'eng') {
      if (/eng|en\b|english|英语|英文/.test(combined)) return 100;
      return 0;
    }
    if (normalizedRule === 'first') {
      return 10;
    }
    if (combined.includes(normalizedRule)) {
      return 90;
    }
    return 0;
  };

  let best = pool[0];
  let bestScore = -1;
  for (const track of pool) {
    const sc = scoreTrack(track);
    if (sc > bestScore) {
      bestScore = sc;
      best = track;
    }
  }
  return best ? best.index : null;
}

/**
 * Converts #RRGGBB + opacity (0..100, 100 = opaque) to ASS &HAABBGGRR.
 * In ASS, alpha 00 is opaque and FF is transparent.
 */
function hexToAssColor(hex, opacityPercent = 100) {
  const clean = String(hex || '#FFFFFF').replace('#', '').trim();
  const full = clean.length === 3
    ? clean.split('').map((c) => c + c).join('')
    : clean.padEnd(6, 'F').slice(0, 6);
  const r = full.slice(0, 2).toUpperCase();
  const g = full.slice(2, 4).toUpperCase();
  const b = full.slice(4, 6).toUpperCase();
  const clampedOpacity = Math.max(0, Math.min(100, Number(opacityPercent ?? 100)));
  const alphaVal = Math.round(((100 - clampedOpacity) / 100) * 255);
  const a = alphaVal.toString(16).padStart(2, '0').toUpperCase();
  return `&H${a}${b}${g}${r}`;
}

function generateStyledAss(cues, videoWidth, videoHeight, style = {}, options = {}) {
  const width = Math.max(16, Math.round(Number(videoWidth) || 1920));
  const height = Math.max(16, Math.round(Number(videoHeight) || 1080));

  const fontName = String(style.fontName || 'Microsoft YaHei').replace(/,/g, ' ');
  const fontSize = Math.max(8, Math.round(Number(style.fontSize) || Math.round(height * 0.05)));
  const isBold = typeof style.bold === 'boolean'
    ? style.bold
    : Number(style.fontWeight || 400) >= 600;
  const boldFlag = isBold ? -1 : 0;
  const opacity = style.opacity !== undefined ? Number(style.opacity) : 100;
  const primaryColour = hexToAssColor(style.primaryColor || '#FFFFFF', opacity);
  const outlineColour = hexToAssColor(style.outlineColor || '#000000', opacity);
  const backColour = hexToAssColor(style.shadowColor || '#000000', Math.min(opacity, 80));
  const outlineWidth = Math.max(0, Number(style.outlineWidth ?? 3));
  const shadowDepth = Math.max(0, Number(style.shadowDepth ?? 1.5));
  const spacing = Number(style.letterSpacing ?? 0);

  const posXPercent = Math.max(0, Math.min(100, Number(style.posXPercent ?? 50)));
  const posYPercent = Math.max(0, Math.min(100, Number(style.posYPercent ?? 90)));
  const posX = Math.round((posXPercent / 100) * width);
  const posY = Math.round((posYPercent / 100) * height);

  const timeOffsetSec = Math.max(0, Number(options.timeOffsetSec || 0));
  const maxDurationSec = Number(options.maxDurationSec || 0);

  const header = [
    '[Script Info]',
    'Title: Burned Subtitle',
    'ScriptType: v4.00+',
    `PlayResX: ${width}`,
    `PlayResY: ${height}`,
    'ScaledBorderAndShadow: yes',
    'WrapStyle: 0',
    '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    `Style: Default,${fontName},${fontSize},${primaryColour},${primaryColour},${outlineColour},${backColour},${boldFlag},0,0,0,100,100,${spacing},0,1,${outlineWidth},${shadowDepth},2,24,24,24,1`,
    '',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
  ];

  const lines = [...header];
  for (const cue of cues || []) {
    let start = cue.start - timeOffsetSec;
    let end = cue.end - timeOffsetSec;
    if (end <= 0) continue;
    if (maxDurationSec > 0 && start >= maxDurationSec) continue;
    start = Math.max(0, start);
    if (maxDurationSec > 0) {
      end = Math.min(end, maxDurationSec);
    }
    if (end <= start) continue;

    const assText = String(cue.text || '')
      .replace(/\\/g, '\\\\')
      .replace(/\{/g, '\\{')
      .replace(/\}/g, '\\}')
      .replace(/\r?\n/g, '\\N');

    lines.push(
      `Dialogue: 0,${formatSecondsToAss(start)},${formatSecondsToAss(end)},Default,,0,0,0,,{\\an2\\pos(${posX},${posY})}${assText}`
    );
  }

  return '\uFEFF' + lines.join('\r\n') + '\r\n';
}

module.exports = {
  isTextSubtitleCodec,
  parseTimestampToSeconds,
  formatSecondsToAss,
  parseSrt,
  parseAss,
  parseSubtitleFileContent,
  pickDefaultSubtitleTrack,
  hexToAssColor,
  generateStyledAss,
};
