// 일별 배치(daily batch).
//
// 매일(또는 수동) 실행하여:
//   1) 단일 진실 소스 website/data.json 을 다시 읽고
//   2) 스키마를 검증하고
//   3) "모든" 데이터를 다시 빌드하며, 계산 가능한 메타데이터를 최신 상태로 재계산하고
//   4) 배치/조회 시각을 스탬프하고 (meta.asOf / meta.lastUpdated / meta.batchDate / meta.revision.date)
//   5) 오프라인 폴백 website/data.js 를 재생성한다.
//
// 사용: node scripts/daily-update.mjs [--keep-asof] [--source=website/data.json]
//
// ⚠️ 데이터 신선도에 대한 정직한 고지:
//   이 스크립트는 번들에 포함된 스냅샷에서 모든 것을 다시 빌드한다. 실제 거래 데이터
//   (apartments[].prices.*.{current,currentN,currentPeriod,series,changes,...})는
//   "더 새로운 원자료"가 추가/재수집되지 않는 한 변하지 않는다. 저장소에는 실시간
//   서울시 API 키나 원본 실거래 CSV가 없고, 원본 파이프라인(verification/source_scripts/*)
//   도 로컬 스냅샷을 읽는다. 진짜 "최근(최신)" 거래로 갱신하려면 최신 원자료를
//   website/data.json 으로 제공하거나 원본 집계 파이프라인을 최신 CSV로 다시 돌려야 한다.
//   (meta.dataSnapshotDate 에 실제 스냅샷 기준일을 보존한다.)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateData } from './validate-data.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const web = path.join(root, 'website');

let source = path.join(web, 'data.json');
let keepAsOf = false;
for (const a of process.argv.slice(2)) {
  if (a.startsWith('--source=')) source = path.resolve(a.slice('--source='.length));
  else if (a === '--keep-asof') keepAsOf = true;
}

const CANONICAL_URL = 'https://daly-star-max.github.io/seoul-family-home-compass/';
const AREAS = ['59', '84', '114'];
const WEB_MODES = ['sale', 'rent'];

function todaySeoul() {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(new Date());
}

// ---- 데이터 읽기 ----
const data = JSON.parse(fs.readFileSync(source, 'utf8'));
validateData(data);
data.meta = data.meta || {};

// ---- 실제 스냅샷 기준일 보존 ----
const originalSnapshot = data.meta.dataSnapshotDate || data.meta.asOf || null;
if (originalSnapshot) data.meta.dataSnapshotDate = originalSnapshot;

// ---- 계산 가능한 메타 재계산 (웹 데이터: sale/rent만 존재) ----
const apartments = data.apartments;
data.meta.apartmentCount = apartments.length;

// 후보 375곳·25구·구별 15곳 구조 재확인(가능한 범위에서)
const districts = [...new Set(apartments.map(a => a.district))];
data.meta.districtCount = districts.length;

// 보이는 두 거래 모드의 관측/커버리지 재계산 (전세갱신·미상 등 비공개 모드는 meta에 있으면 유지)
const obs = { ...(data.meta.observationCounts || {}) };
const coverage = { ...(data.meta.priceCoverage || {}) };
for (const mode of WEB_MODES) {
  let totalN = 0;
  const cov = {};
  for (const area of AREAS) {
    let current = 0, currentNGe3 = 0, history = 0;
    for (const a of apartments) {
      const p = a.prices?.[mode]?.[area];
      if (!p) continue;
      // web data에는 totalN 필드가 없으므로 series의 n을 합산해 최근 기준 관측수를 복원
      const pTotalN = (p.totalN != null) ? p.totalN : (p.series || []).reduce((s, x) => s + (x.n || 0), 0);
      totalN += pTotalN;
      if (p.current != null) current++;
      if ((p.currentN || 0) >= 3) currentNGe3++;
      if (pTotalN > 0) history++;
    }
    cov[area] = { current, currentNGe3, history };
  }
  obs[mode] = totalN;
  coverage[mode] = cov;
}
data.meta.observationCounts = obs;
data.meta.priceCoverage = coverage;
data.meta.rentalBudgetGuardCount = apartments.filter(a => a.rentCaution).length;

// ---- 배치/조회 시각 스탬프 ----
const today = todaySeoul();
const nowIso = new Date().toISOString();
if (!keepAsOf) data.meta.asOf = today;
data.meta.lastUpdated = nowIso;
data.meta.batchDate = today;
data.meta.updateCadence = 'daily';
data.meta.updateMode = 'daily batch (node scripts/daily-update.mjs): rebuild + re-derive + restamp; transaction data only changes when newer raw data is provided';
data.meta.timezone = data.meta.timezone || 'Asia/Seoul';

// 원자료 스냅샷 한계 문구 유지(없으면 추가)
data.meta.limitations = Array.isArray(data.meta.limitations) ? data.meta.limitations : [];
const note = `데이터 신선도: 일별 배치는 매일 재빌드·재계산·재스탬프하지만, 실제 거래 값은 더 새로운 원자료가 제공되지 않으면 변하지 않음. 실제 스냅샷 기준일=${data.meta.dataSnapshotDate || '미상'}, 원자료 조회일=스냅샷 기준이며 최신 원자료 전체 재다운로드 없음.`;
if (!data.meta.limitations.some(s => s.startsWith('데이터 신선도:'))) data.meta.limitations.push(note);

// ---- revision ----
data.meta.revision = { ...(data.meta.revision || {}) };
data.meta.revision.date = today;
if (!data.meta.revision.canonicalURL) data.meta.revision.canonicalURL = CANONICAL_URL;
data.meta.revision.dataSnapshotChanged = false; // 새로운 원자료가 추가되지 않은 한

// ---- 최종 검증 + 쓰기 ----
validateData(data);
const json = JSON.stringify(data, null, 1);
fs.writeFileSync(source, json + '\n');
const js = '/* 자동 생성 파일. 직접 수정하지 마세요. 원본: website/data.json. 재생성: node scripts/daily-update.mjs (또는 build-data.mjs) */\n' +
  'window.HOME_DATA = ' + JSON.stringify(data) + ';\n';
fs.writeFileSync(path.join(path.dirname(source), 'data.js'), js);

console.log('✓ 일별 배치 완료 (daily-update)');
console.log(`  meta.asOf          = ${data.meta.asOf}`);
console.log(`  meta.batchDate     = ${data.meta.batchDate}`);
console.log(`  meta.lastUpdated   = ${data.meta.lastUpdated}`);
console.log(`  meta.dataSnapshotDate = ${data.meta.dataSnapshotDate}`);
console.log(`  apartments=${apartments.length} districts=${districts.length} rentalGuard=${data.meta.rentalBudgetGuardCount}`);
console.log(`  observationCounts(sale/rent)=${obs.sale}/${obs.rent}`);
console.log(`  출력: website/data.json, website/data.js`);
