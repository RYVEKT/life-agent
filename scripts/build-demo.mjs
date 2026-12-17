// 判断エンジンをそのまま埋め込み、1ファイルで開けるデモと段階A用アプリを作る。
import { readFileSync, writeFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';

const root = new URL('../', import.meta.url);
const read = (p) => readFileSync(new URL(p, root), 'utf8');
const bundle = (paths) => paths
  .map((p) => stripTypeScriptTypes(read(p))
    .replace(/^import [^;]*;\r?$/gm, '')
    .replace(/^export /gm, ''))
  .join('\n');

function fill(template, replacements) {
  let out = template;
  for (const [marker, code] of Object.entries(replacements)) {
    out = out.replace(marker, () => code);
  }
  return out;
}

const enginePaths = ['src/engine/state.ts', 'src/engine/candidates.ts', 'src/engine/plan.ts'];

const demoEngine = bundle([...enginePaths, 'src/sim/sample.ts']);
writeFileSync(new URL('demo/index.html', root), fill(read('demo/template.html'), { '/*ENGINE*/': demoEngine }));

const aCode = fill(read('demo/a-template.html'), {
  '/*ENGINE*/': bundle(enginePaths),
  '/*TRACKER*/': bundle(['src/amode/tracker.ts']),
  '/*APP*/': read('demo/a-app.js'),
});
writeFileSync(new URL('demo/a.html', root), aCode);

console.log('demo/index.html と demo/a.html を作成しました');
