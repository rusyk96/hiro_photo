// grid-engine.js
import { createCardHtml } from './bento-helpers.js';
import { MOBILE_PRESETS, DESKTOP_PRESETS } from './bento-presets.js';
import { BentoSelector } from './bento-selector.js';

export class GridEngine {
  /**
   * @param {string|number} albumSeed - Идентификатор альбома для фиксации порядка
   */
  constructor(albumSeed = 'bento-default-session') {
    this.lastPreset = null;
    this.initialSeed = this._hashString(String(albumSeed));
    this.currentSeed = this.initialSeed;
  }

  /**
   * Создаёт сессию пошагового рендера батчами (например, по 20 карточек)
   */
  createSession(items = [], isMobile = false) {
    return {
      items,
      isMobile,
      cursor: 0,
      done: items.length === 0,
      isFirstRow: true,
      lastPreset: null,
      currentSeed: this.initialSeed,
      landscapes: [],
      portraits: []
    };
  }

  /**
   * Снимок состояния сессии для чекпоинтов при навигации по альбому
   */
  cloneSessionSnapshot(session) {
    return {
      items: session.items,
      isMobile: session.isMobile,
      cursor: session.cursor,
      done: session.done,
      isFirstRow: session.isFirstRow,
      lastPreset: session.lastPreset,
      currentSeed: session.currentSeed,
      landscapes: session.landscapes.slice(),
      portraits: session.portraits.slice()
    };
  }

  /**
   * Докручивает сессию до targetCursor, опционально сохраняя чекпоинты по шагу
   */
  advanceTo(session, targetCursor, batchSize = 20, checkpointStep = 100, checkpoints = null) {
    if (!session || session.done) return session;

    while (!session.done && session.cursor < targetCursor) {
      const prevCp = Math.floor(session.cursor / checkpointStep);
      this.renderBatch(session, batchSize);
      const nextCp = Math.floor(session.cursor / checkpointStep);

      if (Array.isArray(checkpoints) && nextCp > prevCp && !checkpoints[nextCp]) {
        checkpoints[nextCp] = this.cloneSessionSnapshot(session);
      }
    }

    return session;
  }

  /**
   * Рендерит следующую пачку карточек (по умолчанию 20 шт.)
   * @returns {{ html: string, done: boolean, count: number }}
   */
  renderBatch(session, batchSize = 20) {
    if (!session || session.done) {
      return { html: '', done: true, count: 0 };
    }

    const start = session.cursor;
    const end = Math.min(start + batchSize, session.items.length);
    const slice = session.items.slice(start, end);
    session.cursor = end;

    if (slice.length === 0) {
      session.done = true;
      return { html: '', done: true, count: 0 };
    }

    for (let i = 0; i < slice.length; i++) {
      const raw = slice[i];
      const originalIndex = Number.isFinite(raw?.originalIndex) ? raw.originalIndex : start + i;
      const entry = { ...raw, originalIndex };
      if (entry.isPortrait) {
        session.portraits.push(entry);
      } else {
        session.landscapes.push(entry);
      }
    }

    const prevSeed = this.currentSeed;
    const prevPreset = this.lastPreset;

    this.currentSeed = session.currentSeed;
    this.lastPreset = session.lastPreset;

    const rowsHtml = [];
    const isLastBatch = session.cursor >= session.items.length;

    while (session.landscapes.length > 0 || session.portraits.length > 0) {
      const beforeCount = session.landscapes.length + session.portraits.length;
      const rowHtml = this._buildNextRow(
        session.landscapes,
        session.portraits,
        session.isMobile,
        session.isFirstRow,
        isLastBatch
      );

      if (!rowHtml) break;
      rowsHtml.push(rowHtml);
      session.isFirstRow = false;

      const afterCount = session.landscapes.length + session.portraits.length;
      if (afterCount >= beforeCount) break;
    }

    session.currentSeed = this.currentSeed;
    session.lastPreset = this.lastPreset;

    this.currentSeed = prevSeed;
    this.lastPreset = prevPreset;

    session.done =
      isLastBatch &&
      session.landscapes.length === 0 &&
      session.portraits.length === 0;

    return {
      html: rowsHtml.join(''),
      done: session.done,
      count: slice.length
    };
  }

  /**
   * Полный рендер всех элементов за один проход
   */
  generateFullGrid(items, isMobile = false) {
    this.currentSeed = this.initialSeed;
    this.lastPreset = null;

    const landscapes = items
      .map((item, idx) => ({
        ...item,
        originalIndex: Number.isFinite(item?.originalIndex) ? item.originalIndex : idx
      }))
      .filter((item) => !item.isPortrait);

    const portraits = items
      .map((item, idx) => ({
        ...item,
        originalIndex: Number.isFinite(item?.originalIndex) ? item.originalIndex : idx
      }))
      .filter((item) => item.isPortrait);

    const rowsHtml = [];
    let isFirstRow = true;

    while (landscapes.length > 0 || portraits.length > 0) {
      const beforeCount = landscapes.length + portraits.length;
      const rowHtml = this._buildNextRow(
        landscapes,
        portraits,
        isMobile,
        isFirstRow,
        true
      );

      if (!rowHtml) break;
      rowsHtml.push(rowHtml);
      isFirstRow = false;

      const afterCount = landscapes.length + portraits.length;
      if (afterCount >= beforeCount) break;
    }

    return rowsHtml.join('');
  }

  _buildNextRow(landscapes, portraits, isMobile, isFirstRow, allowTail) {
    const total = landscapes.length + portraits.length;
    if (total === 0) return null;

    if (isFirstRow && landscapes.length > 0) {
      if (!portraits.length || landscapes[0].originalIndex < portraits[0].originalIndex) {
        const hero = landscapes.splice(0, 1)[0];
        const modeClass = isMobile ? 'mode-mobile' : 'mode-desktop';
        const spanAttr = isMobile ? '' : 'style="grid-column: span 12;"';

        return `
          <div class="bento-atom-grid ${modeClass} mode-hero">
            <div class="atom-hl" ${spanAttr}>${createCardHtml(hero)}</div>
          </div>`;
      }
    }

    const presetsMap = isMobile ? MOBILE_PRESETS : DESKTOP_PRESETS;
    const available = isMobile
      ? BentoSelector.getAvailableMobile(landscapes.length, portraits.length)
      : BentoSelector.getAvailableDesktop(landscapes.length, portraits.length);

    let candidates = available;
    if (candidates.length > 1 && this.lastPreset) {
      candidates = candidates.filter((p) => p !== this.lastPreset);
    }

    if (candidates.length > 0) {
      const selectedIndex = this._nextRandomInt(candidates.length);
      const selected = candidates[selectedIndex];

      this.lastPreset = selected;
      return presetsMap[selected](landscapes, portraits);
    }

    if (allowTail) {
      return this._renderTail(landscapes, portraits);
    }

    return null;
  }

  _renderTail(landscapes, portraits) {
    const remain = [...landscapes, ...portraits].sort(
      (a, b) => a.originalIndex - b.originalIndex
    );
    landscapes.length = 0;
    portraits.length = 0;

    if (remain.length === 0) return null;

    const cards = remain
      .map((item) => {
        const colSpanStyle = item.isPortrait
          ? 'grid-column: span 3;'
          : 'grid-column: span 6;';
        const spanClass = item.isPortrait ? 'atom-vs' : 'atom-hl';

        return `<div class="${spanClass}" style="${colSpanStyle}">${createCardHtml(item)}</div>`;
      })
      .join('');

    return `<div class="bento-atom-grid mode-tail" style="grid-auto-flow: dense;">${cards}</div>`;
  }

  _hashString(str) {
    let hash = 0;
    for (let i = 0; i < str.length; i++) {
      hash = (hash << 5) - hash + str.charCodeAt(i);
      hash |= 0;
    }
    return Math.abs(hash) || 12345;
  }

  _nextRandomInt(max) {
    if (max <= 1) return 0;

    this.currentSeed = (1664525 * this.currentSeed + 1013904223) % 4294967296;
    return Math.floor((this.currentSeed / 4294967296) * max);
  }
}

