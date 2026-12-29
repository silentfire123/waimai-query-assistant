'use strict';
const { contextBridge, ipcRenderer } = require('electron');

const api = {
  getState: () => ipcRenderer.invoke('dw:get-state'),
  setOpacity: value => ipcRenderer.invoke('dw:set-opacity', value),
  setPinMode: mode => ipcRenderer.invoke('dw:set-pin-mode', mode),
  toggleCollapse: collapsed => ipcRenderer.invoke('dw:toggle-collapse', collapsed),
  moveBy: (dx, dy) => ipcRenderer.send('dw:move-by', { dx, dy }),
  minimizeToTray: () => ipcRenderer.invoke('dw:minimize-tray'),
  setAutoLaunch: enabled => ipcRenderer.invoke('dw:set-auto-launch', enabled),
  onStateChange: handler => {
    const listener = (_event, state) => handler(state);
    ipcRenderer.on('dw:state', listener);
    return () => ipcRenderer.removeListener('dw:state', listener);
  },
};

contextBridge.exposeInMainWorld('desktopWidget', api);

const PIN_LABELS = {
  normal: '窗口：普通',
  top: '窗口：置顶',
  desktop: '窗口：贴桌面',
};
const PIN_ORDER = ['normal', 'top', 'desktop'];

function installDesktopChrome() {
  if (document.getElementById('dw-titlebar')) return;
  document.documentElement.classList.add('desktop-widget-mode');

  if (!document.querySelector('link[href="/desktop-widget.css"]')) {
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = '/desktop-widget.css';
    document.head.appendChild(link);
  }

  // 把原有页面内容包进可独立滚动的容器，保证顶部拖动条始终固定；#back-to-top 保留在 body 下确保 fixed 固定。
  const backToTop = document.getElementById('back-to-top');
  const scrollRoot = document.createElement('div');
  scrollRoot.className = 'dw-scroll-root';
  while (document.body.firstChild) {
    const child = document.body.firstChild;
    if (child === backToTop) {
      document.body.removeChild(child);
    } else {
      scrollRoot.appendChild(child);
    }
  }

  const bar = document.createElement('div');
  bar.id = 'dw-titlebar';
  bar.className = 'dw-titlebar';

  const title = document.createElement('span');
  title.className = 'dw-drag-title';
  const dot = document.createElement('span');
  dot.className = 'dw-drag-dot';
  const titleText = document.createElement('span');
  titleText.textContent = '外卖查询小组件';
  title.append(dot, titleText);

  const controls = document.createElement('div');
  controls.className = 'dw-controls';

  const pinBtn = document.createElement('button');
  pinBtn.type = 'button';
  pinBtn.className = 'dw-btn';
  pinBtn.title = '切换层级：普通 / 置顶 / 贴桌面';
  pinBtn.textContent = PIN_LABELS.normal;

  const opacityWrap = document.createElement('label');
  opacityWrap.className = 'dw-opacity-wrap';
  opacityWrap.title = '调整窗口不透明度';
  const opacityText = document.createElement('span');
  opacityText.textContent = '100%';
  const opacitySlider = document.createElement('input');
  opacitySlider.type = 'range';
  opacitySlider.className = 'dw-opacity-slider';
  opacitySlider.min = '50';
  opacitySlider.max = '100';
  opacitySlider.step = '5';
  opacitySlider.value = '100';
  opacityWrap.append(opacityText, opacitySlider);

  const ballBtn = document.createElement('button');
  ballBtn.type = 'button';
  ballBtn.className = 'dw-btn';
  ballBtn.title = '缩成桌面迷你悬浮球';
  ballBtn.textContent = '悬浮球';

  const trayBtn = document.createElement('button');
  trayBtn.type = 'button';
  trayBtn.className = 'dw-btn dw-close';
  trayBtn.title = '隐藏到右下角系统托盘';
  trayBtn.textContent = '托盘';

  controls.append(pinBtn, opacityWrap, ballBtn, trayBtn);
  bar.append(title, controls);

  // 迷你悬浮球（参考蚕豆「小豆子」模式：支持拖拽定位，轻点展开）
  const ball = document.createElement('button');
  ball.id = 'dw-floating-ball';
  ball.type = 'button';
  ball.title = '外卖查询助手：点击展开，拖动换位置';
  ball.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9h16l-1.5 11H5.5L4 9Z"/><path d="M9 9V7a3 3 0 0 1 6 0v2"/></svg><span>外卖</span>';

  document.body.append(bar, scrollRoot, ball);
  if (backToTop) document.body.append(backToTop);
  window.dispatchEvent(new Event('dw-scroll-root-ready'));

  let currentState = { opacity: 1, pinMode: 'normal', collapsed: false, autoLaunch: false };

  function applyState(next) {
    if (!next || typeof next !== 'object') return;
    currentState = { ...currentState, ...next };
    const pct = Math.round((currentState.opacity ?? 1) * 100);
    opacitySlider.value = String(pct);
    opacityText.textContent = `${pct}%`;
    pinBtn.textContent = PIN_LABELS[currentState.pinMode] || PIN_LABELS.normal;
    pinBtn.classList.toggle('is-active', currentState.pinMode !== 'normal');
    document.documentElement.classList.toggle('desktop-widget-collapsed', Boolean(currentState.collapsed));
  }

  pinBtn.addEventListener('click', () => {
    const idx = PIN_ORDER.indexOf(currentState.pinMode);
    const nextMode = PIN_ORDER[(idx + 1) % PIN_ORDER.length];
    api.setPinMode(nextMode).then(applyState).catch(() => {});
  });

  opacitySlider.addEventListener('input', () => {
    const pct = Number(opacitySlider.value);
    opacityText.textContent = `${pct}%`;
    api.setOpacity(pct / 100).catch(() => {});
  });

  ballBtn.addEventListener('click', () => {
    api.toggleCollapse(true).then(applyState).catch(() => {});
  });

  trayBtn.addEventListener('click', () => {
    api.minimizeToTray().catch(() => {});
  });

  // 悬浮球拖拽 vs 点击区分（移动超过 5px 视为拖拽，否则视为点击展开）
  let dragging = false;
  let moved = false;
  let lastX = 0;
  let lastY = 0;
  ball.addEventListener('mousedown', e => {
    if (e.button !== 0) return;
    dragging = true;
    moved = false;
    lastX = e.screenX;
    lastY = e.screenY;
  });
  window.addEventListener('mousemove', e => {
    if (!dragging) return;
    const dx = e.screenX - lastX;
    const dy = e.screenY - lastY;
    if (!moved && Math.hypot(dx, dy) < 5) return;
    moved = true;
    lastX = e.screenX;
    lastY = e.screenY;
    api.moveBy(dx, dy);
  });
  window.addEventListener('mouseup', () => {
    if (!dragging) return;
    const wasMoved = moved;
    dragging = false;
    moved = false;
    if (!wasMoved) {
      api.toggleCollapse(false).then(applyState).catch(() => {});
    }
  });

  api.onStateChange(applyState);
  api.getState().then(applyState).catch(() => {});
}

window.addEventListener('DOMContentLoaded', installDesktopChrome);
