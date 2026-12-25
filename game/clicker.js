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
