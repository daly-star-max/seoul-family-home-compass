// 일별 데이터 업데이트 진입점.
//
// 사용 예:
//   node scripts/update-data.mjs                      # 현재 data.json을 검증하고 meta.asOf=오늘(KST), lastUpdated=지금으로 갱신 + 빌드
//   node scripts/update-data.mjs --date=2026-12-05    # 기준일(meta.asOf)을 지정
//   node scripts/update-data.mjs new-data.json        # 새로 받은 데이터 파일로 data.json을 교체(검증 후) + 빌드
//   node scripts/update-data.mjs --file=new-data.json # 위와 동일
//   node scripts/update-data.mjs --keep-date          # meta.asOf를 건드리지 않음
//
// 데이터 구조는 기존 v4와 동일해야 합니다(meta + apartments[375] + sources + geo + educationMeta + routeMeta).
// 개별 단지 가격/시계열은 apartments[].prices.{sale,rent}.{59,84,114}.{current,series,changes,...} 형식을 유지하세요.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateData } from './validate-data.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const web = path.join(root, 'website');
const target = path.join(web, 'data.json');

// ---- 인자 파싱 ----
let file = null, date = null, keepDate = false;
for (const a of process.argv.slice(2)) {
  if (a.startsWith('--file=')) file = a.slice('--file='.length);
  else if (a.startsWith('--date=')) date = a.slice('--date='.length);
  else if (a === '--keep-date') keepDate = true;
  else if (!a.startsWith('--')) file = a;
}

// ---- 오늘(Asia/Seoul) YYYY-MM-DD ----
function todaySeoul() {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(new Date());
}

// ---- 데이터 읽기 ----
let data;
if (file) {
  const src = path.resolve(file);
  data = JSON.parse(fs.readFileSync(src, 'utf8'));
  console.log(`입력 파일 사용: ${src}`);
} else {
  data = JSON.parse(fs.readFileSync(target, 'utf8'));
}

data.meta = data.meta || {};
if (!keepDate) data.meta.asOf = date || todaySeoul();
if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error(`--date 형식이 잘못됨: ${date} (YYYY-MM-DD)`);
data.meta.timezone = data.meta.timezone || 'Asia/Seoul';
data.meta.updateCadence = 'daily';
data.meta.lastUpdated = new Date().toISOString();
data.meta.updateMode = 'static-json; edit website/data.json and push, or run node scripts/update-data.mjs';

validateData(data);

// ---- data.json 쓰기 ----
fs.writeFileSync(target, JSON.stringify(data, null, 1) + '\n');

// ---- data.js 폴백 재생성 (build-data와 동일 규칙) ----
const js = '/* 자동 생성 파일. 직접 수정하지 마세요. 원본: website/data.json. 재생성: node scripts/build-data.mjs */\n' +
  'window.HOME_DATA = ' + JSON.stringify(data) + ';\n';
fs.writeFileSync(path.join(web, 'data.js'), js);

console.log(`✓ 업데이트 완료`);
console.log(`  meta.asOf      = ${data.meta.asOf}`);
console.log(`  meta.lastUpdated= ${data.meta.lastUpdated}`);
console.log(`  apartments     = ${data.apartments.length}`);
console.log(`  출력: website/data.json, website/data.js`);
console.log(`  배포: git add website/data.json website/data.js && git commit -m "data: daily update ${data.meta.asOf}" && git push`);
