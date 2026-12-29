import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { app, BrowserWindow, Tray, Menu, nativeImage, ipcMain, screen } from 'electron';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const assetPath = name => path.join(__dirname.replace(/app\.asar$/, 'app.asar.unpacked'), 'assets', name);
const BALL_SIZE = 64;
const DEFAULT_WIDTH = 440;
const DEFAULT_HEIGHT = 700;
const MIN_WIDTH = 360;
const MIN_HEIGHT = 460;

// 单实例锁：重复双击直接唤起现有窗口。
if (!app.requestSingleInstanceLock()) {
  app.quit();
  process.exit(0);
}

const coreDir = app.isPackaged
  ? path.join(process.resourcesPath, 'app-core')
  : path.resolve(__dirname, '..');

const dataDir = app.isPackaged
  ? path.join(app.getPath('userData'), 'data')
  : path.join(coreDir, 'data');

const widgetStateFile = path.join(dataDir, 'desktop-widget.json');

let mainWindow = null;
let tray = null;
let server = null;
let isQuitting = false;
let saveTimer = null;

let widgetState = {
  opacity: 0.96,
  pinMode: 'normal', // 'normal' | 'top' | 'desktop'
  collapsed: false,
  bounds: null,
  ballPos: null,
};

async function loadWidgetState() {
  try {
    const raw = await fs.readFile(widgetStateFile, 'utf8');
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object') {
      if (typeof parsed.opacity === 'number' && parsed.opacity >= 0.5 && parsed.opacity <= 1) widgetState.opacity = parsed.opacity;
      if (['normal', 'top', 'desktop'].includes(parsed.pinMode)) widgetState.pinMode = parsed.pinMode;
      if (typeof parsed.collapsed === 'boolean') widgetState.collapsed = parsed.collapsed;
      if (parsed.bounds && typeof parsed.bounds === 'object') widgetState.bounds = parsed.bounds;
      if (parsed.ballPos && typeof parsed.ballPos === 'object') widgetState.ballPos = parsed.ballPos;
    }
  } catch { /* 首次启动使用默认窗口位置和设置 */ }
}

function scheduleSaveState() {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(async () => {
    try {
      await fs.mkdir(dataDir, { recursive: true });
      const tmp = widgetStateFile + '.tmp';
      await fs.writeFile(tmp, JSON.stringify(widgetState, null, 2) + '\n');
      await fs.rename(tmp, widgetStateFile);
    } catch { /* 忽略持久化偶发失败 */ }
  }, 200);
}

const loginItemExePath = () => process.env.PORTABLE_EXECUTABLE_FILE || process.execPath;

function clampRect(rect, fallbackWidth, fallbackHeight) {
  const work = (Number.isFinite(rect?.x) && Number.isFinite(rect?.y))
    ? screen.getDisplayMatching({
        x: Math.round(rect.x),
        y: Math.round(rect.y),
        width: Math.round(rect.width || fallbackWidth),
        height: Math.round(rect.height || fallbackHeight),
      }).workArea
    : screen.getPrimaryDisplay().workArea;
  const width = Math.max(MIN_WIDTH, Math.min(rect?.width || fallbackWidth, work.width));
  const height = Math.max(MIN_HEIGHT, Math.min(rect?.height || fallbackHeight, work.height));
  const rawX = Number.isFinite(rect?.x) ? rect.x : work.x + work.width - width - 20;
  const rawY = Number.isFinite(rect?.y) ? rect.y : work.y + 24;
  const x = Math.max(work.x, Math.min(rawX, work.x + work.width - width));
  const y = Math.max(work.y, Math.min(rawY, work.y + work.height - height));
  return { x: Math.round(x), y: Math.round(y), width: Math.round(width), height: Math.round(height) };
}

function clampBallPos(pos) {
  const work = (Number.isFinite(pos?.x) && Number.isFinite(pos?.y))
    ? screen.getDisplayNearestPoint({ x: Math.round(pos.x), y: Math.round(pos.y) }).workArea
    : screen.getPrimaryDisplay().workArea;
  const rawX = Number.isFinite(pos?.x) ? pos.x : work.x + work.width - BALL_SIZE - 24;
  const rawY = Number.isFinite(pos?.y) ? pos.y : work.y + work.height - BALL_SIZE - 40;
  const x = Math.max(work.x, Math.min(rawX, work.x + work.width - BALL_SIZE));
  const y = Math.max(work.y, Math.min(rawY, work.y + work.height - BALL_SIZE));
  return { x: Math.round(x), y: Math.round(y) };
}

function getAutoLaunch() {
  try {
    return Boolean(app.getLoginItemSettings({ path: loginItemExePath() }).openAtLogin);
  } catch {
    return false;
  }
}

function publicState() {
  return {
    opacity: widgetState.opacity,
    pinMode: widgetState.pinMode,
    collapsed: widgetState.collapsed,
    autoLaunch: getAutoLaunch(),
  };
}

function broadcastState() {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('dw:state', publicState());
  }
  rebuildTrayMenu();
}

function applyPinMode(mode) {
  if (!['normal', 'top', 'desktop'].includes(mode)) return;
  widgetState.pinMode = mode;
  if (mainWindow && !mainWindow.isDestroyed() && !widgetState.collapsed) {
    if (mode === 'top') {
      mainWindow.setAlwaysOnTop(true, 'floating');
      mainWindow.setSkipTaskbar(false);
    } else if (mode === 'desktop') {
      mainWindow.setAlwaysOnTop(false);
      mainWindow.setSkipTaskbar(true);
    } else {
      mainWindow.setAlwaysOnTop(false);
      mainWindow.setSkipTaskbar(false);
    }
  }
  scheduleSaveState();
  broadcastState();
}

function applyOpacity(value) {
  const clamped = Math.max(0.5, Math.min(1, Number(value) || 1));
  widgetState.opacity = Math.round(clamped * 100) / 100;
  if (mainWindow && !mainWindow.isDestroyed() && !widgetState.collapsed) {
    mainWindow.setOpacity(widgetState.opacity);
  }
  scheduleSaveState();
  broadcastState();
}

function applyCollapse(collapsed) {
  const next = Boolean(collapsed);
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (next === widgetState.collapsed) {
    if (!mainWindow.isVisible()) mainWindow.show();
    broadcastState();
    return;
  }
  if (next) {
    // 折叠前记住当前展开尺寸和位置
    const b = mainWindow.getBounds();
    if (b.width >= MIN_WIDTH && b.height >= MIN_HEIGHT) widgetState.bounds = b;
    widgetState.collapsed = true;
    const pos = clampBallPos(widgetState.ballPos);
    mainWindow.setMinimumSize(BALL_SIZE, BALL_SIZE);
    mainWindow.setResizable(false);
    mainWindow.setAlwaysOnTop(true, 'floating');
    mainWindow.setSkipTaskbar(true);
    mainWindow.setOpacity(1);
    mainWindow.setBounds({ x: pos.x, y: pos.y, width: BALL_SIZE, height: BALL_SIZE }, false);
    if (!mainWindow.isVisible()) mainWindow.show();
  } else {
    const b = mainWindow.getBounds();
    widgetState.ballPos = { x: b.x, y: b.y };
    widgetState.collapsed = false;
    const expanded = clampRect(widgetState.bounds, DEFAULT_WIDTH, DEFAULT_HEIGHT);
    mainWindow.setMinimumSize(MIN_WIDTH, MIN_HEIGHT);
    mainWindow.setResizable(true);
    mainWindow.setBounds(expanded, false);
    mainWindow.setOpacity(widgetState.opacity);
    applyPinMode(widgetState.pinMode);
    mainWindow.show();
    mainWindow.focus();
  }
  scheduleSaveState();
  broadcastState();
}

function showMainWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (widgetState.collapsed) {
    applyCollapse(false);
  } else {
    mainWindow.show();
    mainWindow.focus();
  }
}

function rebuildTrayMenu() {
  if (!tray) return;
  const st = publicState();
  const menu = Menu.buildFromTemplate([
    { label: '打开外卖查询小组件', click: () => showMainWindow() },
    {
      label: st.collapsed ? '展开主窗口' : '缩成迷你悬浮球',
      click: () => applyCollapse(!widgetState.collapsed),
    },
    { type: 'separator' },
    {
      label: '窗口层级',
      submenu: [
        { label: '普通窗口', type: 'radio', checked: st.pinMode === 'normal', click: () => applyPinMode('normal') },
        { label: '始终置顶', type: 'radio', checked: st.pinMode === 'top', click: () => applyPinMode('top') },
        { label: '贴桌面模式（隐藏任务栏图标）', type: 'radio', checked: st.pinMode === 'desktop', click: () => applyPinMode('desktop') },
      ],
    },
    {
      label: '不透明度',
      submenu: [100, 95, 85, 75, 60].map(pct => ({
        label: `${pct}%`,
        type: 'radio',
        checked: Math.round(st.opacity * 100) === pct,
        click: () => applyOpacity(pct / 100),
      })),
    },
    {
      label: '开机自动启动',
      type: 'checkbox',
      checked: st.autoLaunch,
      click: item => {
        try {
          app.setLoginItemSettings({ openAtLogin: item.checked, path: loginItemExePath() });
        } catch { /* 非打包开发模式忽略 */ }
        broadcastState();
      },
    },
    { type: 'separator' },
    { label: '隐藏到托盘', click: () => mainWindow?.hide() },
    {
      label: '退出外卖查询助手',
      click: () => {
        isQuitting = true;
        app.quit();
      },
    },
  ]);
  tray.setContextMenu(menu);
}

function createTray() {
  const icon = nativeImage.createFromPath(assetPath('tray.png'));
  tray = new Tray(icon);
  tray.setToolTip('外卖查询助手 · 桌面小组件');
  tray.on('click', () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    if (mainWindow.isVisible() && !widgetState.collapsed) {
      mainWindow.hide();
    } else {
      showMainWindow();
    }
  });
  rebuildTrayMenu();
}

async function startLocalBackend() {
  const serverModuleUrl = pathToFileURL(path.join(coreDir, 'server.mjs')).href;
  const { createApp } = await import(serverModuleUrl);
  server = await createApp({ dataDir });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  return `http://127.0.0.1:${server.address().port}`;
}

async function createWindow(url) {
  const initialBounds = widgetState.collapsed
    ? { ...clampBallPos(widgetState.ballPos), width: BALL_SIZE, height: BALL_SIZE }
    : clampRect(widgetState.bounds, DEFAULT_WIDTH, DEFAULT_HEIGHT);

  mainWindow = new BrowserWindow({
    x: initialBounds.x,
    y: initialBounds.y,
    width: initialBounds.width,
    height: initialBounds.height,
    minWidth: widgetState.collapsed ? BALL_SIZE : MIN_WIDTH,
    minHeight: widgetState.collapsed ? BALL_SIZE : MIN_HEIGHT,
    frame: false,
    transparent: true,
    resizable: !widgetState.collapsed,
    hasShadow: true,
    skipTaskbar: widgetState.collapsed || widgetState.pinMode === 'desktop',
    alwaysOnTop: widgetState.collapsed || widgetState.pinMode === 'top',
    icon: assetPath('icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  if (!widgetState.collapsed) {
    mainWindow.setOpacity(widgetState.opacity);
  }

  const persistMove = () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    const b = mainWindow.getBounds();
    if (widgetState.collapsed) widgetState.ballPos = { x: b.x, y: b.y };
    else if (b.width >= MIN_WIDTH && b.height >= MIN_HEIGHT) widgetState.bounds = b;
    scheduleSaveState();
  };
  mainWindow.on('move', persistMove);
  mainWindow.on('resize', persistMove);

  mainWindow.on('close', event => {
    if (!isQuitting) {
      event.preventDefault();
      mainWindow.hide();
    }
  });

  await mainWindow.loadURL(url);
  broadcastState();
}

ipcMain.handle('dw:get-state', () => publicState());
ipcMain.handle('dw:set-opacity', (_e, value) => { applyOpacity(value); return publicState(); });
ipcMain.handle('dw:set-pin-mode', (_e, mode) => { applyPinMode(mode); return publicState(); });
ipcMain.handle('dw:toggle-collapse', (_e, collapsed) => { applyCollapse(collapsed); return publicState(); });
ipcMain.handle('dw:minimize-tray', () => { mainWindow?.hide(); return publicState(); });
ipcMain.handle('dw:set-auto-launch', (_e, enabled) => {
  try { app.setLoginItemSettings({ openAtLogin: Boolean(enabled), path: loginItemExePath() }); } catch {}
  broadcastState();
  return publicState();
});
ipcMain.on('dw:move-by', (_e, { dx, dy }) => {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  const b = mainWindow.getBounds();
  const nx = Math.round(b.x + (Number(dx) || 0));
  const ny = Math.round(b.y + (Number(dy) || 0));
  mainWindow.setPosition(nx, ny, false);
});

app.on('second-instance', () => showMainWindow());

app.whenReady().then(async () => {
  await loadWidgetState();
  const url = await startLocalBackend();
  createTray();
  await createWindow(url);
  if (process.argv.includes('--smoke-test')) {
    console.log('DESKTOP_WIDGET_SMOKE_OK ' + url);
    setTimeout(() => {
      isQuitting = true;
      app.quit();
    }, 1200);
  }
}).catch(err => {
  console.error('桌面小组件启动失败：', err);
  isQuitting = true;
  app.quit();
});

app.on('before-quit', () => {
  isQuitting = true;
  if (server) {
    try { server.close(); } catch {}
  }
});
