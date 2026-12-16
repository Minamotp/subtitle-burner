# 字幕烧录工坊 (Subtitle Burner Studio)

一款基于 **Node.js + Electron + FFmpeg (`libass`)** 的 Windows 桌面端内嵌字幕批量硬压（烧录）工具。

支持自动识别影视文件（MKV / MP4 / MOV 等）中的多条内嵌字幕轨道，提供实时画面预览、鼠标拖拽定位字幕位置、字体/大小/粗细/描边/阴影/颜色等样式编辑，以及硬件加速批量烧录。

---

## 核心特性

- **批量导入与轨道匹配**：支持多文件导入、整文件夹扫描导入、粘贴路径导入；支持一键按语言规则批量匹配字幕轨（简体中文优先 / 繁体中文 / 英语 / 第一条），也可为单个文件单独指定字幕轨道。
- **实时画面预览与拖拽定位**：
  - 按原片宽高比实时抽取视频帧预览，同步加载当前时间点对应的真实字幕台词。
  - 支持直接在视频画面上**鼠标拖拽字幕位置**（带水平/垂直居中吸附参考线），也支持“底部居中 / 底部安全区 / 顶部居中 / 画面正中”快捷预设与 X/Y 百分比微调。
- **丰富的字幕样式编辑**：
  - 自动读取系统已安装字体（中文字体优先置顶，支持关键字检索）。
  - 支持字号（含按视频分辨率自动适配）、粗细（常规/加粗）、文字颜色、描边颜色与粗细、阴影深度、字距、不透明度调整。
- **硬件加速与快速试烧**：
  - 自动探测本机可用的硬件编码器（NVIDIA NVENC / Intel QSV / AMD AMF）或 CPU 软编（`libx264` / `libx265`）。
  - 支持 MKV（无损保留原多音轨）与 MP4 封装，支持自定义 CRF/CQ 画质与输出目录。
  - 支持**“仅烧录预览片段”**快速试烧，先验证 20 秒成片效果再全片批量压制。

---

## 下载与使用（Windows x64）

前往本仓库的 **Releases** 页面下载成品包（已内置 `ffmpeg.exe` 与 `ffprobe.exe`，**无需额外配置环境，开箱即用**）：

1. **`字幕烧录工坊-v1.0.0-win-x64-Setup.exe`**（安装包模式）
   - 标准 Windows 安装向导，支持自定义安装目录、创建桌面快捷方式与开始菜单入口，自带卸载程序。
2. **`字幕烧录工坊-v1.0.0-win-x64-portable.zip`**（绿色便携压缩包）
   - 解压后直接双击 `字幕烧录工坊.exe` 即可运行，不写系统注册表。
3. **`字幕烧录工坊-v1.0.0-win-x64-portable-sfx.exe`**（单文件自解压便携版）
   - 单个可执行文件，运行后自动解压到指定目录或临时目录并打开软件。

---

## 本地开发与打包构建

### 环境要求
- Node.js >= 18
- FFmpeg & FFprobe（开发模式下会自动检索 `PATH` 或 WinGet 安装目录；执行发布打包会自动将本机 FFmpeg 内置进产物）
- 构建安装包与压缩包需安装：
  - [7-Zip](https://www.7-zip.org/)
  - [Inno Setup 6](https://jrsoftware.org/isinfo.php)

### 常用命令

```bash
# 安装开发依赖（Electron）
npm install

# 以网页模式启动（无 Electron 窗口，访问 http://127.0.0.1:3456）
npm run start:web

# 以 Electron 桌面窗口模式启动
npm start

# 构建瘦身后的便携桌面程序目录（dist/字幕烧录工坊/）
npm run build:exe

# 一键构建全部发布产物（便携 .zip / 自解压便携 .exe / Setup 安装包）到 release/
npm run build:release
```

---

## 目录说明

- `electron-main.js`：Electron 桌面主进程（窗口管理、原生文件选择对话框、自检模式）
- `server.js`：内嵌 HTTP 服务与批量任务调度队列
- `lib/ffmpeg.js`：FFmpeg/FFprobe 路径解析、硬件编码器探测、抽帧与烧录执行
- `lib/subtitle.js`：SRT/ASS 字幕解析、默认轨道匹配、样式化 ASS 脚本生成
- `lib/system.js`：系统字体枚举、媒体文件扫描
- `public/`：前端可视化编辑器页面
- `scripts/`：打包与 Inno Setup 安装包构建脚本

## License

[MIT](./LICENSE)
