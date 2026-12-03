// Loads the real page into jsdom so UI flows can be driven from Node. Files are dropped with
// stand-in File objects whose contents can be held back (deferred) to test slow reads.
import fs from 'node:fs';
import { JSDOM, VirtualConsole } from 'jsdom';

export function openPage(htmlPath) {
  const html = fs.readFileSync(htmlPath, 'utf8');
  const errors = [];
  const vc = new VirtualConsole();
  vc.on('jsdomError', (e) => errors.push(String(e && e.message || e)));
  vc.on('error', (...a) => errors.push(a.join(' ')));
  const dom = new JSDOM(html, {
    runScripts: 'dangerously', pretendToBeVisual: true, virtualConsole: vc,
    beforeParse(w) {
      w.TextDecoder = TextDecoder;
      if (!w.crypto || !w.crypto.getRandomValues) w.crypto = globalThis.crypto;
      w.Element.prototype.scrollIntoView = () => {};
      w.scrollTo = () => {};
    },
  });
  const w = dom.window;
  const $ = (s) => w.document.querySelector(s);
  // Waits for one drawn frame (the page waits for one before reading a file), then a few more ticks.
  const flush = async (n = 5) => {
    await new Promise(r => w.requestAnimationFrame(() => setTimeout(r, 0)));
    for (let i = 0; i < n; i++) await new Promise(r => setTimeout(r, 0));
  };
  const state = (expr) => w.eval(expr); // reads the page's own top-level const/let bindings

  // A File stand-in whose contents arrive only when release() is called (or at once).
  function fakeFile(name, text, { deferred = false } = {}) {
    let release;
    const p = new Promise(r => { release = () => r(new TextEncoder().encode(text).buffer); });
    if (!deferred) release();
    return { file: { name, arrayBuffer: () => p }, release };
  }
  function drop(zoneId, file) {
    const ev = new w.Event('drop', { bubbles: true, cancelable: true });
    Object.defineProperty(ev, 'dataTransfer', { value: { files: [file] } });
    w.document.getElementById(zoneId).dispatchEvent(ev);
  }
  const click = (sel) => $(sel).dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
  const type = (sel, value) => { $(sel).value = value; $(sel).dispatchEvent(new w.Event('input', { bubbles: true })); };
  const zoneName = (id) => { const f = w.document.querySelector(`#${id} .fname`); return f ? f.textContent : null; };
  return { w, $, flush, state, fakeFile, drop, click, type, zoneName, errors };
}
