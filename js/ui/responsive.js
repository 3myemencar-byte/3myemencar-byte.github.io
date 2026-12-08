/**
 * Adaptive mobile UI helpers.
 *
 * Keeps the desktop markup untouched: tables keep their real rows and action
 * buttons for mouse users. On phones the CSS turns every data row into a card
 * and this module injects one unified «⋮ خيارات» trigger per card. The trigger
 * (or a long-press on the card) opens a native-style bottom sheet that reuses
 * the original action buttons, so permissions and page handlers stay intact.
 */
import { esc } from '../core/utils.js';

const MOBILE_QUERY = '(max-width: 700px)';

function isMobile() {
  return typeof window !== 'undefined' && window.matchMedia(MOBILE_QUERY).matches;
}

const ACTION_ICONS = {
  view: '◉',
  detail: '◉',
  edit: '✎',
  delete: '×',
  remove: '×',
  cancel: '×',
  print: '⎙',
  export: '⎙',
  duplicate: '⧉',
  pay: '＋',
  payment: '＋',
  collect: '＋',
  settle: '＋',
  message: '✆',
  whatsapp: '✆',
  sms: '✆',
  statement: '▤',
  statement_pdf: '▤',
  reminder: '◔',
  transfer: '⇄',
};

function iconForAction(action = '') {
  const key = String(action).toLowerCase();
  const found = Object.keys(ACTION_ICONS).find(token => key.includes(token));
  return found ? ACTION_ICONS[found] : '•';
}

function isDanger(action = '') {
  return /delete|remove|cancel|void|logout/i.test(String(action));
}

function actionLabel(button) {
  const text = String(button.textContent || '').replace(/\s+/g, ' ').trim();
  const title = String(button.getAttribute('title') || button.getAttribute('aria-label') || '').trim();
  const label = title || text;
  return label || 'إجراء';
}

function actionIcon(button) {
  const text = String(button.textContent || '').trim();
  if (text && text.length <= 3) return text;
  return iconForAction(button.dataset.action);
}

function rowTitle(row) {
  const strong = row.querySelector('td strong, td .cell-strong');
  return strong ? String(strong.textContent || '').trim().slice(0, 80) : '';
}

let sheetRoot = null;
let lastFocus = null;

function ensureSheetRoot() {
  if (sheetRoot && document.body.contains(sheetRoot)) return sheetRoot;
  sheetRoot = document.getElementById('action-sheet-root');
  if (!sheetRoot) {
    sheetRoot = document.createElement('div');
    sheetRoot.id = 'action-sheet-root';
    document.body.appendChild(sheetRoot);
  }
  return sheetRoot;
}

export function closeActionSheet() {
  const root = ensureSheetRoot();
  root.innerHTML = '';
  document.body.classList.remove('sheet-open');
  if (lastFocus && typeof lastFocus.focus === 'function') {
    try { lastFocus.focus({ preventScroll: true }); } catch { /* ignore */ }
  }
  lastFocus = null;
}

export function openCardActionSheet(row) {
  if (!row) return;
  const buttons = [...row.querySelectorAll('.card-action-cell [data-action], td.table-actions [data-action], td.row-actions [data-action]')];
  if (!buttons.length) return;
  lastFocus = document.activeElement;
  const root = ensureSheetRoot();
  const title = rowTitle(row);
  const items = buttons.map((button, index) => {
    const label = actionLabel(button);
    const danger = isDanger(button.dataset.action);
    return `
      <button class="action-sheet-item ${danger ? 'danger' : ''}" type="button" data-sheet-index="${index}">
        <span class="action-sheet-icon" aria-hidden="true">${esc(actionIcon(button))}</span>
        <span class="action-sheet-label"><strong>${esc(label)}</strong></span>
        <span class="action-sheet-chevron" aria-hidden="true">‹</span>
      </button>`;
  }).join('');
  root.innerHTML = `
    <div class="action-sheet-backdrop" data-sheet-close="1">
      <div class="action-sheet" role="dialog" aria-modal="true" aria-label="خيارات">
        <div class="action-sheet-grip" aria-hidden="true"></div>
        <div class="action-sheet-head">
          <div><strong>خيارات</strong>${title ? `<small>${esc(title)}</small>` : ''}</div>
          <button class="action-sheet-close" type="button" data-sheet-close="1" aria-label="إغلاق">×</button>
        </div>
        <div class="action-sheet-list">${items}</div>
      </div>
    </div>`;
  document.body.classList.add('sheet-open');
  root.scrollTop = 0;
  const backdrop = root.querySelector('.action-sheet-backdrop');
  backdrop.addEventListener('click', event => {
    if (event.target.closest('[data-sheet-close]')) closeActionSheet();
  });
  root.querySelectorAll('[data-sheet-index]').forEach(item => {
    item.addEventListener('click', () => {
      const button = buttons[Number(item.dataset.sheetIndex)];
      closeActionSheet();
      if (!button) return;
      requestAnimationFrame(() => button.click());
    });
  });
  const first = root.querySelector('.action-sheet-item');
  setTimeout(() => first?.focus({ preventScroll: true }), 80);
}

/* ───────────────────────── table → cards enhancement ───────────────────────── */

function headerLabels(table) {
  const head = table.tHead;
  if (!head || !head.rows.length) return [];
  const cells = [...head.rows[head.rows.length - 1].cells];
  return cells.map(cell => String(cell.textContent || '').replace(/\s+/g, ' ').trim());
}

function isEditableTable(table) {
  return Boolean(table.querySelector('input, select, textarea'));
}

/**
 * Adds labels and a unified action trigger to every table row. Safe to call on
 * every render: rows already prepared are left alone, new rows are upgraded.
 */
export function enhanceResponsiveTables(root = document) {
  const scope = root.querySelectorAll ? root : document;
  scope.querySelectorAll('table').forEach(table => {
    if (table.closest('.print-root, .thermal-doc')) return;
    if (isEditableTable(table)) return;
    const labels = headerLabels(table);
    if (!labels.length) return;
    const rows = [...table.querySelectorAll('tbody tr')];
    if (!rows.length) return;
    if (rows.every(row => row.querySelector('.empty-state'))) return;

    table.classList.add('mobile-cards');
    const wrapper = table.closest('.table-wrap, .report-table-wrap');
    if (wrapper) wrapper.classList.add('cards-wrap');

    rows.forEach(row => {
      if (row.querySelector('.empty-state')) return;
      const cells = [...row.children].filter(cell => cell.tagName === 'TD');
      if (!cells.length) return;

      let actionCell = cells.find(cell => cell.querySelector('[data-action]')) || null;
      cells.forEach((cell, index) => {
        const label = labels[index] || '';
        if (label && !cell.hasAttribute('data-label') && cell.colSpan === 1) {
          cell.setAttribute('data-label', label);
        }
        if (!label) cell.classList.add('no-label');
      });

      if (actionCell) {
        actionCell.classList.add('card-action-cell');
        actionCell.classList.add('no-label');
        const wrapperEl = actionCell.querySelector('.row-actions');
        if (wrapperEl) wrapperEl.classList.add('card-action-buttons');
        if (!actionCell.querySelector('.card-actions-trigger')) {
          const trigger = document.createElement('button');
          trigger.type = 'button';
          trigger.className = 'card-actions-trigger';
          trigger.dataset.cardMenu = '1';
          trigger.setAttribute('aria-label', 'خيارات');
          trigger.innerHTML = '<span aria-hidden="true">⋮</span> خيارات';
          actionCell.appendChild(trigger);
        }
      }

      row.classList.add('mobile-card-row');
      row.dataset.cardRow = '1';
    });
  });
}

/* ───────────────────────── interaction bindings ───────────────────────── */

let bound = false;

export function bindResponsiveUI() {
  if (bound) return;
  bound = true;

  document.addEventListener('click', event => {
    const trigger = event.target.closest('[data-card-menu]');
    if (!trigger) return;
    event.preventDefault();
    event.stopPropagation();
    openCardActionSheet(trigger.closest('tr'));
  });

  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && document.body.classList.contains('sheet-open')) {
      closeActionSheet();
    }
  });

  // Long-press a card to open the same action sheet on phones.
  let timer = null;
  let pressRow = null;
  let startX = 0;
  let startY = 0;
  let longPressed = false;
  let suppressClick = false;

  const clearPress = () => {
    if (timer) clearTimeout(timer);
    timer = null;
    pressRow?.classList.remove('long-pressed');
    pressRow = null;
  };

  document.addEventListener('pointerdown', event => {
    if (!isMobile() || event.button > 0) return;
    const row = event.target.closest('tr.mobile-card-row');
    if (!row) return;
    if (event.target.closest('button, a, input, select, textarea, label')) return;
    clearPress();
    pressRow = row;
    longPressed = false;
    startX = event.clientX;
    startY = event.clientY;
    timer = setTimeout(() => {
      longPressed = true;
      row.classList.add('long-pressed');
      if (navigator.vibrate && navigator.userActivation?.hasBeenActive) {
        try { navigator.vibrate(12); } catch { /* ignore */ }
      }
    }, 480);
  }, { passive: true });

  document.addEventListener('pointermove', event => {
    if (!pressRow) return;
    if (Math.abs(event.clientX - startX) > 12 || Math.abs(event.clientY - startY) > 12) clearPress();
  }, { passive: true });

  document.addEventListener('pointerup', () => {
    if (!pressRow) return;
    const row = pressRow;
    clearPress();
    if (longPressed) {
      suppressClick = true;
      setTimeout(() => { suppressClick = false; }, 700);
      openCardActionSheet(row);
    }
  });

  document.addEventListener('pointercancel', clearPress);
  window.addEventListener('scroll', clearPress, { passive: true, capture: true });

  document.addEventListener('click', event => {
    if (!suppressClick) return;
    suppressClick = false;
    event.preventDefault();
    event.stopPropagation();
  }, true);

  // Some Android browsers open the context menu on long-press; use it as the
  // same trigger and hide the native menu on card rows.
  document.addEventListener('contextmenu', event => {
    if (!isMobile()) return;
    const row = event.target.closest('tr.mobile-card-row');
    if (!row) return;
    event.preventDefault();
    openCardActionSheet(row);
  });
}
