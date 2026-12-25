// Hands-free control with a presentation clicker, which types like a keyboard. Logitech's send Page Down
// and Page Up for the two big buttons, a full stop for "black screen", and F5 or Escape in turn for "play".
export const KEYS = { next: 'Next', back: 'Back', menu: 'Menu' };
const SENT = { PageDown: 'next', PageUp: 'back', '.': 'menu', F5: 'menu' };

/** What a key press means as a clicker button, or null. Escape is left to the page: it also closes panels. */
export const command = (e) => (e.ctrlKey || e.altKey || e.metaKey ? null : SENT[e.key] ?? null);

/** Moves the highlight to the next button in an open panel, or presses the highlighted one. */
export function steer(panel, cmd) {
  const list = [...panel.querySelectorAll('button:not(:disabled):not(.remove)')].filter((b) => b.offsetParent), at = list.indexOf(document.activeElement);
  if (!list.length) return;
  if (cmd === 'back' && at >= 0) return list[at].click();
  const b = list[(at + 1) % list.length]; b.focus({ focusVisible: true }); b.scrollIntoView({ block: 'nearest' });
}

const focus = (b) => { b?.focus({ focusVisible: true }); b?.scrollIntoView({ block: 'nearest' }); };
const usable = (box, what) => [...box.querySelectorAll(what)].filter((b) => !b.disabled);

/** The same for the grouped menu: first over the groups, then, once one is chosen, over what is in it and back to its name. */
export function steerGroups(panel, cmd) {
  const at = document.activeElement, items = at?.closest?.('.items');
  if (cmd === 'back' && at && panel.contains(at) && at.tagName === 'BUTTON') return at.click(); // a group's name moves into the group
  const list = items ? [...usable(items, 'button'), items.previousElementSibling] : [...usable(panel, '#gotop button'), ...usable(panel, '.group')];
  focus(list[(list.indexOf(at) + 1) % list.length]);
}

/** Arrow keys in the grouped menu: up and down a column, left and right between them. Returns whether it was one. */
export function arrows(panel, key) {
  const step = { arrowdown: [0, 1], arrowup: [0, -1], arrowright: [1, 0], arrowleft: [-1, 0] }[key]; if (!step) return false;
  const top = usable(panel, '#gotop button'), columns = [...panel.querySelectorAll('#groups section')].map((c) => usable(c, 'button')).filter((c) => c.length), at = document.activeElement;
  const x = columns.findIndex((c) => c.includes(at)), y = x < 0 ? -1 : columns[x].indexOf(at);
  if (x < 0) focus(key === 'arrowdown' ? columns[0]?.[0] : top[(Math.max(0, top.indexOf(at)) + step[0] + top.length) % top.length]);
  else if (step[1] < 0 && y === 0) focus(top[0]);
  else { const c = columns[(x + step[0] + columns.length) % columns.length]; focus(c[Math.min(y + step[1], c.length - 1)]); }
  return true;
}
