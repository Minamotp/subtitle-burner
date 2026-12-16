'use strict';

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const MEDIA_EXTENSIONS = new Set([
  '.mkv',
  '.mp4',
  '.mov',
  '.avi',
  '.ts',
  '.m2ts',
  '.webm',
  '.flv',
  '.wmv',
]);

const PREFERRED_FONTS = [
  'Microsoft YaHei',
  'Microsoft YaHei UI',
  'SimHei',
  'SimSun',
  'NSimSun',
  'KaiTi',
  'FangSong',
  'DengXian',
  'YouYuan',
  'STXihei',
  'STKaiti',
  'STSong',
  'STZhongsong',
  'Noto Sans CJK SC',
  'Source Han Sans SC',
  'PingFang SC',
  'Arial',
  'Segoe UI',
];

let cachedFonts = null;

function runPowerShellScript(script, timeoutMs = 60000) {
  const fullScript = [
    '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8',
    '$OutputEncoding = [System.Text.Encoding]::UTF8',
    script,
  ].join('; ');
  const encoded = Buffer.from(fullScript, 'utf16le').toString('base64');
  const res = spawnSync(
    'powershell.exe',
    ['-NoProfile', '-STA', '-EncodedCommand', encoded],
    { encoding: 'utf8', timeout: timeoutMs }
  );
  return res;
}

function getInstalledFonts() {
  if (cachedFonts) return cachedFonts;

  const fallback = [...PREFERRED_FONTS];
  try {
    const res = runPowerShellScript(
      "Add-Type -AssemblyName System.Drawing; " +
        "$names = (New-Object System.Drawing.Text.InstalledFontCollection).Families | ForEach-Object { $_.Name }; " +
        "ConvertTo-Json -InputObject @($names) -Compress",
      15000
    );
    if (res.status === 0 && res.stdout) {
      const parsed = JSON.parse(res.stdout.trim());
      if (Array.isArray(parsed) && parsed.length > 0) {
        const unique = Array.from(new Set(parsed.filter(Boolean)));
        const preferredSet = new Set(PREFERRED_FONTS.map((f) => f.toLowerCase()));
        const top = [];
        for (const p of PREFERRED_FONTS) {
          const hit = unique.find((u) => u.toLowerCase() === p.toLowerCase());
          if (hit) top.push(hit);
        }
        const rest = unique
          .filter((u) => !preferredSet.has(u.toLowerCase()))
          .sort((a, b) => a.localeCompare(b, 'zh-CN'));
        cachedFonts = [...top, ...rest];
        return cachedFonts;
      }
    }
  } catch (_) {
    // Fall back to curated defaults
  }
  cachedFonts = fallback;
  return cachedFonts;
}

function openFileDialog() {
  const ps = [
    'Add-Type -AssemblyName System.Windows.Forms',
    '$d = New-Object System.Windows.Forms.OpenFileDialog',
    "$d.Title = '选择要导入的视频文件 (可多选)'",
    "$d.Filter = '视频文件 (*.mkv;*.mp4;*.mov;*.avi;*.ts;*.m2ts;*.webm)|*.mkv;*.mp4;*.mov;*.avi;*.ts;*.m2ts;*.webm|所有文件 (*.*)|*.*'",
    '$d.Multiselect = $true',
    'if ($d.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) { ConvertTo-Json -InputObject @($d.FileNames) -Compress } else { "[]" }',
  ].join('; ');

  const res = runPowerShellScript(ps, 300000);
  if (res.status !== 0) {
    throw new Error(res.stderr || '打开文件选择器失败');
  }
  const out = (res.stdout || '[]').trim();
  const parsed = JSON.parse(out || '[]');
  return Array.isArray(parsed) ? parsed : [];
}

function openFolderDialog() {
  const ps = [
    'Add-Type -AssemblyName System.Windows.Forms',
    '$d = New-Object System.Windows.Forms.FolderBrowserDialog',
    "$d.Description = '选择包含影视文件的文件夹'",
    '$d.ShowNewFolderButton = $false',
    'if ($d.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) { ConvertTo-Json -InputObject $d.SelectedPath -Compress } else { "null" }',
  ].join('; ');

  const res = runPowerShellScript(ps, 300000);
  if (res.status !== 0) {
    throw new Error(res.stderr || '打开文件夹选择器失败');
  }
  const out = (res.stdout || 'null').trim();
  return JSON.parse(out || 'null');
}

function scanMediaPaths(inputPaths) {
  const collected = [];
  const seen = new Set();

  const addFile = (filePath) => {
    const resolved = path.resolve(filePath);
    const ext = path.extname(resolved).toLowerCase();
    if (!MEDIA_EXTENSIONS.has(ext)) return;
    const key = resolved.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      collected.push(resolved);
    }
  };

  for (const rawPath of inputPaths || []) {
    if (!rawPath || typeof rawPath !== 'string') continue;
    const cleaned = rawPath.trim().replace(/^["']|["']$/g, '');
    if (!cleaned) continue;
    try {
      const stat = fs.statSync(cleaned);
      if (stat.isDirectory()) {
        const entries = fs.readdirSync(cleaned, { withFileTypes: true });
        entries.sort((a, b) => a.name.localeCompare(b.name, 'zh-CN', { numeric: true }));
        for (const entry of entries) {
          if (entry.isFile()) {
            addFile(path.join(cleaned, entry.name));
          }
        }
      } else if (stat.isFile()) {
        addFile(cleaned);
      }
    } catch (_) {
      // Ignore invalid or inaccessible paths
    }
  }

  return collected;
}

module.exports = {
  MEDIA_EXTENSIONS,
  getInstalledFonts,
  openFileDialog,
  openFolderDialog,
  scanMediaPaths,
};
