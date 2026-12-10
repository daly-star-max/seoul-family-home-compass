# 우리집 찾기 나침반 · Seoul Family Home Compass

서울 25개 구, 대단지 375곳을 대상으로 매매·신규전세 가격(24개월 추이), 학교·학원, 지하철 통근, 가족 조건을 한 화면에서 비교하는 정적 웹사이트입니다. (원본 제작물 v4를 **일별 데이터 업데이트 가능** 형태로 개조했습니다.)

- 사이트 루트: `website/`
- 빌드/배포: GitHub Pages + GitHub Actions (`.github/workflows/pages.yml`)

## 🔁 일별 데이터 업데이트 (daily update)

데이터는 **코드와 완전히 분리**되어 있습니다. 매일 갱신하려면 데이터 파일만 바꾸면 됩니다.

### 단일 진실 소스
- **`website/data.json`** — 앱이 매번 새로 불러오는 정적 JSON. (`fetch('data.json')`)
- `website/data.js` — 위에서 **자동 생성**되는 오프라인/`file://` 폴백(`window.HOME_DATA`). **직접 수정하지 마세요.**

### 매일 갱신하는 법 (택1)

1. **파일 교체 + push**
   ```bash
   # 새로 받은 데이터(같은 스키마)로 교체
   cp /path/to/new-data.json website/data.json
   # 기준일 스탬프 + 검증 + data.js 재생성
   node scripts/update-data.mjs            # meta.asOf=오늘(KST)
   # 또는: node scripts/update-data.mjs /path/to/new-data.json --date=2026-12-05

   git add website/data.json website/data.js
   git commit -m "data: daily update $(date +%F)"
   git push
   ```
2. **수기 편집 + push**
   `website/data.json`을 열어 값을 고친 뒤 `meta.asOf`를 오늘 날짜(`YYYY-MM-DD`)로 바꾸고 push 하세요. push 시 CI가 `node scripts/build-data.mjs`로 검증·정규화·`data.js` 재생성 후 배포합니다.
3. **아무것도 안 바꿔도** 매일 `schedule`로 CI가 다시 빌드·배포합니다.

### 데이터 스키마 (v4 유지)
```
{
  "meta": { "asOf": "YYYY-MM-DD", "timezone": "Asia/Seoul",
            "periodStart": "2024-10-01", "periodEnd": "2026-09-30",
            "pricePeriod": "2026-07~2026-09", "priceUnit": "억원", ... },
  "sources": [...], "geo": {FeatureCollection...},
  "educationMeta": {...}, "routeMeta": {...},
  "apartments": [ { "id","name","district","dong","address","lat","lng","households",...,
      "prices": { "sale": {"59":{"current","currentN","currentPeriod","series":[{"month","median","n",...}],
                                   "changes":{"12":{...},"24":{...}}, ...}, "84":{...}, "114":{...}},
                  "rent": {...} },
      "education": {...}, "routes": {...}, ... } ]  // 375개
}
```
- `meta.asOf` : 화면 "… 기준" 표시일 (`app.js`가 자동 반영)
- `meta.periodStart/periodEnd`, `meta.pricePeriod` : 표시 기간/대표가격 기간 (`periodText()`가 자동 반영)
- `prices.*.*.changes.{12,24}` : 기간 변화율. `endPeriod`는 `meta.pricePeriod` 폴백.

스크립트:
- `node scripts/daily-update.mjs [--keep-asof] [--source=X]` — **일별 배치**: 모든 데이터 재빌드 + 계산 가능 메타 재계산(`apartmentCount`, `observationCounts`, `priceCoverage`, `rentalBudgetGuardCount`, `districtCount`, `revision.date` …) + 스탬프(`asOf`, `lastUpdated`, `batchDate`, `updateCadence=daily`, `dataSnapshotDate` 보존) + `data.js` 재생성 + 검증. GitHub Actions가 `schedule`(매일 KST 03:00)/push/수동으로 실행.
- `node scripts/build-data.mjs` — 검증 + `data.json` 정규화 + `data.js` 폴백 재생성
- `node scripts/update-data.mjs [--file=X] [--date=YYYY-MM-DD] [--keep-date]` — 수동 갱신 + 빌드
- 검증 규칙: `scripts/validate-data.mjs`

> ⚠️ **데이터 신선도(정직한 고지):** 일별 배치는 매일 모든 것을 다시 빌드·재계산·재스탬프하지만, **실제 거래 값(`apartments[].prices.*.{current,series,changes,...}`)은 "더 새로운 원자료"가 제공되지 않으면 변하지 않습니다.** 저장소에는 실시간 서울시 API 키나 원본 실거래 CSV가 없고, 원본 파이프라인(`verification/source_scripts/*`)도 로컬 스냅샷을 읽습니다. 진짜 최신 거래로 갱신하려면 최신 원자료를 `website/data.json`으로 제공하거나 원본 집계 파이프라인을 최신 CSV로 다시 실행하세요. 실제 스냅샷 기준일은 `meta.dataSnapshotDate`(현재 `2026-10-29`), `meta.asOf`=조회/배치일, `meta.lastUpdated`=최종 재빌드 시각으로 분리했습니다.

## 로컬 미리보기
`file://`로 직접 열어도 동작하지만(=`data.js` 폴백), `data.json` 최신 반영을 위해 **로컬 서버**를 권장합니다.
```bash
cd website
npx serve .            # 또는: python -m http.server 8000
```

## GitHub Pages 배포
- 리포지토리 **Settings → Pages → Build and deployment → Source = GitHub Actions** 로 설정하세요.
- `main` push / 매일 schedule / 수동(`workflow_dispatch`) 시 `.github/workflows/pages.yml`이 `website/`를 배포합니다.
- 배포 주소: `https://<owner>.github.io/<repo>/`

## 개인정보/공개 범위
- 데이터는 **공공데이터(서울시 공동주택·실거래·학교·학원·지하철 등)** 기반 후보 요약이며 개인 식별정보를 포함하지 않습니다.
- 사용자가 화면에 입력한 가족 조건(자녀·통근·예산 등)은 **브라우저 메모리에서만** 처리되며 저장·전송되지 않습니다.
- 무료 GitHub Pages는 **공개 리포지토리**가 필요합니다. 민감 자료를 넣지 마세요.

## 한계
원본 v4 `START_HERE`의 한계를 그대로 승계합니다: 신고가격≠현재 매도호가, 가격지수 아님, 무거래월 보간 없음, 표본 1~2행 참고값, 현장·배정·입주자격 미확인 등. 데이터 갱신 시에도 `meta.limitations`를 유지하세요.
 
