'use strict';

const os = require('os');
const path = require('path');
const { app, BrowserWindow, dialog, Menu } = require('electron');
const { startServer } = require('./server');

const isSelfTest = process.argv.includes('--self-test');
let serverHandle = null;
let mainWindow = null;

function createDialogs(getParentWindow) {
  return {
    async openFileDialog() {
      const result = await dialog.showOpenDialog(getParentWindow(), {
        title: '选择要导入的视频文件 (可多选)',
        properties: ['openFile', 'multiSelections'],
        filters: [
          {
            name: '视频文件',
            extensions: ['mkv', 'mp4', 'mov', 'avi', 'ts', 'm2ts', 'webm', 'flv', 'wmv'],
          },
          { name: '所有文件', extensions: ['*'] },
        ],
      });
      return result.canceled ? [] : result.filePaths;
    },
    async openFolderDialog() {
      const result = await dialog.showOpenDialog(getParentWindow(), {
        title: '选择包含影视文件的文件夹',
        properties: ['openDirectory'],
      });
      return result.canceled || !result.filePaths.length ? null : result.filePaths[0];
    },
    async openOutputFolderDialog() {
      const result = await dialog.showOpenDialog(getParentWindow(), {
        title: '选择输出文件夹',
        properties: ['openDirectory', 'createDirectory'],
      });
      return result.canceled || !result.filePaths.length ? null : result.filePaths[0];
    },
  };
}

async function boot() {
  Menu.setApplicationMenu(null);

  const videosDir = app.getPath('videos') || app.getPath('desktop');
  const defaultOutputDir = path.join(videosDir, 'SubtitleBurnerOutput');
  const tempDir = path.join(os.tmpdir(), 'subtitle-burner-temp');

  serverHandle = await startServer({
    port: 0,
    publicDir: path.join(__dirname, 'public'),
    tempDir,
    defaultOutputDir,
    dialogs: createDialogs(() => mainWindow),
  });

  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1100,
    minHeight: 720,
    show: !isSelfTest,
    title: '字幕烧录工坊',
    backgroundColor: '#0d1117',
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  if (isSelfTest) {
    mainWindow.webContents.once('did-finish-load', async () => {
      try {
        const title = mainWindow.getTitle();
        const res = await fetch(`${serverHandle.url}/api/system/info`);
        const info = await res.json();
        if (!res.ok || !info.ffmpegOk) {
          throw new Error(`System info check failed: ${JSON.stringify(info)}`);
        }
        if (title !== '字幕烧录工坊 - 内嵌字幕批量硬压工具') {
          throw new Error(`Unexpected window title: ${title}`);
        }
        console.log('ELECTRON_EXE_SELF_TEST_PASSED', {
          title,
          url: serverHandle.url,
          ffmpegPath: info.ffmpegPath,
          ffprobePath: info.ffprobePath,
          defaultEncoder: info.defaultEncoder,
          fontCount: info.fonts.length,
        });
        await serverHandle.close();
        app.exit(0);
      } catch (err) {
        console.error('ELECTRON_EXE_SELF_TEST_FAILED:', err);
        if (serverHandle) await serverHandle.close();
        app.exit(1);
      }
    });
  }

  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  await mainWindow.loadURL(serverHandle.url);
}

app.whenReady().then(boot).catch(async (err) => {
  console.error('Failed to launch app:', err);
  if (serverHandle) {
    try {
      await serverHandle.close();
    } catch (_) {
      // ignore
    }
  }
  app.exit(1);
});

app.on('window-all-closed', async () => {
  if (serverHandle) {
    try {
      await serverHandle.close();
    } catch (_) {
      // ignore
    }
  }
  app.quit();
});
