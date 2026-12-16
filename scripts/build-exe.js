'use strict';

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { resolveBinaries } = require('../lib/ffmpeg');

const ELECTRON_VERSION = '45.7.0';
const ZIP_NAME = `electron-v${ELECTRON_VERSION}-win32-x64.zip`;
const DOWNLOAD_URL = `https://npmmirror.com/mirrors/electron/v${ELECTRON_VERSION}/${ZIP_NAME}`;

const ROOT_DIR = path.resolve(__dirname, '..');
const TEMP_DIR = path.join(ROOT_DIR, 'temp');
const ZIP_PATH = path.join(TEMP_DIR, ZIP_NAME);
const DIST_DIR = path.join(ROOT_DIR, 'dist', '字幕烧录工坊');

const KEEP_LOCALES = new Set(['zh-CN.pak', 'en-US.pak']);

function copyDirSync(src, dst) {
  fs.mkdirSync(dst, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const srcPath = path.join(src, entry.name);
    const dstPath = path.join(dst, entry.name);
    if (entry.isDirectory()) {
      copyDirSync(srcPath, dstPath);
    } else if (entry.isFile()) {
      fs.copyFileSync(srcPath, dstPath);
    }
  }
}

function run(cmd, args, opts = {}) {
  const res = spawnSync(cmd, args, { stdio: 'inherit', ...opts });
  if (res.status !== 0) {
    throw new Error(`${cmd} ${args.join(' ')} failed with exit code ${res.status}`);
  }
}

function slimElectronRuntime(distDir) {
  const localesDir = path.join(distDir, 'locales');
  if (fs.existsSync(localesDir)) {
    let removed = 0;
    for (const file of fs.readdirSync(localesDir)) {
      if (!KEEP_LOCALES.has(file)) {
        fs.rmSync(path.join(localesDir, file), { force: true });
        removed += 1;
      }
    }
    console.log(`Slimmed locales: removed ${removed} unused language packs.`);
  }

  const licensesHtml = path.join(distDir, 'LICENSES.chromium.html');
  if (fs.existsSync(licensesHtml)) {
    fs.rmSync(licensesHtml, { force: true });
    console.log('Removed LICENSES.chromium.html');
  }
}

function bundleFfmpeg(distDir) {
  const bins = resolveBinaries();
  if (!bins.ok || !bins.ffmpeg || !bins.ffprobe) {
    throw new Error('Cannot bundle FFmpeg: ffmpeg.exe / ffprobe.exe not found on this machine.');
  }
  const binDir = path.join(distDir, 'resources', 'bin');
  fs.mkdirSync(binDir, { recursive: true });

  const dstFfmpeg = path.join(binDir, 'ffmpeg.exe');
  const dstFfprobe = path.join(binDir, 'ffprobe.exe');
  fs.copyFileSync(bins.ffmpeg, dstFfmpeg);
  fs.copyFileSync(bins.ffprobe, dstFfprobe);
  console.log('Bundled FFmpeg binaries into resources\\bin\\');
}

function buildApp() {
  fs.mkdirSync(TEMP_DIR, { recursive: true });

  const needDownload =
    !fs.existsSync(ZIP_PATH) || fs.statSync(ZIP_PATH).size < 50 * 1024 * 1024;
  if (needDownload) {
    if (fs.existsSync(ZIP_PATH)) fs.rmSync(ZIP_PATH, { force: true });
    console.log(`Downloading ${DOWNLOAD_URL} ...`);
    run('curl.exe', ['-L', '--fail', '--progress-bar', '-o', ZIP_PATH, DOWNLOAD_URL]);
  } else {
    console.log(`Using cached ${ZIP_PATH}`);
  }

  console.log(`Cleaning ${DIST_DIR} ...`);
  fs.rmSync(DIST_DIR, { recursive: true, force: true });
  fs.mkdirSync(DIST_DIR, { recursive: true });

  console.log('Extracting Electron runtime ...');
  run('tar.exe', ['-xf', ZIP_PATH, '-C', DIST_DIR]);

  const rawExe = path.join(DIST_DIR, 'electron.exe');
  const targetExe = path.join(DIST_DIR, '字幕烧录工坊.exe');
  if (!fs.existsSync(rawExe)) {
    throw new Error(`Expected ${rawExe} after extraction`);
  }
  fs.renameSync(rawExe, targetExe);

  const defaultAsar = path.join(DIST_DIR, 'resources', 'default_app.asar');
  if (fs.existsSync(defaultAsar)) {
    fs.rmSync(defaultAsar, { force: true });
  }

  slimElectronRuntime(DIST_DIR);
  bundleFfmpeg(DIST_DIR);

  const appDir = path.join(DIST_DIR, 'resources', 'app');
  fs.mkdirSync(appDir, { recursive: true });

  fs.copyFileSync(path.join(ROOT_DIR, 'electron-main.js'), path.join(appDir, 'electron-main.js'));
  fs.copyFileSync(path.join(ROOT_DIR, 'server.js'), path.join(appDir, 'server.js'));
  copyDirSync(path.join(ROOT_DIR, 'lib'), path.join(appDir, 'lib'));
  copyDirSync(path.join(ROOT_DIR, 'public'), path.join(appDir, 'public'));

  const minimalPkg = {
    name: 'subtitle-burner',
    version: '1.0.0',
    description: '字幕烧录工坊 - 内嵌字幕批量硬压工具',
    main: 'electron-main.js',
  };
  fs.writeFileSync(
    path.join(appDir, 'package.json'),
    JSON.stringify(minimalPkg, null, 2) + '\n',
    'utf8'
  );

  const exeSizeMb = (fs.statSync(targetExe).size / (1024 * 1024)).toFixed(1);
  console.log(`BUILD_EXE_SUCCESS: ${targetExe} (${exeSizeMb} MB)`);
  return { distDir: DIST_DIR, targetExe };
}

if (require.main === module) {
  buildApp();
}

module.exports = { buildApp };
