'use strict';

const editor = document.getElementById('cafe-editor');
const htmlInput = document.getElementById('cafe-html');
const cssInput = document.getElementById('cafe-css');
const applyButton = document.getElementById('apply-preview');
const resetButton = document.getElementById('restore-original');
const frame = document.getElementById('cafe-preview');
const statusText = document.getElementById('editor-status');

const allowedTags = new Set([
  'main', 'header', 'section', 'article', 'aside', 'footer', 'nav', 'div', 'span',
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'p', 'br', 'hr', 'ul', 'ol', 'li',
  'dl', 'dt', 'dd', 'strong', 'b', 'em', 'i', 'small', 'mark', 'sup', 'sub',
  'blockquote', 'pre', 'code', 'figure', 'figcaption', 'details', 'summary',
  'table', 'caption', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td',
]);
const allowedAttributes = new Set(['id', 'class', 'lang', 'dir', 'title', 'role', 'colspan', 'rowspan', 'scope', 'open']);

function previewMarkup(markup) {
  const documentTemplate = document.createElement('template');
  documentTemplate.innerHTML = markup;
  for (const element of documentTemplate.content.querySelectorAll('*')) {
    if (!allowedTags.has(element.localName) || element.namespaceURI !== 'http://www.w3.org/1999/xhtml') {
      element.remove();
      continue;
    }
    for (const attribute of element.getAttributeNames()) {
      if (!allowedAttributes.has(attribute) && !attribute.startsWith('aria-')) {
        element.removeAttribute(attribute);
      }
    }
  }
  return documentTemplate.innerHTML;
}

function previewStyles(styles) {
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(styles);
  return Array.from(sheet.cssRules, rule => rule.cssText)
    .filter(rule => !/[\\]|\b(?:url|image|image-set|src)\s*\(/i.test(rule))
    .join('\n');
}

function renderPreview() {
  const css = previewStyles(cssInput.value).replace(/<\/style\b/gi, '\\3c /style');
  frame.srcdoc = `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
    <style>${css}</style></head><body>${previewMarkup(htmlInput.value)}</body></html>`;
}

async function readText(path) {
  const response = await fetch(path);
  if (!response.ok) throw new Error(path);
  return response.text();
}

async function startEditor() {
  try {
    const [page, css] = await Promise.all([
      readText('/ar/aden-cafe/'),
      readText('/ar/aden-cafe/styles.css'),
    ]);
    const source = new DOMParser().parseFromString(page, 'text/html').querySelector('main');
    source.querySelector('.demo-actions')?.remove();
    const originalHtml = source.outerHTML.trim();
    function restore() {
      htmlInput.value = originalHtml;
      cssInput.value = css;
      renderPreview();
      statusText.textContent = 'تمت استعادة القالب الأصلي.';
    }
    restore();
    statusText.textContent = '';
    for (const control of [htmlInput, cssInput, applyButton, resetButton]) control.disabled = false;
    editor.addEventListener('submit', event => {
      event.preventDefault();
      renderPreview();
      statusText.textContent = 'تم تحديث المعاينة.';
      if (matchMedia('(max-width: 47rem)').matches) frame.scrollIntoView({block: 'start'});
    });
    resetButton.addEventListener('click', restore);
  } catch {
    statusText.textContent = 'تعذّر تحميل القالب. أعد تحميل الصفحة للمحاولة مرة أخرى.';
  }
}

void startEditor();
