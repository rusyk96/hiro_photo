// --- VIRTUALIZER.JS ---

const VELOCITY_THRESHOLD = 2.5; // px/ms
const SCROLL_SETTLE_DELAY = 120;

const OBSERVER_OPTIONS = {
  root: null,
  // На телефоне 150% тянет слишком много лишнего растра при свайпе
  rootMargin: '50% 0px 50% 0px',
  threshold: 0
};

export function initChunkVirtualizer(containerId = 'album-gallery-container') {
  const container = document.getElementById(containerId);
  if (!container) return;

  const cards = Array.from(container.querySelectorAll('.gallery-card'));
  if (!cards.length) return;

  let isFastScrolling = false;
  let scrollTimeout = null;
  let lastScrollTop = typeof window !== 'undefined' ? window.scrollY : 0;
  let lastScrollTime = performance.now();

  // Счётчик поколения на карточку, чтобы отсекать устаревшие async decode()
  const mountTokenMap = new WeakMap();

  const getToken = (card) => mountTokenMap.get(card) || 0;
  const bumpToken = (card) => {
    const next = getToken(card) + 1;
    mountTokenMap.set(card, next);
    return next;
  };

  function revealImage(img, token, card) {
    if (getToken(card) !== token || card.dataset.isMounted !== 'true') return;

    if (typeof img.getAnimations === 'function') {
      img.getAnimations().forEach((anim) => anim.cancel());
    }

    const animation = img.animate(
      [
        { opacity: 0 },
        { opacity: 1 }
      ],
      {
        duration: 220,
        easing: 'ease-out',
        fill: 'forwards'
      }
    );

    animation.onfinish = () => {
      if (getToken(card) === token && card.dataset.isMounted === 'true') {
        img.classList.add('is-loaded');
        img.style.opacity = '';
      }
    };
  }

  function mountImageOnly(card) {
    if (card.dataset.isMounted === 'true') return;

    const img = card.querySelector('img');
    if (!img) return;

    const originalSrc = img.dataset.originalSrc;
    if (!originalSrc) return;

    const token = bumpToken(card);
    card.dataset.isMounted = 'true';

    const currentSrc = img.getAttribute('src');

    if (currentSrc !== originalSrc) {
      img.src = originalSrc;

      if (typeof img.decode === 'function') {
        img.decode()
          .then(() => revealImage(img, token, card))
          .catch(() => {
            if (getToken(card) === token && card.dataset.isMounted === 'true') {
              revealImage(img, token, card);
            }
          });
      } else {
        img.onload = () => revealImage(img, token, card);
      }
    } else if (img.complete) {
      revealImage(img, token, card);
    }
  }

  function unmountImageOnly(card) {
    bumpToken(card);
    card.dataset.isMounted = 'false';

    const img = card.querySelector('img');
    if (!img) return;

    if (typeof img.getAnimations === 'function') {
      img.getAnimations().forEach((anim) => anim.cancel());
    }

    img.onload = null;
    img.classList.remove('is-loaded');
    img.style.opacity = '0';
    img.removeAttribute('src');
  }

  function mountVisibleImagesOnly() {
    const visibleCards = container.querySelectorAll('.gallery-card[data-in-view="true"]');
    visibleCards.forEach((card) => mountImageOnly(card));
  }

  function handleScrollVelocity() {
    const now = performance.now();
    const currentScrollTop = window.scrollY;
    const deltaTime = now - lastScrollTime;
    const deltaScroll = Math.abs(currentScrollTop - lastScrollTop);

    if (deltaTime > 0) {
      const velocity = deltaScroll / deltaTime;
      isFastScrolling = velocity > VELOCITY_THRESHOLD;
    }

    lastScrollTime = now;
    lastScrollTop = currentScrollTop;

    clearTimeout(scrollTimeout);
    scrollTimeout = setTimeout(() => {
      isFastScrolling = false;
      mountVisibleImagesOnly();
    }, SCROLL_SETTLE_DELAY);
  }

  window.addEventListener('scroll', handleScrollVelocity, { passive: true });

  const observer = new IntersectionObserver((entries) => {
    entries.forEach((entry) => {
      const card = entry.target;

      if (entry.isIntersecting) {
        card.dataset.inView = 'true';
        if (!isFastScrolling) {
          mountImageOnly(card);
        }
      } else {
        card.dataset.inView = 'false';
        unmountImageOnly(card);
      }
    });
  }, OBSERVER_OPTIONS);

  cards.forEach((card) => {
    const img = card.querySelector('img');
    if (img) {
      const src = img.getAttribute('data-original-src') || img.dataset.originalSrc;
      if (src) {
        img.dataset.originalSrc = src;
      }
      img.setAttribute('decoding', 'async');
    }
    observer.observe(card);
  });
}

export { initChunkVirtualizer as initVirtualizer };
