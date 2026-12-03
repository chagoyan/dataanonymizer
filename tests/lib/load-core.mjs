// Loads the page's Core module (pure data functions, no DOM) out of the HTML so it can be
// tested in Node. Core must sit between `const Core = (() => {` and `/* CORE:END */`.
import fs from 'node:fs';
import vm from 'node:vm';

export function loadCore(htmlPath) {
  const html = fs.readFileSync(htmlPath, 'utf8');
  const start = html.indexOf('const Core = (() => {');
  const end = html.indexOf('/* CORE:END */');
  if (start < 0 || end < 0) throw new Error('Core block not found');
  const src = html.slice(start, end) + '\nglobalThis.Core = Core;';
  const ctx = { crypto: globalThis.crypto, TextDecoder, console };
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  vm.runInContext(src, ctx);
  return ctx.Core;
}
