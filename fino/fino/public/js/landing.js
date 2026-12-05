import Lenis from '/vendor/lenis/lenis.mjs';
import { api } from './api.js';
import { reduced, spark, initHover, toggleTheme, toast } from './fx.js';

const $ = (s) => document.querySelector(s), $$ = (s) => [...document.querySelectorAll(s)];
const { gsap, ScrollTrigger } = window;
const canAnimate = !!(gsap && ScrollTrigger) && !reduced;
const warn = (msg) => `<svg class="i" aria-hidden="true"><use href="/icons.svg#i-alert"/></svg> ${msg}`;

$('#sk1').innerHTML = spark([30, 34, 31, 40, 38, 46, 44, 52, 50, 58, 57, 66], 240, 80, 'g1');

// Rolagem suave (Lenis) sincronizada com o ScrollTrigger
let lenis;
if (canAnimate) {
  gsap.registerPlugin(ScrollTrigger);
  lenis = new Lenis({ lerp: 0.09 });
  lenis.on('scroll', ScrollTrigger.update);
  gsap.ticker.add((t) => lenis.raf(t * 1000));
  gsap.ticker.lagSmoothing(0);
}
$$('[data-go]').forEach((a) => a.addEventListener('click', (e) => {
  e.preventDefault(); const t = $(a.getAttribute('href'));
  if (lenis) lenis.scrollTo(t, { offset: -70 }); else t.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth' });
}));
initHover();
$('#theme').addEventListener('click', toggleTheme);

// Revelações, barras e contadores
$$('.gr,.stp,.sg4,.stats').forEach((p) => [...p.children].forEach((c, i) => c.style.setProperty('--d', i)));
$$('.mb u').forEach((u) => u.style.setProperty('--w', u.dataset.w));
const io = new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) { e.target.classList.add('vis'); io.unobserve(e.target); } }), { threshold: 0.15 });
$$('.rv').forEach((e) => (reduced ? e.classList.add('vis') : io.observe(e)));
if (canAnimate) {
  $$('[data-n]').forEach((el) => { const n = +el.dataset.n, o = { v: 0 }; el.textContent = '0';
    ScrollTrigger.create({ trigger: el, start: 'top 92%', once: true, onEnter: () => gsap.to(o, { v: n, duration: 1.6, ease: 'power2.out', onUpdate: () => { el.textContent = Math.round(o.v); } }) }); });
  gsap.from('.hero .ln i', { yPercent: 110, duration: 1.1, stagger: 0.12, ease: 'power4.out', delay: 0.2 });
  gsap.from('.hero .eyebrow,.hero .sub,.hero .row,.hero .chips', { y: 24, opacity: 0, duration: 0.9, stagger: 0.12, delay: 0.7, ease: 'power3.out' });
  gsap.from('.hv>*', { y: 60, opacity: 0, duration: 1.2, stagger: 0.15, delay: 0.5, ease: 'power3.out' });
  gsap.fromTo('.line', { scaleX: 0 }, { scaleX: 1, ease: 'none', scrollTrigger: { trigger: '#como', start: 'top 55%', end: 'bottom 75%', scrub: true } });
  addEventListener('pointermove', (e) => { const x = e.clientX / innerWidth - 0.5, y = e.clientY / innerHeight - 0.5;
    $$('.hv>[data-d]').forEach((el) => gsap.to(el, { x: x * el.dataset.d, y: y * el.dataset.d, duration: 0.9, ease: 'power2.out', overwrite: 'auto' })); });
}

// Esfera 3D: se o WebGL falhar, a página segue completa sem ela
(async () => {
  try {
    const { createSphere } = await import('./scene.js');
    const sphere = createSphere($('#gl'), { reduced });
    $('#gl').addEventListener('sphere-lost', () => document.documentElement.classList.add('no-webgl'));
    if (!canAnimate) return;
    gsap.timeline({ scrollTrigger: { trigger: '#site', start: 'top top', end: 'bottom bottom', scrub: 1 } })
      .to(sphere.state, { x: -2.6, s: 0.8, ry: 3.14, o: 0.4, duration: 1 })
      .to(sphere.state, { x: 2.6, s: 0.9, ry: 6.28, o: 0.35, duration: 1 })
      .to(sphere.state, { x: 0, s: 1.6, ry: 9.42, o: 0.9, duration: 1 });
    gsap.ticker.add((t) => sphere.draw(t));
  } catch (err) { console.warn('WebGL indisponível:', err); document.documentElement.classList.add('no-webgl'); }
})();

// Entrar e criar conta (API real)
const dlg = $('#auth'), form = $('#auth-form'), errBox = $('#auth-error');
let mode = 'login';
function setMode(m) {
  mode = m;
  $$('[data-mode]').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.mode === m)));
  $('#name-field').hidden = m === 'login'; $('#auth-title').textContent = m === 'login' ? 'Entrar' : 'Criar conta'; $('#auth-submit').textContent = m === 'login' ? 'Entrar' : 'Criar conta grátis';
  form.password.autocomplete = m === 'login' ? 'current-password' : 'new-password'; errBox.hidden = true;
}
$$('[data-open-auth]').forEach((b) => b.addEventListener('click', () => { setMode(b.dataset.openAuth); dlg.showModal(); form.email.focus(); }));
$$('[data-mode]').forEach((b) => b.addEventListener('click', () => setMode(b.dataset.mode)));
$('#auth-close').addEventListener('click', () => dlg.close());
if (new URLSearchParams(location.search).has('login')) { setMode('login'); dlg.showModal(); }

function showFieldErrors(root, err) {
  for (const d of err.details ?? []) { const f = root.querySelector(`[name="${d.field}"]`)?.closest('.field'); if (f) { f.classList.add('invalid'); f.querySelector('.err').textContent = d.message; } }
}
form.addEventListener('submit', async (e) => {
  e.preventDefault(); const btn = $('#auth-submit'); errBox.hidden = true;
  form.querySelectorAll('.field').forEach((f) => { f.classList.remove('invalid'); f.querySelector('.err').textContent = ''; });
  btn.disabled = true;
  try {
    const body = { email: form.email.value, password: form.password.value }; if (mode === 'register') body.name = form.name.value;
    await api.post(`/auth/${mode}`, body); location.href = '/app';
  } catch (err) { showFieldErrors(form, err); errBox.textContent = err.details?.length ? 'Corrija os campos destacados.' : err.message; errBox.hidden = false; }
  finally { btn.disabled = false; }
});

// Formulário da página: validação em português, com a saída para o erro
const su = $('#su');
su.addEventListener('submit', async (e) => {
  e.preventDefault();
  const emailOk = /^\S+@\S+\.\S+$/.test(su.email.value.trim()), terms = su.terms.checked, passOk = su.password.value.length >= 10;
  $('#er-name').innerHTML = su.name.value.trim() ? '' : warn('Informe como podemos chamar você.');
  $('#er-email').innerHTML = emailOk ? '' : warn('Confira o e-mail: ele precisa de @ e domínio, como nome@email.com.');
  $('#er-pass').innerHTML = passOk ? '' : warn('Use pelo menos 10 caracteres. Uma frase longa funciona bem.');
  $('#er-terms').innerHTML = terms ? '' : warn('Para criar a conta, aceite os Termos e a Política de Privacidade.');
  if (!su.name.value.trim() || !emailOk || !passOk || !terms) return;
  const btn = su.querySelector('button[type=submit]'); btn.disabled = true;
  try { await api.post('/auth/register', { name: su.name.value, email: su.email.value, password: su.password.value }); toast('Conta criada. Abrindo o seu painel…'); setTimeout(() => { location.href = '/app'; }, 900); }
  catch (err) { $('#er-email').innerHTML = warn(err.details?.length ? err.details.map((d) => d.message).join(' ') : err.message); }
  finally { btn.disabled = false; }
});
