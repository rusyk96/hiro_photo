// --- BENTO_GRID/BENTO.JS ---

import { fetchAlbumManifest } from '../api.js';
import { setLightboxPhotos, initLightboxEvents } from '../lightbox/lightbox.js';
import {
  initChunkVirtualizer,
  releaseChunkCards,
  resetChunkVirtualizer,
  setVirtualizerJumpMode,
} from '../virtualizer.js';
import { GridEngine } from './grid/grid-engine.js';
import { ChunkWindowStreamer } from './chunk-window-streamer.js';
import { releaseChunkImages } from './grid/bento-helpers.js';

const CHUNK_SIZE = 20;
const CHECKPOINT_STEP = 100;
const PRELOAD_RADIUS = 2;

let cachedPhotos = [];
let currentAlbumId = null;
let activeGridEngine = null;
let checkpoints = [];
let streamer = null;
let isScrubbing = false;
let jumpReleaseRaf = null;
let indicatorRaf = null;
let scrollSyncAttached = false;

function resetCheckpoints() {
  checkpoints = [];
}

function getOrBuildSessionUpTo(targetCursor, isMobile) {
  if (!activeGridEngine) return null;

  const cpIndex = Math.min(
    Math.floor(targetCursor / CHECKPOINT_STEP),
    Math.max(0, checkpoints.length - 1)
  );

  let session = checkpoints[cpIndex]
    ? activeGridEngine.cloneSessionSnapshot(checkpoints[cpIndex])
    : activeGridEngine.createSession(cachedPhotos, isMobile);

  while (!session.done && session.cursor < targetCursor) {
    const prevCp = Math.floor(session.cursor / CHECKPOINT_STEP);
    activeGridEngine.renderBatch(session, CHUNK_SIZE);
    const nextCp = Math.floor(session.cursor / CHECKPOINT_STEP);
    if (nextCp > prevCp && !checkpoints[nextCp]) {
      checkpoints[nextCp] = activeGridEngine.cloneSessionSnapshot(session);
    }
  }

  return session;
}

function renderChunkHtml(chunkIdx, chunkSize) {
  if (!activeGridEngine || !cachedPhotos.length) return '';

  const isMobile = window.innerWidth < 768;
  const startCursor = chunkIdx * chunkSize;
  const session = getOrBuildSessionUpTo(startCursor, isMobile);
  if (!session || session.done) return '';

  const prevCp = Math.floor(session.cursor / CHECKPOINT_STEP);
  const { html } = activeGridEngine.renderBatch(session, chunkSize);
  const nextCp = Math.floor(session.cursor / CHECKPOINT_STEP);

  if (nextCp > prevCp && !checkpoints[nextCp]) {
    checkpoints[nextCp] = activeGridEngine.cloneSessionSnapshot(session);
  }

  return html || '';
}

export function predictPhotoIndexByRatio(ratio) {
  if (!cachedPhotos.length) return 0;
  const clamped = Math.max(0, Math.min(1, ratio));
  return Math.round((cachedPhotos.length - 1) * clamped);
}

function getCurrentPhotoIndexFromViewport(container, fallbackChunk) {
  if (!cachedPhotos.length) return 0;

  const focusY = window.scrollY + window.innerHeight * 0.42;
  const chunks = container?.querySelectorAll('.bento-chunk:not(.is-skeleton)');
  let bestIdx = -1;
  let bestDist = Infinity;

  if (chunks) {
    for (const chunkEl of chunks) {
      const chunkIdx = Number(chunkEl.dataset.chunk);
      const cards = chunkEl.querySelectorAll('.gallery-card');
      for (let i = 0; i < cards.length; i++) {
        const card = cards[i];
        const rect = card.getBoundingClientRect();
        if (rect.height <= 0) continue;

        const centerY = rect.top + window.scrollY + rect.height * 0.5;
        const dist = Math.abs(centerY - focusY);
        if (dist < bestDist) {
          const attrIdx = card.dataset.photoIndex ?? card.dataset.index;
          const idx = attrIdx !== undefined
            ? Number(attrIdx)
            : (Number.isFinite(chunkIdx) ? chunkIdx * CHUNK_SIZE + i : -1);

          if (Number.isFinite(idx) && idx >= 0) {
            bestDist = dist;
            bestIdx = idx;
          }
        }
      }
    }
  }

  if (bestIdx >= 0) {
    return Math.max(0, Math.min(cachedPhotos.length - 1, bestIdx));
  }

  return Math.max(0, Math.min(cachedPhotos.length - 1, fallbackChunk * CHUNK_SIZE));
}

function syncIndicatorFromViewport() {
  if (indicatorRaf || isScrubbing || !cachedPhotos.length) return;

  indicatorRaf = requestAnimationFrame(() => {
    indicatorRaf = null;
    const container = document.getElementById('album-gallery-container');
    const fallbackChunk = streamer?.activeChunk ?? 0;
    const currentIdx = getCurrentPhotoIndexFromViewport(container, fallbackChunk);
    updateNavIndicator(currentIdx, { syncScrubber: true });
  });
  const distanceToBottom =
  document.documentElement.scrollHeight - (window.scrollY + window.innerHeight);

if (distanceToBottom <= 8) {
  return cachedPhotos.length - 1;
}

}

function attachScrollSync() {
  if (scrollSyncAttached) return;
  window.addEventListener('scroll', syncIndicatorFromViewport, { passive: true });
  scrollSyncAttached = true;
}

function detachScrollSync() {
  if (indicatorRaf) {
    cancelAnimationFrame(indicatorRaf);
    indicatorRaf = null;
  }
  if (!scrollSyncAttached) return;
  window.removeEventListener('scroll', syncIndicatorFromViewport);
  scrollSyncAttached = false;
}

function updateNavIndicator(index, { syncScrubber = true } = {}) {
  const indicator = document.getElementById('bento-nav-indicator');
  const scrubber = document.getElementById('bento-scrubber');
  if (!cachedPhotos.length) return;

  const safeIdx = Math.max(0, Math.min(cachedPhotos.length - 1, index));
  if (indicator) {
    indicator.textContent = `${safeIdx + 1} / ${cachedPhotos.length}`;
  }
  if (scrubber && syncScrubber && !isScrubbing) {
    scrubber.value = String(Math.round((safeIdx / Math.max(1, cachedPhotos.length - 1)) * 100));
  }
}

export function jumpToAlbumRatio(ratio) {
  if (!streamer || !cachedPhotos.length) return;

  const clampedRatio = Math.max(0, Math.min(1, ratio));
  const isStart = clampedRatio <= 0;
  const isEnd = clampedRatio >= 0.999;

  const targetIndex = isEnd
    ? cachedPhotos.length - 1
    : isStart
      ? 0
      : predictPhotoIndexByRatio(clampedRatio);

  const lastChunk = Math.max(0, Math.ceil(cachedPhotos.length / CHUNK_SIZE) - 1);
  const targetChunk = isEnd ? lastChunk : Math.floor(targetIndex / CHUNK_SIZE);

  if (jumpReleaseRaf) {
    cancelAnimationFrame(jumpReleaseRaf);
    jumpReleaseRaf = null;
  }

  setVirtualizerJumpMode('album-gallery-container', true);
  streamer.jumpToChunk(targetChunk, { block: isEnd ? 'end' : isStart ? 'start' : 'center' });

  requestAnimationFrame(() => {
    if (isEnd) {
      const maxY = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
      window.scrollTo({ top: maxY, behavior: 'instant' });
    } else if (isStart) {
      window.scrollTo({ top: 0, behavior: 'instant' });
    }
    updateNavIndicator(targetIndex, { syncScrubber: true });
  });

  jumpReleaseRaf = requestAnimationFrame(() => {
    jumpReleaseRaf = requestAnimationFrame(() => {
      jumpReleaseRaf = null;
      setVirtualizerJumpMode('album-gallery-container', false);
    });
  });
}


function mountGalleryNav(container) {
  document.getElementById('bento-nav-bar')?.remove();
  isScrubbing = false;

  const bar = document.createElement('div');
  bar.id = 'bento-nav-bar';
  bar.className = 'bento-nav-bar';

  bar.innerHTML = `
    <input id="bento-scrubber" class="bento-scrubber" type="range" min="0" max="100" value="0" aria-label="Позиция в альбоме" />
    <span id="bento-nav-indicator" class="bento-nav-indicator">1 / ${cachedPhotos.length}</span>
  `;

  container.after(bar);

  const scrubber = bar.querySelector('#bento-scrubber');
  const indicator = bar.querySelector('#bento-nav-indicator');

  const startScrub = () => {
    isScrubbing = true;
    streamer?.setLocked(true);
  };

  const finishScrub = () => {
    if (!isScrubbing) return;
    const ratio = Number(scrubber.value) / 100;
    isScrubbing = false;
    jumpToAlbumRatio(ratio);
    streamer?.setLocked(false);
  };

  scrubber.addEventListener('pointerdown', startScrub);
  scrubber.addEventListener('touchstart', startScrub, { passive: true });

  scrubber.addEventListener('input', () => {
    if (!isScrubbing) startScrub();
    const ratio = Number(scrubber.value) / 100;
    indicator.textContent = `~${predictPhotoIndexByRatio(ratio) + 1} / ${cachedPhotos.length}`;
  });

  scrubber.addEventListener('pointerup', finishScrub);
  scrubber.addEventListener('pointercancel', finishScrub);
  scrubber.addEventListener('touchend', finishScrub, { passive: true });
  scrubber.addEventListener('change', finishScrub);
}

export async function renderAlbumGallery(albumId) {
  const container = document.getElementById('album-gallery-container');
  const crumbTitle = document.getElementById('crumb-album-title');

  if (!container) {
    console.error('❌ [Bento] Ошибка: #album-gallery-container не найден в DOM');
    return;
  }

  const albumData = await fetchAlbumManifest(albumId);

  if (!albumData || !albumData.photos || albumData.photos.length === 0) {
    console.error(`❌ [Bento] Не удалось загрузить фотографии для альбома: "${albumId}"`);
    if (crumbTitle) crumbTitle.textContent = 'ОШИБКА ЗАГРУЗКИ';
    return;
  }

  if (crumbTitle && albumData.catalog?.title) {
    crumbTitle.textContent = albumData.catalog.title.toUpperCase();
  }

  setLightboxPhotos(albumData.photos);

  currentAlbumId = albumId;
  cachedPhotos = albumData.photos.map((item, index) => ({
    ...item,
    originalIndex: index,
    isPortrait: item.isPortrait ?? (item.type === 'portrait')
  }));

  buildSmartBentoGallery(cachedPhotos, currentAlbumId);
}

function buildSmartBentoGallery(photos, albumId = 'bento-default-session') {
  const container = document.getElementById('album-gallery-container');
  if (!container || !photos || photos.length === 0) return;

  if (jumpReleaseRaf) {
    cancelAnimationFrame(jumpReleaseRaf);
    jumpReleaseRaf = null;
  }

  detachScrollSync();
  streamer?.destroy();
  streamer = null;
  resetChunkVirtualizer('album-gallery-container');
  resetCheckpoints();

  const isMobile = window.innerWidth < 768;
  activeGridEngine = new GridEngine(albumId);

  const initialSession = activeGridEngine.createSession(photos, isMobile);
  checkpoints[0] = activeGridEngine.cloneSessionSnapshot(initialSession);

  initLightboxEvents();
  mountGalleryNav(container);
  updateNavIndicator(0, { syncScrubber: true });

  streamer = new ChunkWindowStreamer({
    container,
    items: photos,
    isMobile,
    chunkSize: CHUNK_SIZE,
    preloadRadius: PRELOAD_RADIUS,
    cacheKey: albumId,
    renderChunkHtml,
    onMountChunk: () => {
      initChunkVirtualizer('album-gallery-container');
    },
    onEvictChunk: (chunkEl) => {
      releaseChunkCards('album-gallery-container', chunkEl);
      releaseChunkImages(chunkEl);
    },
    onActiveChunkChange: (activeChunk) => {
      const currentIdx = getCurrentPhotoIndexFromViewport(container, activeChunk);
      updateNavIndicator(currentIdx, { syncScrubber: !isScrubbing });
    }
  });

  streamer.init();
  attachScrollSync();
}

export function waitForFirstImages(count = 4) {
  const container = document.getElementById('album-gallery-container');
  if (!container) return Promise.resolve();

  const images = Array.from(container.querySelectorAll('img')).slice(0, count);
  if (images.length === 0) return Promise.resolve();

  const loadPromises = images.map((img) => {
    if (img.complete && img.naturalHeight !== 0) return Promise.resolve();

    return new Promise((resolve) => {
      img.addEventListener('load', resolve, { once: true });
      img.addEventListener('error', resolve, { once: true });
    });
  });

  return Promise.all(loadPromises);
}

let lastWindowWidth = window.innerWidth;
let resizeTimeout;

window.addEventListener('resize', () => {
  if (window.innerWidth === lastWindowWidth) return;

  lastWindowWidth = window.innerWidth;

  clearTimeout(resizeTimeout);
  resizeTimeout = setTimeout(() => {
    if (cachedPhotos.length > 0) {
      buildSmartBentoGallery(cachedPhotos, currentAlbumId);
    }
  }, 150);
});
