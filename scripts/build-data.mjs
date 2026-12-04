// website/data.json(단일 진실 소스)을 검증하고:
//   1) data.json 을 정규화(JSON pretty)하여 다시 쓰고
//   2) 오프라인/file:// 폴백용 website/data.js(window.HOME_DATA=...) 를 생성한다.
// 사용: node scripts/build-data.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateData } from './validate-data.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const web = path.join(root, 'website');
const src = path.join(web, 'data.json');

const raw = fs.readFileSync(src, 'utf8');
const data = JSON.parse(raw);
validateData(data);

const json = JSON.stringify(data, null, 1);
fs.writeFileSync(src, json + '\n');
const js = '/* 자동 생성 파일. 직접 수정하지 마세요. 원본: website/data.json. 재생성: node scripts/build-data.mjs */\n' +
  'window.HOME_DATA = ' + JSON.stringify(data) + ';\n';
fs.writeFileSync(path.join(web, 'data.js'), js);

console.log(`✓ data.json 검증 통과 (apartments=${data.apartments.length}, asOf=${data.meta.asOf})`);
console.log(`✓ 생성: website/data.js (폴백)`);
