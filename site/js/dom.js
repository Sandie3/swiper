// Small DOM helpers. Text always goes in as text nodes, never as HTML.
export function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...children.flat(9).filter(c => c !== null && c !== undefined && c !== false && c !== ''));
  return el;
}
export const $ = id => document.getElementById(id);

const PATHS = {
  skip: 'M6 6l12 12M18 6L6 18',
  watched: 'M4.5 12.5l5 5L19.5 7',
  later: 'M7 4h10v16l-5-4-5 4z',
  heart: 'M12 20C5 15 3.5 11.6 3.5 8.8 3.5 6.2 5.5 4.5 7.8 4.5c1.8 0 3.3 1 4.2 2.6.9-1.6 2.4-2.6 4.2-2.6 2.3 0 4.3 1.7 4.3 4.3 0 2.8-1.5 6.2-8.5 11.2z',
  undo: 'M9 6L4.5 10.5 9 15M5 10.5h9a5 5 0 010 10h-3',
  info: 'M12 11v6M12 7.2v.1M12 3a9 9 0 100 18 9 9 0 000-18z',
  remove: 'M5 7h14M10 4h4M7 7l1 13h8l1-13',
  play: 'M8 5l11 7-11 7z',
  close: 'M6 6l12 12M18 6L6 18',
  deck: 'M4 7l10-3 4 13-10 3zM17 6l3 1v12',
  seen: 'M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 17l2.3 2.3L20.5 15',
  lists: 'M9 6h11M9 12h11M9 18h11M4.5 6h.01M4.5 12h.01M4.5 18h.01',
  search: 'M10.5 4a6.5 6.5 0 100 13 6.5 6.5 0 000-13zM15.5 15.5L20 20',
  settings: 'M4 7h9M17 7h3M4 17h3M11 17h9M15 4.5v5M9 14.5v5',
};
export function icon(name) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('class', `icon icon-${name}`);
  const path = document.createElementNS(ns, 'path');
  path.setAttribute('d', PATHS[name]);
  svg.append(path);
  return svg;
}

/** A poster that falls back to the film's title when it is missing or fails to load. */
export function poster(src, title, cls) {
  const box = h('div', { class: `poster ${cls || ''}` }, h('span', { class: 'poster-title', 'aria-hidden': 'true' }, title));
  if (src) {
    const img = h('img', { alt: '', draggable: 'false', decoding: 'async', referrerpolicy: 'no-referrer' });
    img.addEventListener('load', () => box.classList.add('loaded'));
    img.addEventListener('error', () => img.remove());
    img.src = src;
    box.append(img);
  }
  return box;
}

let toastTimer;
export function toast(message, action) {
  const box = $('toast');
  clearTimeout(toastTimer);
  const hide = () => { box.replaceChildren(); };
  box.replaceChildren(h('div', { class: 'toast' }, h('span', {}, message),
    action && h('button', { class: 'text-btn', onclick: () => { hide(); action.run(); } }, action.label)));
  if (!action?.sticky) toastTimer = setTimeout(hide, action ? 5000 : 3000);
}
