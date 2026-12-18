// bento-helpers.js

function escapeAttr(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export function releaseChunkImages(chunkEl) {
  if (!chunkEl) return;
  chunkEl.querySelectorAll('img.gallery-img').forEach((img) => {
    if (typeof img.getAnimations === 'function') {
      img.getAnimations().forEach((anim) => anim.cancel());
    }
    img.onload = null;
    img.onerror = null;
    img.removeAttribute('src');
  });
}

export function createCardHtml(photoObj) {
  if (!photoObj) return '';

  const thumbSrc = typeof photoObj === 'string'
    ? photoObj
    : (photoObj.thumbUrl || photoObj.thumb_url || photoObj.thumb || photoObj.url || photoObj.src);

  const fullSrc = typeof photoObj === 'object' && photoObj.fullUrl
    ? photoObj.fullUrl
    : thumbSrc;

  const originalIdx = photoObj.originalIndex ?? 0;
  const isPortrait = photoObj.isPortrait ?? false;

  // Жёсткий эталон пропорций для каркаса-скелета
  const aspectRatioStyle = isPortrait ? 'aspect-ratio: 2 / 3;' : 'aspect-ratio: 3 / 2;';

  return `
    <div class="gallery-card" style="${aspectRatioStyle}" onclick="openLightbox(${originalIdx})">
      <img
        data-original-src="${thumbSrc}"
        alt="Кадр ${originalIdx + 1}"
        class="gallery-img"
        decoding="async"
      />

      <button
        type="button"
        class="gallery-download-btn"
        aria-label="Скачать кадр ${originalIdx + 1}"
        title="Скачать JPG"
        onclick="event.stopPropagation(); window.downloadCardAsJpg(this, '${fullSrc}', ${originalIdx})"
      >
        <img
          src="assets/img/icon/Download-icn.svg"
          alt=""
          class="gallery-download-icon"
        />
      </button>
    </div>
  `;
}

/**
 * Надёжная конвертация с обходом CORS-кеша GitHub
 */
export async function downloadCardAsJpg(buttonEl, imageSrc, index) {
  const statusEl = document.getElementById(`status-${index}`);
  const rangeEl = document.getElementById(`q-range-${index}`) || document.getElementById('lightbox-quality');
  const quality = rangeEl ? parseFloat(rangeEl.value) : 0.85;

  const startTime = performance.now();

  try {
    if (buttonEl) buttonEl.disabled = true;
    if (statusEl) {
      statusEl.textContent = 'Загрузка HQ...';
      statusEl.style.color = '#10b981';
    }

    let cleanSrc = imageSrc;
    if (cleanSrc.includes('github.com') && cleanSrc.includes('/raw/')) {
      cleanSrc = cleanSrc
        .replace('github.com', 'raw.githubusercontent.com')
        .replace('/raw/', '/');
    }

    const corsSafeSrc = cleanSrc.includes('?')
      ? `${cleanSrc}&cors=1`
      : `${cleanSrc}?cors=1`;

    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.src = corsSafeSrc;

    await new Promise((resolve, reject) => {
      img.onload = resolve;
      img.onerror = () => reject(new Error('CORS or Network error'));
    });

    if (statusEl) statusEl.textContent = 'Конвертация...';

    const canvas = document.createElement('canvas');
    canvas.width = img.naturalWidth || img.width;
    canvas.height = img.naturalHeight || img.height;

    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0);

    const jpgBlob = await new Promise((resolve, reject) => {
      canvas.toBlob(
        (blob) => (blob ? resolve(blob) : reject(new Error('Canvas conversion error'))),
        'image/jpeg',
        quality
      );
    });

    const duration = (performance.now() - startTime).toFixed(1);
    const sizeKb = (jpgBlob.size / 1024).toFixed(0);

    const link = document.createElement('a');
    const blobUrl = URL.createObjectURL(jpgBlob);
    link.href = blobUrl;
    link.download = `photo-${index + 1}-q${Math.round(quality * 100)}.jpg`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);

    setTimeout(() => URL.revokeObjectURL(blobUrl), 1000);

    if (statusEl) statusEl.textContent = `${sizeKb}KB за ${duration}мс`;
  } catch (err) {
    console.error('Conversion failed:', err);
    if (statusEl) {
      statusEl.textContent = 'Ошибка CORS!';
      statusEl.style.color = '#ef4444';
    }
  } finally {
    if (buttonEl) buttonEl.disabled = false;
  }
}

if (typeof window !== 'undefined') {
  window.downloadCardAsJpg = downloadCardAsJpg;
}
