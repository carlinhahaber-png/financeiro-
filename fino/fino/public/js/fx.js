// Efeitos compartilhados: brilho que segue o mouse, inclinação 3D, botões magnéticos, tema e gráficos SVG.
export const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
export const icon = (name) => `<svg class="i" aria-hidden="true"><use href="/icons.svg#i-${name}"/></svg>`;

export function spark(data, w, h, id) {
  const mx = Math.max(...data), mn = Math.min(...data), span = mx - mn || 1;
  const pts = data.map((v, i) => [(i / Math.max(1, data.length - 1)) * w, h - 6 - ((v - mn) / span) * (h - 18)].map((n) => n.toFixed(1)));
  const line = 'M' + pts.map((p) => p.join(',')).join('L');
  return `<svg class="sk" viewBox="0 0 ${w} ${h}" aria-hidden="true"><defs><linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#CDAA80" stop-opacity=".5"/><stop offset="1" stop-color="#CDAA80" stop-opacity="0"/></linearGradient></defs><path d="${line}L${w},${h}L0,${h}Z" fill="url(#${id})"/><path class="dl" pathLength="1" d="${line}" fill="none" stroke="#E8CFA6" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
}

export function initHover() {
  if (!matchMedia('(hover:hover)').matches || reduced) return;
  addEventListener('pointermove', (e) => {
    const el = e.target.closest?.('.cd,.sc'); if (!el) return;
    const r = el.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
    el.style.setProperty('--mx', `${x}px`); el.style.setProperty('--my', `${y}px`);
    if (el.classList.contains('tl')) { el.style.setProperty('--ry', `${((x / r.width - 0.5) * 7).toFixed(2)}deg`); el.style.setProperty('--rx', `${((0.5 - y / r.height) * 7).toFixed(2)}deg`); }
  });
  document.addEventListener('pointerout', (e) => { const el = e.target.closest?.('.tl'); if (el && !el.contains(e.relatedTarget)) { el.style.setProperty('--rx', '0deg'); el.style.setProperty('--ry', '0deg'); } });
  const gsap = window.gsap; if (!gsap) return;
  document.addEventListener('pointermove', (e) => {
    const b = e.target.closest?.('.btn'); if (!b) return; const r = b.getBoundingClientRect();
    gsap.to(b, { x: (e.clientX - r.left - r.width / 2) * 0.2, y: (e.clientY - r.top - r.height / 2) * 0.3, duration: 0.3, overwrite: 'auto' });
  });
  document.addEventListener('pointerout', (e) => { const b = e.target.closest?.('.btn'); if (b && !b.contains(e.relatedTarget)) gsap.to(b, { x: 0, y: 0, duration: 0.5, ease: 'elastic.out(1,.5)' }); });
}

export function toggleTheme() {
  const d = document.documentElement;
  const dark = d.dataset.theme ? d.dataset.theme === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches;
  d.dataset.theme = dark ? 'light' : 'dark';
  try { localStorage.setItem('fino-theme', d.dataset.theme); } catch { /* sem armazenamento: vale só nesta visita */ }
}

let tt, undoFn;
/** Toast com "Desfazer" opcional (controle e liberdade). */
export function toast(message, undo, kind) {
  let box = document.getElementById('ts');
  if (!box) {
    box = document.createElement('div'); box.id = 'ts'; box.className = 'ts'; box.setAttribute('role', 'status');
    box.innerHTML = '<span id="tm"></span><button type="button" id="un">Desfazer</button>'; document.body.append(box);
    box.querySelector('#un').addEventListener('click', () => { undoFn?.(); box.classList.remove('on'); });
  }
  box.querySelector('#tm').textContent = message; undoFn = undo; box.querySelector('#un').hidden = !undo;
  box.classList.toggle('err', kind === 'error'); box.classList.add('on');
  clearTimeout(tt); tt = setTimeout(() => box.classList.remove('on'), kind === 'error' ? 7000 : 5000);
}
