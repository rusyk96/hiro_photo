// bento/chunk-window-streamer.js

const DEFAULT_CHUNK_SIZE = 20;
const DEFAULT_PRELOAD_RADIUS = 2; // активный + 2 сверху + 2 снизу (до 5 чанков)
const HEIGHT_CACHE_PREFIX = 'bento_chunk_heights_v1:';

export class ChunkWindowStreamer {
  constructor({
    container,
    items = [],
    isMobile = false,
    chunkSize = DEFAULT_CHUNK_SIZE,
    preloadRadius = DEFAULT_PRELOAD_RADIUS,
    cacheKey = '',
    renderChunkHtml,
    onMountChunk,
    onEvictChunk,
    onActiveChunkChange
  }) {
    this.container = container;
    this.items = items;
    this.isMobile = isMobile;
    this.chunkSize = chunkSize;
    this.preloadRadius = preloadRadius;
    this.cacheKey = cacheKey;

    this.renderChunkHtml = renderChunkHtml;
    this.onMountChunk = onMountChunk;
    this.onEvictChunk = onEvictChunk;
    this.onActiveChunkChange = onActiveChunkChange;

    this.totalChunks = Math.ceil(items.length / chunkSize);
    this.mountedChunks = new Set();
    this.measuredHeights = new Map();
    this.estimatedHeights = this._computeInitialEstimates();
    this._saveTimer = null;

    this.activeChunk = 0;
    this.isLocked = false;
    this.isCompensating = false;
    this.skipNextScrollFrame = false;
    this.scrollRaf = null;
    this.resizeObserver = null;

    this._handleScroll = this._handleScroll.bind(this);
    this._handleResizeEntry = this._handleResizeEntry.bind(this);

    this._loadCachedHeights();
  }

  _getStorageKey() {
    const widthBucket = Math.round((this.container?.clientWidth || window.innerWidth || 0) / 16);
    const tailSig = this.items.length
      ? `${this.items[0]?.id ?? ''}:${this.items[this.items.length - 1]?.id ?? ''}`
      : '';
    const base = this.cacheKey || tailSig;
    return `${HEIGHT_CACHE_PREFIX}${this.items.length}:${this.chunkSize}:${this.isMobile ? 'm' : 'd'}:${widthBucket}:${base}`;
  }

  _loadCachedHeights() {
    if (typeof sessionStorage === 'undefined' || this.totalChunks === 0) return;

    try {
      const raw = sessionStorage.getItem(this._getStorageKey());
      if (!raw) return;

      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return;

      for (let i = 0; i < Math.min(parsed.length, this.totalChunks); i++) {
        const h = Number(parsed[i]);
        if (Number.isFinite(h) && h > 100) {
          const rounded = Math.round(h);
          this.measuredHeights.set(i, rounded);
          this.estimatedHeights[i] = rounded;
        }
      }
    } catch {
      // Игнорируем ошибки доступа к sessionStorage / приватного режима
    }
  }

  _scheduleSaveHeights() {
    if (typeof sessionStorage === 'undefined' || this._saveTimer) return;

    this._saveTimer = setTimeout(() => {
      this._saveTimer = null;
      try {
        const arr = new Array(this.totalChunks);
        for (let i = 0; i < this.totalChunks; i++) {
          arr[i] = this.measuredHeights.get(i) ?? this.estimatedHeights[i] ?? 0;
        }
        sessionStorage.setItem(this._getStorageKey(), JSON.stringify(arr));
      } catch {
        // Игнорируем переполнение квоты или ограничения Safari
      }
    }, 150);
  }

  _recordHeight(chunkIdx, height) {
    if (!Number.isFinite(height) || height <= 0) return;
    const rounded = Math.round(height);
    const prev = this.measuredHeights.get(chunkIdx);
    this.measuredHeights.set(chunkIdx, rounded);
    this.estimatedHeights[chunkIdx] = rounded;
    if (prev !== rounded) {
      this._scheduleSaveHeights();
    }
  }

  _computeInitialEstimates() {
    const estimates = new Array(this.totalChunks);
    const baseRowHeight = this.isMobile ? 260 : 340;

    for (let i = 0; i < this.totalChunks; i++) {
      const start = i * this.chunkSize;
      const end = Math.min(start + this.chunkSize, this.items.length);
      const slice = this.items.slice(start, end);

      let portraits = 0;
      let landscapes = 0;
      for (let j = 0; j < slice.length; j++) {
        if (slice[j]?.isPortrait) portraits += 1;
        else landscapes += 1;
      }

      const ratioFactor = this.isMobile
        ? (portraits * 0.55 + landscapes * 0.65)
        : (portraits * 0.42 + landscapes * 0.48);

      const estimatedRows = Math.max(2, Math.round(ratioFactor));
      estimates[i] = Math.max(320, estimatedRows * baseRowHeight);
    }

    return estimates;
  }

  init() {
    this.destroy();
    if (!this.container || this.totalChunks === 0) return;

    this._loadCachedHeights();

    const frag = document.createDocumentFragment();

    for (let i = 0; i < this.totalChunks; i++) {
      const chunkEl = document.createElement('div');
      chunkEl.className = 'bento-chunk is-skeleton';
      chunkEl.dataset.chunk = String(i);
      chunkEl.style.minHeight = `${this.estimatedHeights[i]}px`;
      frag.appendChild(chunkEl);
    }

    this.container.appendChild(frag);

    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(this._handleResizeEntry);
    }

    window.addEventListener('scroll', this._handleScroll, { passive: true });
    this.syncWindow(0, { force: true, compensateScroll: false });
  }

  _handleResizeEntry(entries) {
    if (this.isLocked) return;

    for (const entry of entries) {
      const el = entry.target;
      if (!el.classList.contains('bento-chunk') || el.classList.contains('is-skeleton')) continue;

      const idx = Number(el.dataset.chunk);
      const height = entry.contentRect?.height || el.getBoundingClientRect().height;
      if (height > 0 && this.mountedChunks.has(idx)) {
        this._recordHeight(idx, height);
      }
    }
  }

  _handleScroll() {
    if (this.isLocked || this.scrollRaf) return;

    this.scrollRaf = requestAnimationFrame(() => {
      this.scrollRaf = null;
      if (this.skipNextScrollFrame) {
        this.skipNextScrollFrame = false;
        return;
      }
      const centerY = window.scrollY + window.innerHeight * 0.5;
      const nextActive = this.findChunkAtY(centerY);
      this.syncWindow(nextActive, { compensateScroll: true });
    });
  }

    findChunkAtY(targetY) {
    const children = this.container?.children;
    if (!children || children.length === 0) return 0;
    if (targetY <= 0) return 0;

    let bestIdx = 0;
    let bestDist = Infinity;

    for (let i = 0; i < children.length; i++) {
      const el = children[i];
      const top = el.offsetTop;
      const height = el.offsetHeight;
      const bottom = top + height;

      if (targetY >= top && targetY <= bottom) {
        return i;
      }

      const center = top + height * 0.5;
      const dist = Math.abs(targetY - center);
      if (dist < bestDist) {
        bestDist = dist;
        bestIdx = i;
      }
    }

    return bestIdx;
  }


  jumpToChunk(chunkIdx, { block = 'center' } = {}) {
    const clamped = Math.max(0, Math.min(this.totalChunks - 1, chunkIdx));
    this.isLocked = true;
    this.skipNextScrollFrame = true;

    this.syncWindow(clamped, { force: true, compensateScroll: false });

    const targetEl = this.container.children[clamped];
    if (targetEl) {
      targetEl.scrollIntoView({ behavior: 'instant', block });
    }

    requestAnimationFrame(() => {
      this.isLocked = false;
      this.skipNextScrollFrame = false;
      this.syncWindow(clamped, { force: true, compensateScroll: false });
    });
  }

  _withScrollAnchorDisabled(fn) {
    const root = document.documentElement;
    const prevRootAnchor = root?.style.overflowAnchor;
    const prevContainerAnchor = this.container?.style.overflowAnchor;

    if (root) root.style.overflowAnchor = 'none';
    if (this.container) this.container.style.overflowAnchor = 'none';

    try {
      return fn();
    } finally {
      if (root) root.style.overflowAnchor = prevRootAnchor ?? '';
      if (this.container) this.container.style.overflowAnchor = prevContainerAnchor ?? '';
    }
  }

  syncWindow(nextActive, { force = false, compensateScroll = true } = {}) {
    const clamped = Math.max(0, Math.min(this.totalChunks - 1, nextActive));
    const minKeep = Math.max(0, clamped - this.preloadRadius);
    const maxKeep = Math.min(this.totalChunks - 1, clamped + this.preloadRadius);

    const changed = force || clamped !== this.activeChunk;
    this.activeChunk = clamped;

    this._withScrollAnchorDisabled(() => {
      let totalDelta = 0;

      for (const chunkIdx of Array.from(this.mountedChunks)) {
        if (chunkIdx < minKeep || chunkIdx > maxKeep) {
          totalDelta += this.evictChunk(chunkIdx, { trackDelta: compensateScroll });
        }
      }

      for (let i = minKeep; i <= maxKeep; i++) {
        if (!this.mountedChunks.has(i)) {
          totalDelta += this.mountChunk(i, { trackDelta: compensateScroll });
        }
      }

      const maxSafeDelta = Math.round(window.innerHeight * 1.5);
      if (compensateScroll && Math.abs(totalDelta) > 2 && !this.isCompensating) {
        const clampedDelta = Math.max(-maxSafeDelta, Math.min(maxSafeDelta, totalDelta));
        this.isCompensating = true;
        this.skipNextScrollFrame = true;
        window.scrollBy({ top: clampedDelta, behavior: 'instant' });
        queueMicrotask(() => {
          this.isCompensating = false;
        });
      }
    });

    if (changed) {
      this.onActiveChunkChange?.(this.activeChunk, this.totalChunks);
    }
  }

  mountChunk(chunkIdx, { trackDelta = true } = {}) {
    const el = this.container.children[chunkIdx];
    if (!el) return 0;

    const prevHeight = el.getBoundingClientRect().height;
    const html = this.renderChunkHtml?.(chunkIdx, this.chunkSize) || '';

    this.onEvictChunk?.(el);

    if (!html) {
      el.innerHTML = '';
      el.classList.add('is-skeleton');
      el.style.minHeight = '0px';
      this.mountedChunks.delete(chunkIdx);
      const nextHeight = el.getBoundingClientRect().height;
      return trackDelta && chunkIdx < this.activeChunk ? nextHeight - prevHeight : 0;
    }

    el.innerHTML = html;
    el.classList.remove('is-skeleton');
    el.style.minHeight = '';

    this.mountedChunks.add(chunkIdx);
    this.resizeObserver?.observe(el);
    this.onMountChunk?.(el, chunkIdx);

    const nextHeight = el.getBoundingClientRect().height;
    if (nextHeight > 0) {
      this._recordHeight(chunkIdx, nextHeight);
    }

    if (trackDelta && prevHeight > 0 && nextHeight > 0 && chunkIdx < this.activeChunk) {
      return nextHeight - prevHeight;
    }

    return 0;
  }

  evictChunk(chunkIdx, { trackDelta = false } = {}) {
    const el = this.container.children[chunkIdx];
    if (!el) return 0;

    const prevHeight = trackDelta ? el.getBoundingClientRect().height : 0;

    this.resizeObserver?.unobserve(el);
    this.onEvictChunk?.(el);

    const measured = this.measuredHeights.get(chunkIdx);
    const estimated = this.estimatedHeights[chunkIdx];
    const rectHeight = Math.round(el.getBoundingClientRect().height);
    const height = measured || estimated || rectHeight || 600;

    el.innerHTML = '';
    el.classList.add('is-skeleton');
    el.style.minHeight = `${height}px`;

    this.mountedChunks.delete(chunkIdx);

    if (trackDelta && prevHeight > 0 && chunkIdx < this.activeChunk) {
      const nextHeight = el.getBoundingClientRect().height;
      return nextHeight - prevHeight;
    }

    return 0;
  }

  destroy() {
    if (this._saveTimer) {
      clearTimeout(this._saveTimer);
      this._saveTimer = null;
    }

    if (this.scrollRaf) {
      cancelAnimationFrame(this.scrollRaf);
      this.scrollRaf = null;
    }

    window.removeEventListener('scroll', this._handleScroll);
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;

    for (const chunkIdx of Array.from(this.mountedChunks)) {
      this.evictChunk(chunkIdx, { trackDelta: false });
    }

    this.mountedChunks.clear();
    if (this.container) {
      this.container.innerHTML = '';
    }
  }
}



