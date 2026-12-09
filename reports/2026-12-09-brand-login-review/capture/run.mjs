// run.mjs <scenario-file> [only-name...]: runs each scenario in its own page; a failure does not stop the rest
import { open, done } from './lib.mjs';
const mod = await import('./' + process.argv[2]);
const only = process.argv.slice(3);
for (const [name, opts, fn] of mod.default) {
  if (only.length && !only.some((o) => name.startsWith(o))) continue;
  const h = await open(opts);
  try { await fn(h); } catch (e) { console.log('FAILED', name, String(e).split('\n')[0].slice(0, 160)); try { await h.shot('FAILED-' + name); await h.labels(); } catch {} }
  await h.close();
}
await done();
