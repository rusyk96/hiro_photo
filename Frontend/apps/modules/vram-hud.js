/**
 * Dev-инструмент для мониторинга VRAM в реальном времени (Оптимизированный)
 */
/**
 * Dev-инструмент для мониторинга VRAM (Гарантированное отображение)
 */
export class VramMonitor {
  constructor() {
    this.hudElement = null;
    this.intervalId = null;
    this.rafId = null;
    this.frameCount = 0;
    this.lastFpsTime = performance.now();
    this.currentFps = 0;
    this._onDomReady = () => this.init();

    if (document.body) {
      this.init();
    } else {
      window.addEventListener('DOMContentLoaded', this._onDomReady, { once: true });
    }
  }

  init() {
    this.createHud();
    this.startFpsLoop();
    this.startHudLoop();
  }

  createHud() {
    const oldHud = document.getElementById('vram-monitor-hud');
    if (oldHud) oldHud.remove();

    this.hudElement = document.createElement('div');
    this.hudElement.id = 'vram-monitor-hud';
    this.hudElement.style.cssText = `
      position: fixed !important;
      bottom: 24px !important;
      right: 24px !important;
      background: rgba(10, 10, 10, 0.9) !important;
      backdrop-filter: blur(12px) !important;
      -webkit-backdrop-filter: blur(12px) !important;
      border: 1px solid rgba(255, 255, 255, 0.2) !important;
      color: #00ff88 !important;
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace !important;
      font-size: 12px !important;
      line-height: 1.4 !important;
      padding: 10px 14px !important;
      border-radius: 12px !important;
      z-index: 2147483647 !important;
      pointer-events: none !important;
      box-shadow: 0 10px 30px rgba(0,0,0,0.8) !important;
      display: flex !important;
      flex-direction: column !important;
      gap: 4px !important;
      user-select: none !important;
    `;

    document.body.appendChild(this.hudElement);
  }

  startFpsLoop() {
    const tick = (now) => {
      this.frameCount++;
      const elapsed = now - this.lastFpsTime;

      if (elapsed >= 500) {
        this.currentFps = Math.round((this.frameCount * 1000) / elapsed);
        this.frameCount = 0;
        this.lastFpsTime = now;
      }

      this.rafId = requestAnimationFrame(tick);
    };

    this.rafId = requestAnimationFrame(tick);
  }

  calculateVram() {
    const imgs = document.getElementsByClassName('gallery-img');
    let activeCount = 0;
    let totalBytes = 0;

    for (let i = 0; i < imgs.length; i++) {
      const img = imgs[i];
      const src = img.getAttribute('src');

      if (src && !src.startsWith('data:image/gif') && src !== '') {
        activeCount++;
        const width = img.naturalWidth || 640;
        const height = img.naturalHeight || 480;
        totalBytes += width * height * 4 * 1.33;
      }
    }

    const totalMB = (totalBytes / (1024 * 1024)).toFixed(1);
    return { count: activeCount, mb: Number(totalMB), mbLabel: totalMB };
  }

  startHudLoop() {
    const update = () => {
      const { count, mb, mbLabel } = this.calculateVram();
      const fps = this.currentFps;

      let vramColor = '#00ff88';
      if (mb > 200) vramColor = '#ffb700';
      if (mb > 350) vramColor = '#ff4444';

      let fpsColor = '#00ff88';
      if (fps < 50) fpsColor = '#ffb700';
      if (fps < 30) fpsColor = '#ff4444';

      if (this.hudElement) {
        this.hudElement.innerHTML = `
          <div style="font-weight:600; color:#fff; margin-bottom:2px; font-size:11px; opacity:0.6;">VRAM & FPS MONITOR</div>
          <div><span style="color:#aaa">FPS:</span> <b style="color:${fpsColor}">${fps}</b></div>
          <div><span style="color:#aaa">Active Imgs:</span> <b style="color:#fff">${count}</b></div>
          <div><span style="color:#aaa">Est. VRAM:</span> <b style="color:${vramColor}">${mbLabel} MB</b></div>
        `;
      }
    };

    update();
    this.intervalId = setInterval(update, 500);
  }

  destroy() {
    window.removeEventListener('DOMContentLoaded', this._onDomReady);
    if (this.rafId) cancelAnimationFrame(this.rafId);
    if (this.intervalId) clearInterval(this.intervalId);
    if (this.hudElement) this.hudElement.remove();
  }
}

