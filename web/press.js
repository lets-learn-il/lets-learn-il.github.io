// A press runs from mousedown to click. A field that loses the focus to it fires `change` on mousedown, and a search can end in the middle of it: a
// redraw there replaces the control under the pointer, and the browser then fires no click at all (issue 66). So a change updates the state at once and
// asks for its redraw here: outside a press it runs now, during one it waits for the end (after the click and what the click changed).
const held = new Map(); // key -> the redraw waiting; the same key is drawn once, with the last function given
let pressed = null, timer = 0;

export const pressing = () => !!pressed;

export function whenReleased(key, draw) {
  held.delete(key); // drawn now, or held again as the newest
  if (pressed) held.set(key, draw);
  else draw();
}

// A native picker (a select's list, a time or date panel) stays open after the press and closes if its field is replaced.
const isPicker = (el) => !!el?.matches?.('select, input[type="time"], input[type="date"]');
const listClosed = (el) => {
  try {
    return el.matches('select') && !el.matches(':open');
  } catch {
    return false; // no :open here: its change or its loss of focus says so
  }
};

function release() {
  pressed = null;
  clearTimeout(timer);
  const draws = [...held.values()];
  held.clear();
  if (!draws.length) return;
  // the fields that have a key get their focus back in the redraw (app.js keepFocus); one with an id only gets it here
  const id = document.activeElement?.id;
  for (const draw of draws) draw();
  if (id && (!document.activeElement || document.activeElement === document.body)) document.getElementById(id)?.focus({ preventScroll: true });
}
const settle = () => {
  clearTimeout(timer);
  timer = setTimeout(() => {
    if (pressed && isPicker(pressed) && pressed.isConnected && pressed === document.activeElement && !listClosed(pressed)) return;
    release();
  });
};

if (typeof document !== 'undefined' && document.addEventListener) {
  const on = (type, fn) => addEventListener(type, fn, { capture: true, passive: true });
  on('mousedown', (e) => {
    if (e.button !== 0) return;
    clearTimeout(timer);
    pressed = e.target.closest?.('select, input') ?? e.target;
  });
  // the click's own handlers draw at once (what they show may take the focus); anything still held is drawn right after
  on('click', () => {
    if (pressed && !isPicker(pressed)) pressed = null;
    if (held.size) settle();
  });
  on('mouseup', () => pressed && settle());
  // a press that ends without a mouseup here: dragged away, a menu, another window
  for (const type of ['pointercancel', 'dragend', 'contextmenu']) on(type, () => pressed && settle());
  on('mousemove', (e) => pressed && !e.buttons && settle());
  addEventListener('blur', (e) => e.target === globalThis.window && pressed && settle());
  // a picker is done when it has a new value or has lost the focus (to the next press: then that press holds)
  on('change', (e) => {
    if (e.target === pressed && isPicker(pressed)) pressed = null;
    if (!pressed && held.size) settle();
  });
  on('focusout', (e) => e.target === pressed && isPicker(pressed) && settle());
  on('keydown', (e) => pressed && !(isPicker(pressed) && e.key !== 'Escape' && e.key !== 'Tab') && settle());
}
