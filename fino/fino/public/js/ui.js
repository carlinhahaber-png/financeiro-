export function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs ?? {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'style') Object.assign(el.style, v); // via CSSOM (compatível com a CSP)
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'value') el.value = v;
    else if (k in el && typeof v !== 'string') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat()) if (kid !== null && kid !== undefined && kid !== false) el.append(kid.nodeType ? kid : document.createTextNode(kid));
  return el;
}

export const brl = (cents) => (cents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
export const fmtDate = (iso) => iso ? iso.split('-').reverse().join('/') : '';
export const monthLabel = (ym) => new Date(`${ym}-15T12:00:00`).toLocaleDateString('pt-BR', { month: 'short' }).replace('.', '');

/** "1.234,56" ou "1234.56" → 123456 (centavos). Retorna null se inválido. */
export function parseMoney(text) {
  let s = String(text).trim().replace(/[R$\s]/g, '');
  if (!s) return null;
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  const n = Number(s);
  return Number.isFinite(n) ? Math.round(n * 100) : null;
}

import { toast as fxToast } from './fx.js';
export const toast = (message, kind = 'ok') => fxToast(message, null, kind);
export const ddmm = (iso) => (iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}` : '');
const SVG = 'http://www.w3.org/2000/svg';
export function I(name) {
  const s = document.createElementNS(SVG, 'svg'); s.setAttribute('class', 'i'); s.setAttribute('aria-hidden', 'true');
  const u = document.createElementNS(SVG, 'use'); u.setAttribute('href', `/icons.svg#i-${name}`); s.append(u); return s;
}
export function infoDialog(title, body, label = 'Entendi') {
  const dlg = h('dialog', {}, h('div', { class: 'box' }, h('h2', { class: 'serif' }, title), ...body, h('div', { class: 'form-actions' }, h('button', { class: 'btn', onclick: () => dlg.close() }, label))));
  dlg.addEventListener('close', () => dlg.remove()); document.body.append(dlg); dlg.showModal();
}

/** Abre um formulário em <dialog>. fields: [{name,label,type,options,required,value,hint}] */
export function formDialog({ title, fields, submitLabel = 'Salvar', onSubmit, note }) {
  return new Promise((resolve) => {
    const dlg = h('dialog');
    const formError = h('div', { class: 'form-error', hidden: true, role: 'alert' });
    const wrappers = {};
    const inputs = fields.map((f) => {
      const common = { id: `f-${f.name}`, name: f.name, required: f.required !== false, value: f.value ?? '' };
      let input;
      if (f.type === 'select') input = h('select', common, f.options.map((o) => h('option', { value: o.value, selected: o.value === f.value }, o.label)));
      else input = h('input', { ...common, type: f.type ?? 'text', autocomplete: f.autocomplete ?? 'off', inputmode: f.inputmode, min: f.min, max: f.max, step: f.step, placeholder: f.placeholder });
      const err = h('div', { class: 'err', 'aria-live': 'polite' });
      wrappers[f.name] = { box: h('div', { class: 'field' }, h('label', { for: common.id }, f.label), input, f.hint && h('small', { class: 'muted' }, f.hint), err), err };
      return input;
    });
    const submit = h('button', { class: 'btn', type: 'submit' }, submitLabel);
    const cancel = h('button', { class: 'btn o', type: 'button', onclick: () => dlg.close() }, 'Cancelar');
    const form = h('form', { novalidate: true }, h('h2', { class: 'serif' }, title), note && h('p', { class: 'muted' }, note), formError,
      ...Object.values(wrappers).map((w) => w.box), h('div', { class: 'form-actions' }, cancel, submit));
    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      Object.values(wrappers).forEach((w) => { w.err.textContent = ''; w.box.classList.remove('invalid'); });
      formError.hidden = true;
      const values = Object.fromEntries(inputs.map((i) => [i.name, i.value]));
      submit.disabled = true;
      try { await onSubmit(values); dlg.close('ok'); }
      catch (e) {
        const fieldErrs = (e.details ?? []).filter((d) => wrappers[d.field]);
        fieldErrs.forEach((d) => { wrappers[d.field].err.textContent = d.message; wrappers[d.field].box.classList.add('invalid'); });
        if (!fieldErrs.length) { formError.textContent = e.message ?? 'Algo deu errado.'; formError.hidden = false; }
        else { formError.textContent = 'Corrija os campos destacados.'; formError.hidden = false; }
      } finally { submit.disabled = false; }
    });
    dlg.append(form);
    dlg.addEventListener('close', () => { dlg.remove(); resolve(dlg.returnValue === 'ok'); });
    document.body.append(dlg); dlg.showModal();
    inputs[0]?.focus();
  });
}

export function confirmDialog(title, text, confirmLabel = 'Confirmar') {
  return new Promise((resolve) => {
    const dlg = h('dialog', {}, h('form', { method: 'dialog' }, h('h2', { class: 'serif' }, title), h('p', { class: 'muted' }, text),
      h('div', { class: 'form-actions' }, h('button', { class: 'btn o', value: 'no' }, 'Cancelar'), h('button', { class: 'btn danger', value: 'yes' }, confirmLabel))));
    dlg.addEventListener('close', () => { resolve(dlg.returnValue === 'yes'); dlg.remove(); });
    document.body.append(dlg); dlg.showModal();
  });
}

export function errorPanel(err, retry) {
  return h('div', { class: 'error-panel', role: 'alert' }, h('strong', {}, 'Não foi possível carregar esta tela.'), h('span', {}, err.message),
    retry && h('button', { class: 'btn sm', onclick: retry }, 'Tentar de novo'));
}
