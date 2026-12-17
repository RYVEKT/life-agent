// 判断エンジンをそのまま埋め込み、1ファイルで開けるデモを作る。
import { readFileSync, writeFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';

const root = new URL('../', import.meta.url);
const read = (p) => readFileSync(new URL(p, root), 'utf8');
const engine = ['src/engine/state.ts', 'src/engine/candidates.ts', 'src/engine/plan.ts', 'src/sim/sample.ts']
  .map((p) => stripTypeScriptTypes(read(p))
    .replace(/^import [^;]*;\r?$/gm, '')
    .replace(/^export /gm, ''))
  .join('\n');
writeFileSync(new URL('demo/index.html', root), read('demo/template.html').replace('/*ENGINE*/', () => engine));
console.log('demo/index.html を作成しました');
