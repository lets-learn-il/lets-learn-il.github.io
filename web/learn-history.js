// Back inside Learn (issue 104). Learn has one address (#learn), so its screens, the steps of the guided flow and the phone's sheet get history entries of
// their own: each entry holds the way to it from the toolbox, [{ s: 'home' }, { s: 'map' }, ...], and Back goes one level up. A way up inside the page
// ("ארגז הכלים", "חזרה לשלב הקודם", closing the sheet) goes back over the entries it leaves, so the next Back does not walk through them again.
// Entries are only ever added after something the student pressed: Chrome's Back button skips entries that a page adds by itself.
const HOME = [{ s: 'home' }];
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const here = () => location.hash === '#learn';
const kept = () => (Array.isArray(history.state?.learn) && history.state.learn.length ? history.state.learn : null);

// WebKit drops the focus when it moves between entries of one page (their address names an element, #learn): the control that had it gets it back.
function keepFocused(el) {
  const at = document.activeElement;
  if (el?.isConnected && el !== document.body && (!at || at === document.body)) el.focus({ preventScroll: true });
}

// way(): the way to what Learn shows now. show(place): Back or Forward came to an entry, whose last place is to be shown.
export function learnHistory({ way, show }) {
  let returning = 0; // the timer of a history.go() of ours whose popstate has not come yet
  let y = 0, focused = null;
  const put = (how, learn) => {
    try { history[how]({ learn }, '', '#learn'); } catch { /* Safari allows 100 in 30 seconds: Back then skips this step */ }
  };
  function sync() {
    if (!here() || returning) return;
    const from = kept() ?? HOME, to = way();
    if (from.length > to.length) {
      y = scrollY;
      focused = document.activeElement;
      returning = setTimeout(() => { returning = 0; }, 1000); // entries that are gone (the browser keeps 50): no popstate comes
      history.go(to.length - from.length);
      return;
    }
    if (same(from, to)) return;
    if (!same(from, to.slice(0, from.length)) || !kept()) put('replaceState', to.slice(0, from.length));
    for (let n = from.length + 1; n <= to.length; n++) put('pushState', to.slice(0, n));
  }
  addEventListener('popstate', () => {
    const ours = returning;
    clearTimeout(returning);
    returning = 0;
    if (!here()) return;
    if (ours) {
      // the page already shows it; the browser scrolls to where that entry was left, which is another screen's place
      const stay = () => scrollTo({ top: y, behavior: 'instant' });
      stay();
      requestAnimationFrame(stay);
      sync();
    } else {
      if (!kept()) return;
      show(kept().at(-1));
      focused = document.activeElement;
    }
    keepFocused(focused);
    const el = focused;
    requestAnimationFrame(() => keepFocused(el));
  });
  // the tab of the page we are on: following it would replace this entry with one that knows no way
  document.addEventListener('click', (e) => {
    if (!here() || !e.target.closest?.('a[href="#learn"]')) return;
    e.preventDefault();
    scrollTo(0, 0);
  });
  return {
    sync,
    // Learn was opened: by a link (a new entry) it may open on an inner screen, which then gets its way. Back to an entry of ours keeps it as it is.
    arrived: () => { if (!kept()) sync(); }
  };
}
