// --- VIRTUALIZER.JS ---

const VELOCITY_THRESHOLD = 2.2; // px/ms — выше считаем быстрым пролётом
const SCROLL_SETTLE_DELAY = 140;
const MAX_CONCURRENT_DECODES = 8;
const REVEAL_DURATION_MS = 280;

const OBSERVER_OPTIONS = {
  root: null,
  rootMargin: '35% 0px 35% 0px',
  threshold: 0
};

const containerControllers = new WeakMap();

class GalleryVirtualizerController {
  constructor(container) {
    this.container = container;
    this.observedCards = new Set();
    this.mountTokenMap = new WeakMap();

    this.decodeQueue = [];
    this.queuedCards = new Set();
    this.activeDecodes = 0;

    this.isFastScrolling = false;
    this.isProgrammaticJump = false;
    this.scrollTimeout = null;
    this.lastScrollTop = typeof window !== 'undefined' ? window.scrollY : 0;
    this.lastScrollTime = performance.now();

    this.handleScroll = this.handleScroll.bind(this);
    this.handleScrollEnd = this.handleScrollEnd.bind(this);
    this.handleIntersection = this.handleIntersection.bind(this);

    this.observer = new IntersectionObserver(this.handleIntersection, OBSERVER_OPTIONS);
    window.addEventListener('scroll', this.handleScroll, { passive: true });
    window.addEventListener('scrollend', this.handleScrollEnd, { passive: true });
  }

    detachCards(rootEl) {
    if (!rootEl) return;

    const cards = rootEl.querySelectorAll('.gallery-card');
    cards.forEach((card) => {
      if (this.observedCards.has(card)) {
        this.observer.unobserve(card);
        this.observedCards.delete(card);
      }
      this.unmountImageOnly(card);
    });
  }
  
  getToken(card) {
    return this.mountTokenMap.get(card) || 0;
  }

  bumpToken(card) {
    const next = this.getToken(card) + 1;
    this.mountTokenMap.set(card, next);
    return next;
  }

  setProgrammaticJump(active) {
    this.isProgrammaticJump = active;
    if (!active) {
      this.lastScrollTop = window.scrollY;
      this.lastScrollTime = performance.now();
      this.scheduleSettleMount();
    }
  }

  attachCards() {
    const cards = this.container.querySelectorAll('.gallery-card');
    if (!cards.length) return;

    cards.forEach((card) => {
      if (this.observedCards.has(card)) return;

      const img = card.querySelector('img');
      if (img) {
        const src = img.getAttribute('data-original-src') || img.dataset.originalSrc;
        if (src) img.dataset.originalSrc = src;
        img.setAttribute('decoding', 'async');
      }

      this.observedCards.add(card);
      this.observer.observe(card);
    });
  }

  handleIntersection(entries) {
    entries.forEach((entry) => {
      const card = entry.target;
      if (!this.observedCards.has(card)) return;

      if (entry.isIntersecting) {
        card.dataset.inView = 'true';
        if (!this.isFastScrolling && !this.isProgrammaticJump) {
          this.enqueueDecode(card, true);
        }
      } else {
        card.dataset.inView = 'false';
        this.unmountImageOnly(card);
      }
    });
  }

  scheduleSettleMount() {
    clearTimeout(this.scrollTimeout);
    this.scrollTimeout = setTimeout(() => {
      this.isFastScrolling = false;
      this.mountVisibleImagesOnly();
    }, SCROLL_SETTLE_DELAY);
  }

  handleScroll() {
    if (this.isProgrammaticJump) return;

    const now = performance.now();
    const currentScrollTop = window.scrollY;
    const deltaTime = now - this.lastScrollTime;
    const deltaScroll = Math.abs(currentScrollTop - this.lastScrollTop);

    if (deltaTime > 0) {
      this.isFastScrolling = (deltaScroll / deltaTime) > VELOCITY_THRESHOLD;
    }

    this.lastScrollTime = now;
    this.lastScrollTop = currentScrollTop;

    // Во время быстрого скролла чистим очередь, чтобы не тратить декод на пролетающие кадры
    if (this.isFastScrolling) {
      this.decodeQueue.length = 0;
      this.queuedCards.clear();
    }

    this.scheduleSettleMount();
  }

  handleScrollEnd() {
    clearTimeout(this.scrollTimeout);
    this.isFastScrolling = false;
    this.isProgrammaticJump = false;
    this.mountVisibleImagesOnly();
  }

  prepareCardSrc(card) {
    const img = card.querySelector('img');
    const originalSrc = img?.dataset?.originalSrc;
    if (!img || !originalSrc) return;

    if (img.getAttribute('src') !== originalSrc) {
      img.src = originalSrc;
    }
  }

  mountVisibleImagesOnly() {
    const visibleCards = this.container.querySelectorAll('.gallery-card[data-in-view="true"]');
    visibleCards.forEach((card) => {
      this.prepareCardSrc(card);
      this.enqueueDecode(card, false);
    });
  }

  enqueueDecode(card, highPriority = false) {
    if (!card || card.dataset.inView !== 'true') return;
    if (card.dataset.isMounted === 'true') return;

    const img = card.querySelector('img');
    if (!img || !img.dataset?.originalSrc) return;

    this.prepareCardSrc(card);

    if (img.complete && img.naturalWidth > 0) {
      const token = this.bumpToken(card);
      card.dataset.isMounted = 'true';
      this.revealImage(img, token, card);
      return;
    }

    if (this.queuedCards.has(card)) {
      if (highPriority) {
        this.decodeQueue = this.decodeQueue.filter((item) => item !== card);
        this.decodeQueue.unshift(card);
      }
      return;
    }

    this.queuedCards.add(card);
    if (highPriority) {
      this.decodeQueue.unshift(card);
    } else {
      this.decodeQueue.push(card);
    }

    this.drainDecodeQueue();
  }

  drainDecodeQueue() {
    while (this.activeDecodes < MAX_CONCURRENT_DECODES && this.decodeQueue.length > 0) {
      const card = this.decodeQueue.shift();
      this.queuedCards.delete(card);

      if (!card || !this.observedCards.has(card) || card.dataset.inView !== 'true') {
        continue;
      }

      this.activeDecodes += 1;
      this.mountImageOnly(card).finally(() => {
        this.activeDecodes = Math.max(0, this.activeDecodes - 1);
        this.drainDecodeQueue();
      });
    }
  }

  revealImage(img, token, card) {
    if (this.getToken(card) !== token || card.dataset.isMounted !== 'true') return;

    if (typeof img.getAnimations === 'function') {
      img.getAnimations().forEach((anim) => anim.cancel());
    }

    const animation = img.animate(
      [{ opacity: 0 }, { opacity: 1 }],
      {
        duration: REVEAL_DURATION_MS,
        easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
        fill: 'forwards'
      }
    );

    animation.onfinish = () => {
      if (this.getToken(card) === token && card.dataset.isMounted === 'true') {
        img.classList.add('is-loaded');
        img.style.opacity = '';
      }
    };
  }

   async mountImageOnly(card) {
    const img = card.querySelector('img');
    const originalSrc = img?.dataset?.originalSrc;
    if (!img || !originalSrc) return;

    if (card.dataset.isMounted === 'true' && img.complete && img.naturalWidth > 0) {
      return;
    }

    const token = this.bumpToken(card);
    card.dataset.isMounted = 'true';

    this.prepareCardSrc(card);

    if (typeof img.decode === 'function') {
      try {
        await img.decode();
      } catch {
        if (!img.complete) {
          await new Promise((resolve) => {
            img.onload = resolve;
            img.onerror = resolve;
          });
        }
      }
    } else if (!img.complete) {
      await new Promise((resolve) => {
        img.onload = resolve;
        img.onerror = resolve;
      });
    }

    if (this.getToken(card) !== token) return;

    if (img.naturalWidth > 0) {
      card.dataset.isMounted = 'true';
      this.revealImage(img, token, card);
    } else {
      card.dataset.isMounted = 'false';
    }
  }


  unmountImageOnly(card) {
    this.bumpToken(card);
    card.dataset.isMounted = 'false';

    if (this.queuedCards.has(card)) {
      this.queuedCards.delete(card);
      this.decodeQueue = this.decodeQueue.filter((item) => item !== card);
    }

    const img = card.querySelector('img');
    if (!img) return;

    if (typeof img.getAnimations === 'function') {
      img.getAnimations().forEach((anim) => anim.cancel());
    }

    img.onload = null;
    img.onerror = null;
    img.classList.remove('is-loaded');
    img.style.opacity = '0';
    img.removeAttribute('src');
  }

  reset() {
    clearTimeout(this.scrollTimeout);
    this.decodeQueue.length = 0;
    this.queuedCards.clear();
    this.activeDecodes = 0;
    this.observer.disconnect();
    this.observedCards.clear();
    window.removeEventListener('scroll', this.handleScroll);
    window.removeEventListener('scrollend', this.handleScrollEnd);
  }
}

export function initChunkVirtualizer(containerId = 'album-gallery-container') {
  const container = document.getElementById(containerId);
  if (!container) return;

  let controller = containerControllers.get(container);
  if (!controller) {
    controller = new GalleryVirtualizerController(container);
    containerControllers.set(container, controller);
  }

  controller.attachCards();
}

export function setVirtualizerJumpMode(containerId, active) {
  const container = document.getElementById(containerId);
  containerControllers.get(container)?.setProgrammaticJump(active);
}

export function releaseChunkCards(containerId = 'album-gallery-container', chunkEl) {
  const container = document.getElementById(containerId);
  if (!container || !chunkEl) return;

  containerControllers.get(container)?.detachCards(chunkEl);
}

export function resetChunkVirtualizer(containerId = 'album-gallery-container') {
  const container = document.getElementById(containerId);
  if (!container) return;

  const controller = containerControllers.get(container);
  if (controller) {
    controller.reset();
    containerControllers.delete(container);
  }
}

export { initChunkVirtualizer as initVirtualizer };




