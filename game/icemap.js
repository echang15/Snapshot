// The rink from above, net at the top, for free skate: click or drag to say where to go. Used by the game and the monitor's controls.
import { FT } from './sim.js';
import { ICE, NEAREST } from './skate.js';

const { half: H, back: B, corner: C, centre: M } = ICE, BOX = [-H - 0.4, B - 0.4, 2 * H + 0.8, M - B + 1.2];
const spot = (x, z) => `<circle cx="${x}" cy="${z}" r="4.57" fill="none" stroke="#c8102e" stroke-width=".12"/><circle cx="${x}" cy="${z}" r=".35" fill="#c8102e"/>`;

/** pick(x, z): someone chose a place, in rink metres. Returns { el, show([x, z], [to x, z]) }. */
export function iceMap(pick) {
  const el = document.createElement('div'); el.className = 'icemap'; el.setAttribute('role', 'img'); el.setAttribute('aria-label', 'Rink map: click where you want to skate');
  const rink = `M${-H} ${M + 0.4}V${B + C}A${C} ${C} 0 0 1 ${C - H} ${B}H${H - C}A${C} ${C} 0 0 1 ${H} ${B + C}V${M + 0.4}`;
  el.innerHTML = `<svg viewBox="${BOX.join(' ')}"><path d="${rink}Z" fill="#eaf2f5"/><path d="M${-NEAREST} 0A${NEAREST} ${NEAREST} 0 0 0 ${NEAREST} 0Z" fill="#9db4bd" opacity=".45"/>
    <path d="M-12.3 0H12.3" stroke="#c8102e" stroke-width=".15"/><path d="M${-H} ${64 * FT}H${H}" stroke="#1d4f9c" stroke-width=".5"/><path d="M${-H} ${M}H${H}" stroke="#c8102e" stroke-width=".5"/>
    ${spot(-22 * FT, 20 * FT)}${spot(22 * FT, 20 * FT)}<path d="M-.91 0V-1H.91V0" fill="none" stroke="#c8102e" stroke-width=".35"/><path d="${rink}" fill="none" stroke="#feb81c" stroke-width=".4"/>
    <path class="aim" stroke="#04532c" stroke-width=".18" stroke-dasharray=".6 .5"/><circle class="to" r=".7" fill="none" stroke="#04532c" stroke-width=".25"/><circle class="me" r=".95" fill="#04532c" stroke="#feb81c" stroke-width=".35"/></svg>`;
  const [aim, to, me] = ['.aim', '.to', '.me'].map((q) => el.querySelector(q));
  // The drawing ignores the pointer, so the offsets are the box's own, even when the picture is bent onto the tarp.
  const at = (e) => { e.preventDefault(); pick(BOX[0] + e.offsetX / el.offsetWidth * BOX[2], BOX[1] + e.offsetY / el.offsetHeight * BOX[3]); };
  el.addEventListener('pointerdown', at); el.addEventListener('pointermove', (e) => { if (e.buttons & 1) at(e); });
  el.style.aspectRatio = `${BOX[2]} / ${BOX[3]}`;
  return { el, show([x, z], goal) { me.setAttribute('cx', x); me.setAttribute('cy', z); aim.setAttribute('d', `M${x} ${z}L0 0`); to.style.display = goal ? '' : 'none'; if (goal) { to.setAttribute('cx', goal[0]); to.setAttribute('cy', goal[1]); } } };
}
