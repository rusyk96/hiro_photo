// --- BENTO_GRID/BENTO.JS ---

import { fetchAlbumManifest } from '../api.js';
import { setLightboxPhotos, initLightboxEvents } from '../lightbox/lightbox.js';
import { initChunkVirtualizer } from '../virtualizer.js';
import { GridEngine } from './grid/grid-engine.js';

const BATCH_SIZE = 20;

let cachedPhotos = [];
let currentAlbumId = null;
let activeSession = null;
let activeGridEngine = null;
let sentinelObserver = null;
let sentinelEl = null;
let isAppendingBatch = false;

function cleanupSentinel() {
  if (sentinelObserver) {
    sentinelObserver.disconnect();
    sentinelObserver = null;
  }
  if (sentinelEl) {
    sentinelEl.remove();
    sentinelEl = null;
  }
  isAppendingBatch = false;
}

export async function renderAlbumGallery(albumId) {
  const container = document.getElementById('album-gallery-container');
  const crumbTitle = document.getElementById('crumb-album-title');

  if (!container) {
    console.error('❌ [Bento] Ошибка: #album-gallery-container не найден в DOM');
    return;
  }

  cleanupSentinel();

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

  requestAnimationFrame(() => {
    setTimeout(() => {
      initChunkVirtualizer('album-gallery-container');
    }, 0);
  });
}

function appendNextBatch(container) {
  if (!activeGridEngine || !activeSession || activeSession.done || isAppendingBatch) {
    return false;
  }

  isAppendingBatch = true;

  try {
    const { html, done } = activeGridEngine.renderBatch(activeSession, BATCH_SIZE);

    if (html) {
      container.insertAdjacentHTML('beforeend', html);
      // Переподключаем виртуализатор к обновлённому списку карточек
      initChunkVirtualizer('album-gallery-container');
    }

    if (done) {
      cleanupSentinel();
      return false;
    }

    return true;
  } finally {
    isAppendingBatch = false;
  }
}

function setupSentinel(container) {
  cleanupSentinel();

  if (!activeSession || activeSession.done) return;

  sentinelEl = document.createElement('div');
  sentinelEl.id = 'bento-batch-sentinel';
  sentinelEl.style.cssText = 'width: 100%; height: 1px; pointer-events: none;';
  container.after(sentinelEl);

  sentinelObserver = new IntersectionObserver(
    (entries) => {
      const entry = entries[0];
      if (!entry || !entry.isIntersecting) return;

      const hasMore = appendNextBatch(container);
      if (!hasMore) {
        cleanupSentinel();
      }
    },
    {
      root: null,
      // Небольшой запас снизу, чтобы следующая пачка подтягивалась до упора в дно
      rootMargin: '300px 0px',
      threshold: 0
    }
  );

  sentinelObserver.observe(sentinelEl);
}

function buildSmartBentoGallery(photos, albumId = 'bento-default-session') {
  const container = document.getElementById('album-gallery-container');
  if (!container || !photos || photos.length === 0) return;

  cleanupSentinel();
  container.innerHTML = '';

  const isMobile = window.innerWidth < 768;
  activeGridEngine = new GridEngine(albumId);
  activeSession = activeGridEngine.createSession(photos, isMobile);

  // Рендерим стартовую пачку из 20 карточек и останавливаемся до скролла к сентинелу
  const { html, done } = activeGridEngine.renderBatch(activeSession, BATCH_SIZE);
  if (html) {
    container.innerHTML = html;
  }

  initLightboxEvents();

  if (!done) {
    setupSentinel(container);
  }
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

// 🛑 Детектор Resize: игнорируем вертикальный прыжок из-за скрытия Safari/Chrome адрески
let lastWindowWidth = window.innerWidth;
let resizeTimeout;

window.addEventListener('resize', () => {
  if (window.innerWidth === lastWindowWidth) return;

  lastWindowWidth = window.innerWidth;

  clearTimeout(resizeTimeout);
  resizeTimeout = setTimeout(() => {
    if (cachedPhotos.length > 0) {
      buildSmartBentoGallery(cachedPhotos, currentAlbumId);
      initChunkVirtualizer('album-gallery-container');
    }
  }, 150);
});
