// The remembered mode (build or edit) and the side menu (☰).
import { icon } from './ui-grid.js';
import { isStandalone } from './install.js';

export const MODE_KEY = 'afeka-sched-v1-mode'; // 'build' | 'edit'
let chosen = null; // blocked storage: the choice still holds for this visit
export const getMode = () => {
  try {
    return localStorage.getItem(MODE_KEY) ?? chosen;
  } catch {
    return chosen;
  }
};
export const setMode = (mode) => {
  chosen = mode;
  try {
    localStorage.setItem(MODE_KEY, mode);
  } catch {
    /* storage unavailable: kept for this visit only */
  }
};
// The side menu's panel (ui-drawer.js PANELS): [title, body]. The tabs of the top bar are the mode switch, so the menu holds what has no place on
// the board: the tour, the questions people ask, the map, adding the site to the home screen (not shown when opened from there), the information
// (terms, privacy, how fresh the data is) and erasing everything.
export const menuPanel = () => [
  'תפריט',
  `<nav aria-label="תפריט"><ul class="a-menu">
    <li><button type="button" class="btn a-menu-item" data-act="tour" data-k="menu-tour">${icon('info')}<span>סיור באתר</span>
      <span class="a-menu-chevron" aria-hidden="true">${icon('chevron-left')}</span></button></li>
    <li><button type="button" class="btn a-menu-item" data-act="panel" data-panel="faq" data-k="menu-faq">${icon('help')}<span>שאלות נפוצות</span>
      <span class="a-menu-chevron" aria-hidden="true">${icon('chevron-left')}</span></button></li>
    <li><button type="button" class="btn a-menu-item" data-act="openMap" data-k="menu-map" aria-haspopup="dialog">${icon('map')}<span>מפת התקדמות</span>
      <span class="a-menu-chevron" aria-hidden="true">${icon('chevron-left')}</span></button></li>
    ${isStandalone() ? '' : `<li><button type="button" class="btn a-menu-item" data-act="panel" data-panel="install" data-k="menu-install">${icon('square-plus')}<span>הוספה למסך הבית</span>
      <span class="a-menu-chevron" aria-hidden="true">${icon('chevron-left')}</span></button></li>`}
    <li><button type="button" class="btn a-menu-item" data-act="panel" data-panel="info" data-k="menu-info">${icon('file')}<span>מידע ותנאים</span>
      <span class="a-menu-chevron" aria-hidden="true">${icon('chevron-left')}</span></button></li>
    <li class="a-menu-erase"><button type="button" class="btn a-menu-item danger" data-act="eraseAll" data-k="menu-erase">
      ${icon('trash')}<span>מחק את כל הנתונים שלי</span></button></li></ul></nav>`
];
