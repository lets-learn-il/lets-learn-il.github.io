// The count of real actions (GoatCounter; the script tag in index.html loads it). An event is a fixed name and nothing else: no name, course,
// grade or link is ever passed here. With an ad blocker, or before the script has loaded, window.goatcounter is missing and nothing happens.
export function countUse(name) {
  try {
    if (typeof globalThis.goatcounter?.count !== 'function') return false;
    globalThis.goatcounter.count({ path: name, event: true });
    return true;
  } catch {
    return false; // counting never breaks the action it counts
  }
}

// The build search runs by itself after every change and also when the site opens. A schedule counts once per page load, and only after the
// student pressed something in the page: opening the site is a visit, not a schedule.
let acted = false,
  built = false;
for (const type of ['click', 'keydown']) globalThis.addEventListener?.(type, (e) => (acted ||= e.isTrusted), { capture: true, passive: true });
export function countBuild() {
  if (acted && !built) built = countUse('build-schedule');
}
