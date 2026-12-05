#!/usr/bin/env python3
"""서울시 25구 × 구별 최대 30개 실데이터 후보로 website/data.json 재구성.

- 원본 단지 마스터: data/apartments-OA-15818.csv (서울시 OA-15818, cp949, 공개 CSV)
- 규칙(verification/source_scripts/selection/build_selection.py 단순화·정직화):
  k-세대타입(분양형태)=='임대' 제외 / k-단지분류 in {아파트,주상복합} / 사용허가여부=='Y'
  k-전체세대수>0 / 좌표X·좌표Y·kapt도로명주소·k-사용검사일-사용승인일 필수 / 조회일 이후 승인일 제외
- 구별 세대수 순, **구별 최대 30개(N=30), 30개 없는 구는 가용 수만**. 
- 기존 website/data.json 의 375곳(prices/education/routes 풍부) 우선 보존, 부족분은 raw 추가.
- **추가된 단지**: 단지 마스터(OA-15818)만. 실거래/학교/교통 원자료 없음 →
  prices = 미확인(24개월 null, pct=null, issue), education/routes = 빈 값. **가짜 가격/학교/교통 생성 안 함.**
- meta.candidatesPerDistrict=30, meta.apartmentCount=실제, meta.selection/limitations 갱신.

실행: python scripts/build_district30.py
"""
import csv, json, collections
from pathlib import Path

N = 30
AREAS = ['59', '84', '114']
PYEONG = {'59': '24', '84': '34', '114': '44'}
SOURCE = 'https://data.seoul.go.kr/dataList/OA-15818/S/1/datasetView.do'
# verification/source_scripts/selection/build_selection.py 의 명시 제외
EX_NAMES = {'개포주공1단지', '반포본동아파트', '잠원한신4지구(8차~11차,17차)'}
EXPLICIT = {'A13580003', 'A13120002', 'A14003008'}

ROOT = Path(__file__).resolve().parent.parent
SITE = ROOT / 'website' / 'data.json'
RAW = ROOT / 'data' / 'apartments-OA-15818.csv'

def norm(s):
    return ''.join((s or '').split())

def hh_int(r):
    try:
        return int(r.get('k-전체세대수') or 0)
    except (ValueError, TypeError):
        return 0

def hh_sort(a):
    return (-int(a.get('households') or 0), a.get('id') or '')

def raw_to_apartment(r, months, price_period, snapshot_as_of):
    aid = r['k-아파트코드'].strip()
    name = r['k-아파트명'].strip()
    hh = hh_int(r)
    rental = r.get('k-세대타입(분양형태)') != '분양'
    approval = (r.get('k-사용검사일-사용승인일') or '')[:10]
    return {
        'id': aid, 'name': name,
        'district': (r.get('주소(시군구)') or '').strip(),
        'dong': (r.get('주소(읍면동)') or '').strip(),
        'address': r.get('kapt도로명주소') or '',
        'lat': float(r['좌표Y']), 'lng': float(r['좌표X']),
        'households': hh, 'householdsSource': SOURCE, 'approval': approval or None,
        'transactionNames': [], 'tenureType': r.get('k-세대타입(분양형태)'),
        'rentCaution': rental,
        'rentCautionReason': '관리목록 분양형태가 기타·혼합·미상 또는 같은 주소에 별도 임대관리단지가 있을 수 있어 임대유형·입주자격 확인 전 전세 예산 후보 자동 집계에서 제외' if rental else None,
        'actualBedroomCount': None, 'actualWalkingRoute': None, 'currentListingPrice': None,
        'selectionNote': '서울시 OA-15818 관리단지 세대수 순 구별 최대 30개 대표 후보(추가). 실거래/학교/교통 원자료 미연결. 서울 전체 완전 순위 미보증. 현입주·철거 상태 현장확인 아님.',
        'selectionUnit': '관리단지', 'recordAsOf': snapshot_as_of, 'selectionRevision': 'v4+district30',
        'sourceMasterName': name, 'sourceMasterDong': (r.get('주소(읍면동)') or '').strip(),
        'sourceMasterLotText': r.get('나머지주소') or '', 'sourceMasterModified': r.get('k-수정일자') or '',
        'householdsRaw': hh or None, 'householdsSupplemented': False,
        'statusVerification': '관리목록 승인Y 및 승인일 확인. 실제 매물·입주 가능·철거 여부 전수 현장확인 아님. 실거래·학교·교통 미연결.',
        'selectionSource': SOURCE,
        'districtRank': None,
        'prices': {
            'sale': {k: empty_price(months, price_period, 'sale') for k in AREAS},
            'rent': {k: empty_price(months, price_period, 'rent') for k in AREAS},
        },
        'education': {
            'schools': {'elementary': None, 'middle': None, 'high': None, 'total': None},
            'academies': {}, 'nearestStation': {}, 'nearbyStations': [],
            'note': '추가 단지(OA-15818). 학교·학원 원자료 미연결.',
        },
        'routes': {}, 'routeVerification': {},
        'rentalGuardEvidence': {}, 'transactionMapping': {},
        'actualSupplyAreaByType': None, 'actualSupplyPyeongByType': None,
        'addedFromRawMaster': True, 'dataCompleteness': 'master-only; prices/education/routes unknown',
    }

def empty_price(months, price_period, mode):
    series = [{'month': m, 'median': None, 'n': 0, 'observedRepeatRows': 0, 'observedRepeatGroups': 0} for m in months]
    change = {'pct': None, 'startMedian': None, 'startN': 0, 'endMedian': None, 'endN': 0,
              'startPeriod': '', 'endPeriod': price_period or '', 'issue': '원자료 미연결(추가 단지)', 'minimumN': 3}
    return {
        'current': None, 'currentN': 0, 'currentPeriod': None, 'series': series,
        'changes': {'12': dict(change), '24': dict(change)},
        'basis': '추가 단지(OA-15818). 실거래 원자료 미연결. 가격 미확인.',
        'contractCounts': {}, 'rentalEligibilityNote': None, 'observationUnit': '신고행 수·독립 계약 수 미보증',
        'repeatQuality': {}, 'currentRepeatQuality': {},
        'areaBand': None, 'areaRange': None, 'referencePyeong': None, 'actualSupplyPyeongVerified': False,
    }

def main():
    site = json.loads(SITE.read_text(encoding='utf-8'))
    meta = site.get('meta', {})
    snapshot_as_of = meta.get('asOf') or '2026-10-29'
    price_period = meta.get('pricePeriod') or ''

    existing = site.get('apartments', [])
    existing_by_id = {a['id']: a for a in existing}
    existing_by_district = collections.defaultdict(list)
    for a in existing:
        existing_by_district[a.get('district')].append(a)

    # 월(24) 추출
    months = []
    if existing and existing[0].get('prices', {}).get('sale', {}).get('59', {}).get('series'):
        months = [x['month'] for x in existing[0]['prices']['sale']['59']['series']]
    if not months:
        y, m = 2024, 10
        for _ in range(24):
            months.append(f'{y}-{m:02d}'); m += 1
            if m > 12: y += 1; m = 1

    # raw master
    rent_addresses = set()
    with RAW.open(encoding='cp949', newline='') as fh:
        raw_rows = list(csv.DictReader(fh))
    for r in raw_rows:
        if r.get('k-세대타입(분양형태)') == '임대' and r.get('kapt도로명주소'):
            rent_addresses.add(norm(r.get('kapt도로명주소')))

    def eligible(r):
        aid = r.get('k-아파트코드', '').strip()
        n = (r.get('k-아파트명') or '').strip()
        if r.get('k-세대타입(분양형태)') == '임대': return False
        if r.get('k-단지분류(아파트,주상복합등등)') not in ('아파트', '주상복합'): return False
        if n in EX_NAMES or aid in EXPLICIT: return False
        if r.get('사용허가여부') != 'Y': return False
        if hh_int(r) <= 0: return False
        if not r.get('좌표X') or not r.get('좌표Y') or not r.get('kapt도로명주소'): return False
        approval = (r.get('k-사용검사일-사용승인일') or '')[:10]
        if not approval: return False
        if approval > snapshot_as_of: return False
        return True

    raw_by_district = collections.defaultdict(list)
    for r in raw_rows:
        if eligible(r):
            raw_by_district[(r.get('주소(시군구)') or '').strip()].append(r)

    districts = sorted(set(list(raw_by_district.keys()) + list(existing_by_district.keys())))
    out_apartments = []
    district_counts = {}
    shortfalls = {}

    for d in districts:
        chosen = []
        # 기존(풍부한) 후보 우선
        for a in sorted(existing_by_district.get(d, []), key=hh_sort):
            chosen.append(a)
        have = {a['id'] for a in chosen}
        # raw 추가
        for r in sorted(raw_by_district.get(d, []), key=lambda r: (-hh_int(r), r.get('k-아파트코드', ''))):
            if len(chosen) >= N: break
            aid = r['k-아파트코드'].strip()
            if aid in have: continue
            a = raw_to_apartment(r, months, price_period, snapshot_as_of)
            # 임대 동주소 보수적 표시
            if norm(a['address']) in rent_addresses: a['rentCaution'] = True
            chosen.append(a); have.add(aid)
        chosen = sorted(chosen, key=hh_sort)[:N]
        for i, a in enumerate(chosen, 1):
            a = dict(a); a['districtRank'] = i; out_apartments.append(a)
        district_counts[d] = len(chosen)
        if len(chosen) < N: shortfalls[d] = len(chosen)

    site['apartments'] = out_apartments
    meta['candidatesPerDistrict'] = N
    meta['apartmentCount'] = len(out_apartments)
    meta['districtCount'] = len(districts)
    meta['candidatesPerDistrictMax'] = N
    meta['districtCounts'] = district_counts
    meta['districtShortfalls'] = shortfalls
    meta['selection'] = (
        '서울 25구 × 구별 최대 30개 관리단지. 세대수 순. 기존 v4 375(풍부 데이터) 우선 + 서울시 OA-15818 실원본 추가. '
        '임대·철거·승인Y아님·결측·중복·정비사업 보류 제외. 30개 없는 구는 가용 수만. '
        '추가 단지는 단지 마스터만(실거래/학교/교통 미연결, 가격 미확인). 서울 전체 완전 순위·현입주·철거 전수확인 아님.'
    )
    lim = meta.setdefault('limitations', [])
    note = ('구별 최대 30개(총 %d곳, 30개 없는 구는 가용 수만). 기존 375 풍부 데이터 우선. '
            '추가 단지(OA-15818 마스터)는 실거래/학교/교통 원자료 미연결 → 가격 미확인·빈 교육/교통. 가짜 데이터 생성 없음.' % len(out_apartments))
    lim[:] = [s for s in lim if not s.startswith('구별 최대 30개')]
    lim.append(note)

    SITE.write_text(json.dumps(site, ensure_ascii=False, indent=1) + '\n', encoding='utf-8')

    print('[OK] website/data.json 재구성')
    print('  apartments=', len(out_apartments), 'districts=', len(districts), 'N=', N)
    print('  candidatesPerDistrict=', meta['candidatesPerDistrict'])
    print('  districtCounts=', json.dumps(district_counts, ensure_ascii=False))
    print('  shortfalls(<30)=', json.dumps(shortfalls, ensure_ascii=False))
    print('  addedFromRawMaster=', sum(1 for a in out_apartments if a.get('addedFromRawMaster')))

if __name__ == '__main__':
    main()
