// The product name lives here. Rename it by editing BRAND. The static index.html carries the same
// name as a fallback for scripting-off; this file rewrites every visible place from BRAND.
export const BRAND = 'emojitap';

// The logo in assets/logo.svg (a brass squircle with two arc eyes), inlined so the Pages site, which publishes only site/, carries it.
const LOGO_SHAPES = `<rect x='6' y='6' width='52' height='52' rx='18' fill='#b3792a'/><path d='M16 29q5-7 10 0M38 29q5-7 10 0' fill='none' stroke='#1d1a16' stroke-width='4' stroke-linecap='round'/>`;
export const MARK = `<svg class="mark" viewBox="0 0 64 64" aria-hidden="true">${LOGO_SHAPES.replaceAll("'", '"')}</svg>`;

// One wordmark, used by the header and the footer: same case, same markup.
export function mountWordmark(root) {
  for (const el of root.querySelectorAll('[data-wordmark]')) {
    el.textContent = '';
    el.insertAdjacentHTML('beforeend', MARK); el.append(document.createTextNode(BRAND));
  }
}

// Title and favicon: the name and the logo.
export function setIdentity() {
  document.title = BRAND;
  const svg = `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 64 64'><title>${BRAND}</title>${LOGO_SHAPES}</svg>`;
  const l = document.querySelector('link[rel=icon]'); if (l) l.href = 'data:image/svg+xml,' + encodeURIComponent(svg);
}
