'use strict';

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { buildApp } = require('./build-exe');

const ROOT_DIR = path.resolve(__dirname, '..');
const RELEASE_DIR = path.join(ROOT_DIR, 'release');
const ISS_PATH = path.join(__dirname, 'installer.iss');

const SEVEN_ZIP_CANDIDATES = [
  'C:\\Program Files\\7-Zip\\7z.exe',
  'C:\\Program Files (x86)\\7-Zip\\7z.exe',
  '7z.exe',
];

const SFX_CANDIDATES = [
  'C:\\Program Files\\7-Zip\\7z.sfx',
  'C:\\Program Files (x86)\\7-Zip\\7z.sfx',
];

const ISCC_CANDIDATES = [
  path.join(process.env.LOCALAPPDATA || '', 'Programs', 'Inno Setup 6', 'ISCC.exe'),
  'C:\\Program Files (x86)\\Inno Setup 6\\ISCC.exe',
  'C:\\Program Files\\Inno Setup 6\\ISCC.exe',
  'ISCC.exe',
];

function findExecutable(candidates, label) {
  for (const c of candidates) {
    if (!c) continue;
    if (c.includes('\\') && fs.existsSync(c)) return c;
    const probe = spawnSync(c, ['--help'], { encoding: 'utf8' });
    if (!probe.error) return c;
  }
  throw new Error(`Cannot find ${label}`);
}

function run(cmd, args, cwd = ROOT_DIR) {
  console.log(`> ${cmd} ${args.join(' ')}`);
  const res = spawnSync(cmd, args, { cwd, stdio: 'inherit' });
  if (res.status !== 0) {
    throw new Error(`${cmd} exited with code ${res.status}`);
  }
}

function ensureUtf8Bom(filePath) {
  const buf = fs.readFileSync(filePath);
  if (buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) return;
  const bom = Buffer.from([0xef, 0xbb, 0xbf]);
  fs.writeFileSync(filePath, Buffer.concat([bom, buf]));
}

function main() {
  const { distDir } = buildApp();
  const distFolderName = path.basename(distDir);
  const distParentDir = path.dirname(distDir);

  fs.mkdirSync(RELEASE_DIR, { recursive: true });
  for (const f of fs.readdirSync(RELEASE_DIR)) {
    fs.rmSync(path.join(RELEASE_DIR, f), { recursive: true, force: true });
  }

  const sevenZip = findExecutable(SEVEN_ZIP_CANDIDATES, '7z.exe');
  const sfxModule = SFX_CANDIDATES.find((p) => fs.existsSync(p));
  if (!sfxModule) {
    throw new Error('Cannot find 7z.sfx in 7-Zip installation.');
  }
  const iscc = findExecutable(ISCC_CANDIDATES, 'ISCC.exe (Inno Setup 6)');

  const zipPath = path.join(RELEASE_DIR, '字幕烧录工坊-v1.0.0-win-x64-portable.zip');
  const sfxPath = path.join(RELEASE_DIR, '字幕烧录工坊-v1.0.0-win-x64-portable-sfx.exe');
  const setupPath = path.join(RELEASE_DIR, '字幕烧录工坊-v1.0.0-win-x64-Setup.exe');

  console.log('\n[1/3] Building portable ZIP...');
  run(sevenZip, ['a', '-tzip', '-mx=9', zipPath, distFolderName], distParentDir);

  console.log('\n[2/3] Building portable self-extracting EXE...');
  run(sevenZip, ['a', `-sfx${sfxModule}`, '-mx=9', sfxPath, distFolderName], distParentDir);

  console.log('\n[3/3] Building Inno Setup installer EXE...');
  ensureUtf8Bom(ISS_PATH);
  run(iscc, [ISS_PATH], __dirname);

  console.log('\n=== RELEASE ARTIFACTS ===');
  for (const artifact of [setupPath, zipPath, sfxPath]) {
    if (!fs.existsSync(artifact)) {
      throw new Error(`Missing expected release artifact: ${artifact}`);
    }
    const mb = (fs.statSync(artifact).size / (1024 * 1024)).toFixed(2);
    console.log(`${path.basename(artifact)}: ${mb} MB`);
  }
}

main();
