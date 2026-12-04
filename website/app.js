'use strict';
/* === 일별 데이터 업데이트 v4+ ===
   데이터는 코드와 분리된 website/data.json(정적 JSON)에서 매번 다시 불러옵니다.
   매일 새 데이터로 교체하려면 website/data.json을 수정(또는 node scripts/update-data.mjs)하고 커밋하면 됩니다.
   오프라인/file:// 환경에서는 생성된 website/data.js(window.HOME_DATA)로 폴백합니다. */
async function main(){
const D=await loadData();
const A=D.apartments;
const AREA_KEYS=D.meta.areaOrder||['59','84','114'];
const PYEONG_REFERENCE={'59':'24','84':'34','114':'44'};
const areaLabel=(key=state.size)=>`${PYEONG_REFERENCE[String(key)]||'—'}평형 참고 · 전용 ${key}㎡ 구간`;
const areaRange=(key=state.size)=>`${key}≤㎡<${Number(key)+1}`;
const PER_DISTRICT=D.meta.candidatesPerDistrict||15;
const fitColorIndex=n=>n===0?0:Math.min(5,Math.ceil(n/PER_DISTRICT*5));

const $=id=>document.getElementById(id);
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const fmt=(v,d=2)=>v==null?'확인 전':Number(v).toLocaleString('ko-KR',{maximumFractionDigits:d});
const priceText=(v)=>v==null?'가격 미확인':`${fmt(v,3)}억`;
const price=(a,m=state.mode,s=state.size)=>a.prices?.[m]?.[s]||{current:null,currentN:0,series:[],changePct:null};
const school=a=>a.education?.schools||{};
const station=a=>a.education?.nearestStation||{};
const academy=a=>a.education?.academies||{};
const destinationKey=v=>({'여의도':'여의도','여의도역':'여의도','광화문':'광화문','광화문역':'광화문','강남':'강남','강남역':'강남'}[String(v||'').trim()]||null);
const makeDefault=()=>({mode:'sale',size:'84',budget:15,budgets:{sale:15,rent:8},costModes:{sale:'separate',rent:'separate'},costs:{sale:null,rent:null},destination:'여의도역',district:'',query:'',sort:'budget',within:true,mapMode:'budget',limit:6,selected:null,compare:[],chartMonths:12,familyType:'children',adultCount:2,childCount:3,ages:[17,15,12],commutePerson:0,commutes:[{destination:'여의도역',arrival:'09:00',maxMinutes:60},{destination:'여의도역',arrival:'09:00',maxMinutes:60}],moveMonth:'',bedrooms:null,minArea:null,studySpace:'',keepArea:'',priorities:['예산','교육 연속성','출퇴근','주거공간','신축 여부'],example:true});
const state=makeDefault();
const adultCount=()=>state.familyType==='single'?1:state.familyType==='couple'?2:state.adultCount;
const childAges=()=>state.familyType==='children'?state.ages.slice(0,state.childCount):[];
const familyText=()=>state.familyType==='single'?'나 혼자 · 성인 1명':state.familyType==='couple'?'부부 · 성인 2명':`성인 ${adultCount()}명 · 자녀 ${state.childCount}명`;
const route=(a,person=state.commutePerson)=>a.routes?.[destinationKey(state.commutes[person]?.destination)]||null;
const modeLabel=()=>state.mode==='sale'?'매매':'신규 전세';
const effectiveBudget=()=>state.budget==null?null:state.costModes[state.mode]==='separate'?state.budget:state.costs[state.mode]==null?null:state.budget-state.costs[state.mode]/10000;
const budgetReady=()=>effectiveBudget()!=null&&effectiveBudget()>=0;
const priceWithin=a=>budgetReady()&&price(a).current!=null&&price(a).current<=effectiveBudget();
const inBudget=a=>priceWithin(a)&&!(state.mode==='rent'&&a.rentCaution);
const median=xs=>{const a=xs.filter(v=>v!=null).sort((x,y)=>x-y);return !a.length?null:a.length%2?a[(a.length-1)/2]:(a[a.length/2-1]+a[a.length/2])/2;};
const chartSeries=p=>(p.series||[]).slice(-state.chartMonths);
const changeFor=p=>p.changes?.[String(state.chartMonths)]||{pct:state.chartMonths===12?p.changePct12:p.changePct,startPeriod:state.chartMonths===12?'2025-10~2025-12':'2024-10~2024-12',endPeriod:D.meta?.pricePeriod||'2026-07~2026-09',startN:state.chartMonths===12?p.startN12:p.startN,endN:p.currentN,issue:state.chartMonths===12?p.changeIssue12:p.changeIssue};
function periodText(){const end=String(D.meta?.periodEnd||'').slice(0,7);if(end.length<7)return state.chartMonths===12?'최근 12개월':'최근 24개월';const y=+end.slice(0,4),m=+end.slice(5,7);const pad=n=>String(n).padStart(2,'0');const back=n=>{let mm=m-n,yy=y;while(mm<1){mm+=12;yy--;}return `${yy}.${pad(mm)}`;};const e=`${y}.${pad(m)}`;return `${back(state.chartMonths===12?11:23)}–${e}`;}
function budgetStatus(a){const p=price(a);if(p.current==null)return '가격·타입 미확인';if(!budgetReady())return '예산·부대비용 입력 후 판정';if(state.mode==='rent'&&a.rentCaution)return '임대유형·자격 확인';const d=effectiveBudget()-p.current;return d>=0?`가격 조건 내 · ${fmt(d)}억 여유`:`예산 ${fmt(-d)}억 초과`;}
function familyConditions(){return {입력상태:state.example?'편집 가능한 시연 예시':'초기 예시가 남아 있을 수 있는 편집값; 실제 조건 확인 필요',가족유형:familyText(),성인수:adultCount(),자녀수:childAges().length,자녀나이:childAges(),이사예정월:state.moveMonth||null,매매상한억원:state.budgets.sale,전세상한억원:state.budgets.rent,부대비용방식:{매매:state.costModes.sale,전세:state.costModes.rent},예상부대비용만원:state.costs,현재가격비교상한억원:effectiveBudget(),부대비용미정판정보류:!budgetReady(),거래:modeLabel(),비교면적m2:Number(state.size),평형참고호칭:PYEONG_REFERENCE[state.size]+'평형 참고',실제집계면적구간:areaRange(),실제공급평형확인:false,출근:state.commutes.slice(0,adultCount()).map((x,i)=>({대상:i?'배우자 또는 성인2':'본인',목적지:x.destination||null,도착시간:x.arrival||null,허용통근분:x.maxMinutes,추정지원목적지:destinationKey(x.destination),실제시간대경로계산:false})),필요침실:state.bedrooms,최소전용면적m2:state.minArea,공간요청:state.studySpace||null,유지생활권:state.keepArea||null,우선순위:state.priorities,자료로확인못한조건:['침실 수·평면도','희망 시점 실제 매물·입주 가능일','실제 도보·대기·직장까지의 전체 통근','학교 배정·전학 및 학원 연속성']};}

const icons={download:'M12 3v12m-4-4 4 4 4-4M4 16v4h16v-4',sliders:'M4 7h16M4 17h16M8 4v6m8 4v6',family:'M9 10a3 3 0 1 0 0-6 3 3 0 0 0 0 6Zm8 1a2.5 2.5 0 1 0 0-5M3 20v-4a5 5 0 0 1 10 0v4m3-6a4 4 0 0 1 5 4v2',info:'M12 8h.01M12 11v6M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0Z',sparkles:'m12 3 2.5 6.5L21 12l-6.5 2.5L12 21l-2.5-6.5L3 12l6.5-2.5L12 3Zm7 0v4m-2-2h4',search:'M21 21l-5-5M18 10a8 8 0 1 1-16 0 8 8 0 0 1 16 0Z',school:'m2 9 10-6 10 6-10 6L2 9Zm4 3v6l6 3 6-3v-6M22 9v8',train:'M6 18h12V5a2 2 0 0 0-2-2H8a2 2 0 0 0-2 2v13Zm0-7h12M9 15h.01M15 15h.01M8 18l-3 4m11-4 3 4',plus:'M12 5v14M5 12h14',check:'m4 12 5 5L20 6',pin:'M20 10c0 6-8 12-8 12S4 16 4 10a8 8 0 1 1 16 0Zm-5 0a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z'};
const icon=n=>`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${icons[n]||icons.info}"/></svg>`;
function decorate(){document.querySelectorAll('[data-icon]').forEach(el=>el.innerHTML=icon(el.dataset.icon));}
let toastTimer;
function toast(text){$('toast').textContent=text;$('toast').classList.add('visible');clearTimeout(toastTimer);toastTimer=setTimeout(()=>$('toast').classList.remove('visible'),2800);}
function resultList(){let out=A.filter(a=>(!state.district||a.district===state.district)&&(!state.query||(a.name+a.district+a.dong).toLowerCase().includes(state.query.toLowerCase()))&&(!state.within||inBudget(a)));
 out.sort((a,b)=>{const ap=price(a).current,bp=price(b).current;
  if(state.sort==='newest')return String(b.approval||'').localeCompare(String(a.approval||''));
  if(state.sort==='households')return b.households-a.households;
  if(state.sort==='school')return (school(b).total??-1)-(school(a).total??-1);
  if(state.sort==='commute')return (route(a)?.minutes??1e6)-(route(b)?.minutes??1e6);
  if(state.sort==='station')return (station(a).distanceM??1e9)-(station(b).distanceM??1e9);
  if(state.sort==='price-desc')return (bp??-1)-(ap??-1);
  return (ap??1e6)-(bp??1e6)||b.households-a.households;
 });return out;}
function delta(p){const c=changeFor(p);return c.pct==null?'<span class="delta flat" title="표본 부족 또는 반복 신고 확인 필요">변화율 보류</span>':`<span class="delta ${c.pct<0?'down':''}" title="${esc(c.startPeriod)} 대비 ${esc(c.endPeriod)} 중앙값 변화 · 양쪽 3행 이상">${c.pct>0?'+':''}${fmt(c.pct,1)}%</span>`;}
function spark(p){const series=chartSeries(p),vals=series.filter(x=>x.median!=null);if(!vals.length)return '<div class="sparkline"></div>';let min=Math.min(...vals.map(x=>x.median)),max=Math.max(...vals.map(x=>x.median));if(min===max){min-=.1;max+=.1}let seg=[],paths=[];const x=i=>i*200/Math.max(1,series.length-1),y=v=>30-(v-min)/(max-min)*24;series.forEach((d,i)=>{if(d.median==null){if(seg.length)paths.push(seg.join(' '));seg=[];}else seg.push(`${seg.length?'L':'M'}${x(i).toFixed(1)},${y(d.median).toFixed(1)}`)});if(seg.length)paths.push(seg.join(' '));return `<div class="sparkline"><svg viewBox="0 0 200 34" preserveAspectRatio="none" aria-label="${state.chartMonths}개월 가격, 무거래월은 연결하지 않음">${paths.map(d=>`<path d="${d}" fill="none" stroke="#91ad75" stroke-width="1.7"/>`).join('')}${series.map((d,i)=>d.median==null?'':`<circle cx="${x(i)}" cy="${y(d.median)}" r="1.5" fill="#63865b"/>`).join('')}</svg></div>`;}
function renderMetrics(){const covered=A.filter(a=>price(a).current!=null).length,fit=A.filter(inBudget).length;$('metric-all').innerHTML=`${A.length}<small>곳</small>`;$('metric-fit').innerHTML=budgetReady()?`${fit}<small>곳</small>`:'<span class="pending-metric">판정 보류</span>';$('metric-covered').innerHTML=`${covered}<small>곳</small>`;$('metric-fit-desc').textContent=budgetReady()?`${modeLabel()} · ${areaLabel()} · 가격상한 ${fmt(effectiveBudget())}억${state.mode==='rent'?' / 자격 확인대상 제외':''}`:'예산·필요 부대비용을 입력해 주세요';$('metric-covered-desc').textContent=`최근 3개월 · ${A.length-covered}곳 가격 미확인`;$('mode-help').textContent=state.mode==='sale'?'취소·해제·권리 거래 제외 · 계약일 기준':'신규·월세 0 / 임대유형 확인대상 자동집계 제외';}
function fullChart(p){const series=chartSeries(p),v=series.filter(x=>x.median!=null);if(!v.length)return '<div class="chart-empty">이 면적·기간의 가격을 확인하지 못했습니다.</div>';const w=600,h=220,l=46,r=15,t=15,b=42;let lo=Math.min(...v.map(x=>x.median)),hi=Math.max(...v.map(x=>x.median));const pad=Math.max((hi-lo)*.23,.25);lo=Math.max(0,lo-pad);hi+=pad;const x=i=>l+i*(w-l-r)/Math.max(1,series.length-1),y=n=>t+(hi-n)/(hi-lo)*(h-t-b);let segments=[],seg=[];series.forEach((d,i)=>{if(d.median==null){if(seg.length)segments.push(seg);seg=[]}else seg.push([x(i),y(d.median)])});if(seg.length)segments.push(seg);const lines=[0,.333,.666,1].map(k=>{const v=lo+(hi-lo)*k,yy=y(v);return `<line x1="${l}" y1="${yy}" x2="${w-r}" y2="${yy}" stroke="#e3eadd" stroke-dasharray="3 3"/><text class="chart-axis" x="${l-8}" y="${yy+3}" text-anchor="end">${fmt(v,1)}</text>`}).join('');const paths=segments.map(s=>`<path d="${s.map((p,i)=>`${i?'L':'M'}${p[0]},${p[1]}`).join(' ')}" stroke="#4c7a4b" stroke-width="2.3" fill="none"/>`).join('');const dots=series.map((d,i)=>d.median==null?'':`<circle cx="${x(i)}" cy="${y(d.median)}" r="${d.n<3?3:3.7}" fill="${d.n<3?'white':'#4c7a4b'}" stroke="#4c7a4b" stroke-width="1.5"><title>${d.month} · ${fmt(d.median)}억 · 신고 ${d.n}행</title></circle>`).join('');const ticks=series.map((d,i)=>{const label=state.chartMonths===12||i%3===0||i===series.length-1;return `${label?`<text class="chart-axis" x="${x(i)}" y="${h-19}" text-anchor="middle">${d.month.slice(2).replace('-','.')}</text>`:''}<text x="${x(i)}" y="${h-3}" text-anchor="middle" fill="#667b60" font-size="10">${d.n}</text>`}).join('');return `<svg viewBox="0 0 ${w} ${h}" role="img" aria-label="${periodText()} 월별 중앙값과 신고행 수; 무거래월은 보간하지 않음">${lines}${paths}${dots}${ticks}</svg>`;}
function chartPanel(p){const c=changeFor(p),reason=c.issue||'양쪽 3행 이상 표본을 확보하지 못함';return `<div class="panel-title"><h3>${state.chartMonths}개월의 거래 흐름</h3><div id="chart-period" class="segmented compact"><button data-months="12" class="${state.chartMonths===12?'selected':''}" aria-pressed="${state.chartMonths===12}">12개월</button><button data-months="24" class="${state.chartMonths===24?'selected':''}" aria-pressed="${state.chartMonths===24}">24개월</button></div></div><div class="chart">${fullChart(p)}</div><p class="chart-note">${periodText()} · 억원 / 아래 숫자: 신고행 수 · 빈 달은 무거래<br>${esc(c.startPeriod)} → ${esc(c.endPeriod)}: ${c.pct==null?'변화율 보류 — '+esc(reason):(c.pct>0?'+':'')+fmt(c.pct,1)+'%'}<br>시작 ${c.startN??0}행 · 마지막 ${c.endN??p.currentN}행 / 독립 계약 수·동일 주택 수익률이 아닙니다.<br>반복 관측행은 원문을 보존했고, 월별 표에서 확인할 수 있습니다.</p><details class="monthly-table"><summary>월별 가격·신고행 수 표로 보기</summary><table><thead><tr><th>월</th><th>중앙값 (억)</th><th>신고행 수</th><th>반복 관측행</th></tr></thead><tbody>${chartSeries(p).map(d=>`<tr><td>${d.month}</td><td>${d.median==null?'미확인':fmt(d.median)}</td><td>${d.n}</td><td>${d.observedRepeatRows??'미확인'}</td></tr>`).join('')}</tbody></table></details>`;}

const colors=['#e9eee2','#cddcba','#adca91','#7fa36a','#508255','#2c5c43'];
const geoFeatures=D.geo.features;
function geoPoints(geom){if(geom.type==='Polygon')return geom.coordinates;return geom.coordinates.flat();}
const everyPoint=geoFeatures.flatMap(f=>geoPoints(f.geometry).flat());
const minX=Math.min(...everyPoint.map(p=>p[0])),maxX=Math.max(...everyPoint.map(p=>p[0])),minY=Math.min(...everyPoint.map(p=>p[1])),maxY=Math.max(...everyPoint.map(p=>p[1]));
const W=560,H=350;
const scale=Math.min((W-28)/((maxX-minX)*.793),(H-25)/(maxY-minY));
const proj=p=>[14+(p[0]-minX)*.793*scale+(W-28-(maxX-minX)*.793*scale)/2,12+(maxY-p[1])*scale];
function polygonCentroid(points){let ar=0,x=0,y=0;for(let i=0;i<points.length-1;i++){const p=points[i],q=points[i+1],a=p[0]*q[1]-q[0]*p[1];ar+=a;x+=(p[0]+q[0])*a;y+=(p[1]+q[1])*a;}return ar?[x/(3*ar),y/(3*ar)]:points[0];}
function featureName(f){return f.properties.name||f.properties.SIG_KOR_NM||f.properties.SGG_NM;}
function renderMap(){const stats={};for(const a of A){const d=stats[a.district]||(stats[a.district]={all:[],fit:0,prices:[]});d.all.push(a);if(inBudget(a))d.fit++;if(price(a).current!=null)d.prices.push(price(a).current);}
 const values=Object.values(stats).map(s=>median(s.prices)).filter(v=>v!=null);const pmin=values.length?Math.min(...values):null,pmax=values.length?Math.max(...values):null;
 const paths=geoFeatures.map(f=>{const name=featureName(f),s=stats[name]||{fit:0,prices:[]};const v=median(s.prices);let ci=state.mapMode==='budget'?fitColorIndex(s.fit):(v==null?0:Math.min(5,Math.floor((v-pmin)/(pmax-pmin||1)*5)));const d=geoPoints(f.geometry).map(poly=>poly.map((p,i)=>{const[x,y]=proj(p);return`${i?'L':'M'}${x.toFixed(2)},${y.toFixed(2)}`}).join(' ')+' Z').join(' ');return `<path class="district ${state.district===name?'active':''}" fill="${(state.mapMode==='budget'&&!budgetReady())||(state.mapMode==='price'&&v==null)?'#e4e6e3':colors[ci]}" d="${d}" data-district="${esc(name)}" tabindex="0" role="button" aria-pressed="${state.district===name}" aria-label="${esc(name)} ${state.mapMode==='budget'?(budgetReady()?s.fit+'개 가격 조건 내 후보':'가격 판정 보류'):(v==null?'가격 미확인':fmt(v)+'억원 후보 중앙값')}"><title>${esc(name)} · ${budgetReady()?'예산 안 '+s.fit+'/'+(s.all?.length||PER_DISTRICT)+'곳':'예산 판정 보류'} · ${state.size}㎡ 후보가격 중앙값 ${priceText(v)}</title></path>`}).join('');
 const labelOffsets={'중구':[2,5],'용산구':[0,4],'성동구':[0,0],'동대문구':[2,0],'서대문구':[-3,-1],'종로구':[-2,8],'영등포구':[0,-3],'양천구':[-3,1],'강남구':[0,0],'서초구':[-2,0]};
 const labels=geoFeatures.map(f=>{const name=featureName(f),s=stats[name]||{fit:0,prices:[]};const poly=geoPoints(f.geometry)[0];let[x,y]=proj(polygonCentroid(poly));const off=labelOffsets[name]||[0,0];x+=off[0];y+=off[1];const v=median(s.prices);const ci=state.mapMode==='budget'?fitColorIndex(s.fit):(v==null?0:Math.min(5,Math.floor((v-pmin)/(pmax-pmin||1)*5)));return `<text class="district-label ${ci>=4?'inverse':''}" x="${x}" y="${y}">${esc(name)}</text>`}).join('');
 const selected=A.find(a=>a.id===state.selected);let pin='';if(selected&&state.district){const[x,y]=proj([selected.lng,selected.lat]);pin=`<circle class="map-pin" cx="${x}" cy="${y}" r="4.5"><title>${esc(selected.name)} 등록좌표</title></circle>`;}
 $('map').innerHTML=`<svg viewBox="0 0 ${W} ${H}" aria-label="서울 25개 구 지도"><text x="525" y="33" fill="#a8b39e" font-size="9">N ↑</text>${paths}${labels}${pin}</svg>`;
 $('map-legend').innerHTML=state.mapMode==='budget'&&!budgetReady()?'<span>회색: 예산·비용 미정 또는 오류 · 가격 적합 판정 보류</span>':state.mapMode==='budget'?`<span>0곳</span>${colors.map(c=>`<span class="legend-swatch" style="background:${c}"></span>`).join('')}<span>${PER_DISTRICT}곳</span><span>· 가격 확인 후보만 집계</span>`:!values.length?'<span>회색: 선택한 거래·면적의 후보 가격 미확인 · 0원이 아닙니다.</span>':`<span>${fmt(pmin,1)}억</span>${colors.map(c=>`<span class="legend-swatch" style="background:${c}"></span>`).join('')}<span>${fmt(pmax,1)}억</span><span>· 선정 후보 ${PER_DISTRICT}곳의 중앙값 / 회색: 미확인</span>`;
 $('map').querySelectorAll('[data-district]').forEach(el=>{const click=()=>chooseDistrict(el.dataset.district);el.addEventListener('click',click);el.addEventListener('keydown',ev=>{if(ev.key==='Enter'||ev.key===' '){ev.preventDefault();click()}})});
 renderFocus(stats);
}
function renderFocus(stats){const name=state.district;const x=name?stats[name]:{all:A,fit:A.filter(inBudget).length,prices:A.map(a=>price(a).current).filter(x=>x!=null)};const v=median(x.prices);const ranked=Object.entries(stats).sort((a,b)=>b[1].fit-a[1].fit||a[0].localeCompare(b[0],'ko'));const lead=ranked.filter(x=>x[1].fit>0).slice(0,3).map(x=>x[0]).join(' · ');
 $('focus-pane').innerHTML=`<span class="overline">${name?'SELECTED DISTRICT':'YOUR FAMILY, YOUR SEOUL'}</span><h3>${name?esc(name):'예산 안에서,<br>가능성을 넓혀보세요.'}</h3><div class="focus-stat"><strong>${budgetReady()?x.fit:'—'}</strong><span>/ ${x.all.length}곳</span></div><p>${name?'선정한 '+x.all.length+'개 대단지 중':'서울 '+A.length+'개 비교 후보 중'}<br>${modeLabel()} ${areaLabel()} · ${budgetReady()?fmt(effectiveBudget())+'억 이하':'가격 판정 보류'}</p><div style="margin-top:16px"><div class="focus-line"><span>가격 확인</span><strong>${x.prices.length}곳</strong></div><div class="focus-line"><span>후보 가격 중앙값</span><strong>${priceText(v)}</strong></div></div><p class="focus-caption">${name?'구 전체 시세가 아닌, 선정 후보의 실거래 요약입니다. 카드에서 학교·학원 범위와 교통을 이어 확인하세요.':`${budgetReady()?'현재 예산 조건 내 후보가 많은 지역':'예산·비용 미정 또는 오류 · 가격 판정 보류'}<br><b>${budgetReady()?(lead||'예산을 조정해 확인해 보세요.'):'예산·필요 부대비용을 입력해 주세요.'}</b>`}</p><select class="district-select" id="district-select" aria-label="자치구 선택"><option value="">서울 전체 · 25개 구</option>${Object.keys(stats).sort((a,b)=>a.localeCompare(b,'ko')).map(d=>`<option ${d===name?'selected':''} value="${esc(d)}">${esc(d)} (${budgetReady()?stats[d].fit+'/'+stats[d].all.length:'판정 보류'})</option>`).join('')}</select>`;
 $('district-select').addEventListener('change',ev=>chooseDistrict(ev.target.value));
}
function chooseDistrict(d){state.district=state.district===d?'':d;state.limit=6;const list=resultList();state.selected=list[0]?.id||A.find(a=>a.district===state.district)?.id||state.selected;render();}
function renderCards(){const list=resultList();$('district-heading').textContent=state.district||'서울 전체';$('results-count').textContent=list.length;
 if(!list.length){$('candidate-list').innerHTML=`<div class="empty-state"><h3>${budgetReady()?'현재 가격 조건에 맞는 참고 후보가 없습니다.':'부대비용 확인 전에는 가격 적합을 판정하지 않습니다.'}</h3><p>예산을 조정하거나 ‘가격 조건 내 후보만 보기’를 해제하면<br>선정된 대단지와 거래가 없는 면적도 함께 볼 수 있습니다.</p><button class="outline" id="relax-filter">이 지역의 모든 후보 보기</button></div>`;$('relax-filter').onclick=()=>{state.within=false;state.query='';$('search').value='';$('within').checked=false;render()};}
 else $('candidate-list').innerHTML=list.slice(0,state.limit).map(a=>{const p=price(a),s=station(a),ed=school(a),added=state.compare.includes(a.id);return `<article class="candidate ${a.id===state.selected?'chosen':''}" data-apt="${esc(a.id)}" tabindex="0" aria-label="${esc(a.name)} 상세 보기"><div class="card-top"><span class="district-tag">${esc(a.district)}</span><span class="households">${fmt(a.households,0)}세대</span></div><h3>${esc(a.name)}</h3><div class="price-row"><strong>${p.current==null?'<span style="font-size:16px;color:#99a18e">가격 미확인</span>':`${fmt(p.current,3)}<small>억</small>`}</strong>${delta(p)}</div><div class="price-caption">2026.07–09 · ${modeLabel()} ${areaLabel()} · 신고 ${p.currentN}행${p.currentN>0&&p.currentN<3?' · 소표본':''}</div>${spark(p)}<div class="card-facts"><span>${icon('school')} 초중고 ${ed.total??'–'}교</span><span>${icon('train')} ${esc((s.name||'확인 전').split('(')[0])} ${s.distanceM==null?'':fmt(s.distanceM,0)+'m'}</span></div><div class="card-bottom"><span class="status ${!inBudget(a)?'unknown':''}">${esc(budgetStatus(a))}</span><button class="compare-btn ${added?'added':''}" data-compare="${esc(a.id)}" aria-pressed="${added}">${icon(added?'check':'plus')} 비교</button></div></article>`}).join('');
 $('show-more').style.display=list.length>state.limit?'inline-flex':'none';$('show-more').textContent=`후보 더 보기 (${Math.min(state.limit,list.length)}/${list.length})`;
 $('candidate-list').querySelectorAll('[data-apt]').forEach(el=>{el.onclick=()=>selectApt(el.dataset.apt);el.onkeydown=ev=>{if(ev.key==='Enter'&&ev.target===el)selectApt(el.dataset.apt)}});
 $('candidate-list').querySelectorAll('[data-compare]').forEach(el=>el.onclick=ev=>{ev.stopPropagation();toggleCompare(el.dataset.compare)});
}
function selectApt(id){state.selected=id;renderCards();renderDetail();renderMap();decorate();$('detail').scrollIntoView({behavior:'smooth',block:'start'});}

function renderDetail(){const a=A.find(a=>a.id===state.selected);if(!a){$('detail').innerHTML='';return}const p=price(a),s=station(a),ed=school(a),ac=academy(a),rt=route(a);const academyCount=ac.sameDong?.total;
 $('detail').innerHTML=`<div class="detail-head"><div><span class="overline">CLOSER LOOK · ${esc(a.district)} 대단지 후보 ${a.districtRank}</span><h2>${esc(a.name)}</h2><p>${esc(a.address)}<br>${fmt(a.households,0)}세대 · 관리목록 승인일 ${esc(a.approval||'확인 전')}</p></div><div class="detail-value"><strong>${p.current==null?'–':fmt(p.current,3)}<small>억</small></strong><p>${modeLabel()} ${areaLabel()}<br>최근 3개월 중앙값 · 신고 ${p.currentN}행</p></div></div><div class="detail-body"><div class="chart-panel">${chartPanel(p)}<div class="price-matrix">${['sale','rent'].flatMap(m=>AREA_KEYS.map(sz=>{const q=price(a,m,sz);return `<div class="price-cell ${state.mode===m&&state.size===sz?'current':''}"><span>${m==='sale'?'매매':'신규 전세'} · ${areaLabel(sz)}</span><strong>${priceText(q.current)}</strong><small>2026.07–09 · 신고 ${q.currentN}행</small></div>`})).join('')}</div><p class="chart-note">실제 집계 구간: 59≤㎡&lt;60 / 84≤㎡&lt;85 / 114≤㎡&lt;115. 24·34·44평형은 검색용 참고 호칭이며 실제 공급평형·방 수를 확인한 값이 아닙니다. 해당 타입 부재·최근 무거래·미연결은 ‘가격 미확인’입니다. 신고행 수는 독립 계약 수를 보장하지 않습니다.${state.mode==='rent'?'<br><b>신규 순수전세에도 공공임대 계약이 포함될 수 있습니다. 임대유형·입주자격을 확인하세요.</b>':''}</p></div><div class="environment-panel"><div class="panel-title"><h3>학교·학원 생활 반경</h3><span>등록좌표 기준 1km</span></div><div class="edu-grid">${[['elementary','초등학교'],['middle','중학교'],['high','고등학교']].map(([k,n])=>`<div><span>${n}</span><strong>${ed[k]??'–'}<small>교</small></strong></div>`).join('')}</div><div class="academy-row"><span>같은 동 학원·교습소</span><strong>${academyCount==null?'집계 미확인':academyCount===0?'주소 확인 0건':fmt(academyCount,0)+'곳 이상'}</strong></div><p class="micro-note">${academyCount==null?'주소에 법정동이 확인되지 않아 집계하지 않았습니다.':esc(ac.sameDong.name)+' 주소일치 하한값 · 반경 1km 수가 아닙니다.'+(academyCount===0?' 실제 기관 수는 미확인입니다.':'')+'<br>이 중 입시·검정·보습 '+fmt(ac.sameDong.academic,0)+'곳 / 전체에는 성인·예체능 포함.<br>2026.10.27 등록 개원 기준 · 주소미분류 제외.'}</p><p class="micro-note" style="margin-top:7px">학교 수에는 특목고·특성화고도 포함됩니다. 실제 배정·입학 자격과는 다릅니다.</p><details class="nearby-schools"><summary>반경 내 학교명과 거리 보기</summary><ul>${(ed.nearby||[]).map(z=>`<li>${esc(z.name)} · ${fmt(z.distanceM,0)}m${z.schoolKind?' · '+esc(z.schoolKind):''}</li>`).join('')}</ul></details>${commutePanel(a)}</div></div><div class="detail-links"><a target="_blank" rel="noopener noreferrer" href="https://map.naver.com/p/search/${encodeURIComponent(a.name+' '+a.district)}">지도에서 현장 동선 확인 ↗</a><a target="_blank" rel="noopener noreferrer" href="https://rt.molit.go.kr/">국토부 실거래 원문 ↗</a><button class="textbtn" data-action="methods">집계 기준과 연결 단지명</button></div>`;
 bindActions($('detail'));$('detail').querySelectorAll('[data-months]').forEach(b=>b.onclick=()=>{state.chartMonths=Number(b.dataset.months);renderCards();renderDetail();decorate();$('detail').querySelector('[data-months="'+state.chartMonths+'"]')?.focus();});
}
function toggleCompare(id){const i=state.compare.indexOf(id);if(i>=0)state.compare.splice(i,1);else if(state.compare.length<3)state.compare.push(id);else{return toast('최대 3곳까지 비교할 수 있습니다. 한 곳을 먼저 빼주세요.')}renderCards();renderComparison();toast(i>=0?'비교 목록에서 제외했습니다.':'비교 목록에 담았습니다.');}

function renderSources(){const selectedRows=(D.meta.observationCounts?.sale||0)+(D.meta.observationCounts?.rentAll||0);const sources=[['아파트 · 실거래',`서울시 공동주택·매매·전월세 원자료를 연결했습니다. ${A.length}개 후보, 59·84·114㎡ 구간의 선택 신고행 ${fmt(selectedRows,0)}행입니다(전세 갱신·미상 포함). 화면 기본가격은 매매·신규 순수전세만 제공합니다.`, 'https://data.seoul.go.kr/dataList/OA-21275/S/1/datasetView.do'],['학교 · 학원',`초중고 ${fmt(D.educationMeta.schoolUniqueCount,0)}교의 등록좌표를 이용했습니다. 학원·교습소는 2026.10.27 등록 자료에서 같은 법정동 주소 확인 기관을 집계했습니다.`, 'https://data.seoul.go.kr/dataList/OA-23035/S/1/datasetView.do'],['지하철 · 거리',`서울 T-Data 역사 좌표와 2025.09.30 열차시각표를 이용했습니다. 시간은 정차·환승 가정을 더한 비교용 추정입니다.`, 'https://data.seoul.go.kr/dataList/OA-22522/L/1/datasetView.do'],['단지 선정 · 지도',`관리단지의 세대수 기준으로 구별 ${PER_DISTRICT}곳을 선정했습니다. 관리목록 임대 기록과 확인된 철거·중복 기록 등을 제외했습니다. 완전한 서울 전체 순위가 아닙니다.`, 'https://data.seoul.go.kr/dataList/OA-15818/A/1/datasetView.do']];
 $('source-grid').innerHTML=sources.map(([title,desc,url])=>`<article class="source-item"><h3>${title}</h3><p>${desc}</p><a href="${url}" target="_blank" rel="noopener noreferrer">공식 데이터 확인 ↗</a></article>`).join('');
}

function showModal(title,html){$('modal').removeAttribute('aria-describedby');$('modal-title').textContent=title;$('modal-body').innerHTML=html;$('modal').showModal();}
function renderComparison(){const list=state.compare.map(id=>A.find(a=>a.id===id)).filter(Boolean);if(!list.length){$('comparison').innerHTML='<div class="compare-empty">'+icon('plus')+' 눈에 들어온 단지를 비교 목록에 담아보세요.</div>';return}const rows=[['세대수·사용승인',a=>`${fmt(a.households,0)}세대<small>${esc(a.approval||'미확인')}</small>`],['현재 선택 가격',a=>`${priceText(price(a).current)}<small>${modeLabel()} ${areaLabel()} · 신고 ${price(a).currentN}행</small>`],['가격 조건',a=>esc(budgetStatus(a))],...['sale','rent'].flatMap(m=>AREA_KEYS.map(sz=>[`${m==='sale'?'매매':'신규전세'} ${areaLabel(sz)}`,a=>`${priceText(price(a,m,sz).current)}<small>신고 ${price(a,m,sz).currentN}행</small>`])),['초·중·고',a=>`${school(a).elementary??'–'} / ${school(a).middle??'–'} / ${school(a).high??'–'}교<small>직선 1km · 배정 보장 아님</small>`],['학원·교습소',a=>academy(a).sameDong?.total==null?'집계 미확인':`${fmt(academy(a).sameDong.total,0)}개 주소 확인<small>${esc(academy(a).sameDong.name)} 하한값 · 1km 아님${academy(a).sameDong.total===0?' · 실제 없음 확정 아님':''}</small>`],['최근접역·거리',a=>`${esc(station(a).name||'미확인')}<small>직선 ${fmt(station(a).distanceM,0)}m · 실제 도보 미확인</small>`],...state.commutes.slice(0,adultCount()).map((x,i)=>[`${i?'성인2':'본인'} → ${x.destination||'미정'}`,a=>`${routeText(a,i)}<small>전체 통근 충족 여부 미확인</small>`]),['침실·입주일',a=>'미확인<small>평면도·실제 매물 확인 필요</small>']];$('comparison').innerHTML=`<div class="comparison-table"><table><thead><tr><th>비교 항목</th>${list.map(a=>`<td><button class="remove-compare" data-remove="${esc(a.id)}" aria-label="${esc(a.name)} 비교 제외">✕</button>${esc(a.name)}<small>${esc(a.district)}</small></td>`).join('')}</tr></thead><tbody>${rows.map(([label,fn])=>`<tr><th>${esc(label)}</th>${list.map(a=>`<td>${fn(a)}</td>`).join('')}</tr>`).join('')}</tbody></table><p class="micro-note">2026.07–09 중앙값. 신고행수는 독립 계약수와 다를 수 있습니다. 전세 임대유형·해제 구분 불가. 노선은2025.09 시간표 기반으로 보행·최초 대기 미포함.</p></div>`;$('comparison').querySelectorAll('[data-remove]').forEach(el=>el.onclick=()=>toggleCompare(el.dataset.remove));}
function methods(){const a=A.find(x=>x.id===state.selected),audit=D.meta.rentalObservationAudit||{};const rows=[['분석 기준',`제품 v4 / 원자료 조회 ${D.meta.asOf} / 계약일 2024-10-01~2026-09-30(24개월) / 현재대표가격 2026-07~09 원신고행 중앙값·억원. 기존 스냅샷의 후보·면적 확장 재집계이며 새 원자료 수집이 아닙니다.`],['대표 후보',D.meta.selection||`서울25구×${PER_DISTRICT}곳=${A.length}개 공식 관리단지. 세대수 기준 대표 후보이며 완전한 서울 전체 순위가 아닙니다.`],['예산','매매·전세 상한별 유지. 비용별도이면 가격과 직접비교; 포함이면 입력한 부대비용(만원)/10,000 차감. 예산·필요비용 미입력 또는 비용이 총예산 초과시 판정 보류. 대출·세금을 자동 산정하지 않습니다. 방수·입주월·학교·전체통근은 가격적합에 포함하지 않습니다.'],['거래 구분','매매는 취소·해제 및 분양권·입주권 제외. 전세는 월세0+전세구분+명시적 신규만 기본값. 갱신·미상은 지식 JSON에, 전체 참고전세는 전체 데이터 JSON에 별도 보존합니다. 전세 원문에는 해제 및 민간/공공 구분필드가 없습니다.'],['임대유형 확인',`${D.meta.rentalBudgetGuardCount||0}개 관리단지는 임대유형·입주자격 확인 전 전세 자동가격후보에서 제외합니다. 나머지도 공공임대 미혼입을 보장하지 않습니다.`],['면적','참고 검색 호칭 24·34·44평형에 대해 실제 집계는 [59,60),[84,85),[114,115)m²입니다. 요청에 맞춘 비교 구간이며 실제 공급평형·침실 수를 확인한 것이 아닙니다. 매매 원문 건물면적, 전세 원문 임대면적의 정의 일치도 별도 확인 대상입니다. 114구간 밖의 대형 타입은 포함하지 않습니다.'],['월별·변화율','기본12개월,24개월전환. 월별 원신고행 중앙값과 행수. 무거래월 null·보간없음. 변화율은 보기별 처음3개월(12개월:2025Q4 /24개월:2024Q4)과 마지막2026Q3 원행 중앙값 비교, 양쪽각3행이상. 동일주택수익률·정확한1년/2년수익률·공식지수 아님.'],['반복 관측행',`거래 식별키가 없어 원행을 삭제하지 않습니다. 선택 순수전세 ${fmt(D.meta.observationCounts?.rentAll||0,0)}행에서 같은 관측필드 반복 ${fmt(audit.identicalObservedFieldsGroups||0,0)}그룹/${fmt(audit.identicalObservedFieldsRows||0,0)}행. 독립계약수로 해석하지 마세요. 비교 양끝분기 반복이면 변화율 보류, 중간월 반복은 표에 표시합니다. 과거 전세 ZIP 게시일은 2024년 자료 2025-04-04, 2025년 자료 2026-02-04이며 이후 정정분을 모두 반영한다는 보장이 없습니다.`],['학교',`${D.educationMeta.schoolDefinition||'학교코드 중복제거·등록좌표 직선1km'} 특목고·특성화고 포함. 학교배정·입학자격·교육의 질을 뜻하지 않습니다.`],['학원·교습소','2026-10-27 등록 개원기관. 좌표미확보로 반경 집계 불가. 같은 법정동 주소 확인 기관 하한값. 전체와 입시·검정·보습 구분. 주소 미분류 제외. 주소 확인0건은 실제기관 없음 확정이 아닙니다.'],['교통','역 직선거리 / 실제 도보경로 미확인 / 여의도·광화문·강남3역 노선추정을 분리합니다. 2025.09.30 평일 일반1~9호선 시간표·중간정차30초·환승5분. 최초대기·양끝보행·급행 제외. 도착시각별 경로 계산이나 전체 통근 충족 판정이 아닙니다.'],['지도·입력',`구 색상은 구별 ${PER_DISTRICT}개 선정 후보 집계이며 구 전체시장통계·학군경계가 아닙니다. 입력은 현재 브라우저 메모리에서만 처리하고 새로고침시 초기화됩니다. QR은 웹 주소만 전달합니다.`],['GPT','조건별 출처·후보 근거·미확인을 복사/TXT로 전달합니다. 현재가격6종, 선택한 거래·면적의 월별만 포함합니다. 자동LLM응답API 미연결. 사용자가GPT에 직접 붙여넣습니다.']];showModal('데이터와 집계 기준',`<table class="method-table">${rows.map(([k,v])=>`<tr><th>${k}</th><td>${esc(v)}</td></tr>`).join('')}</table>${a?`<h3>선택 단지 연결 기록</h3><p>${esc(a.name)} · 코드 ${esc(a.id)}<br>${esc(a.address)}<br>거래명: ${(a.transactionNames||[]).map(esc).join(' / ')||'연결 없음'}<br>선정 단위: 관리단지 · 실제 공급평형/방수 미확인<br><a href="${esc(a.householdsSource)}" target="_blank" rel="noopener noreferrer">세대수 출처</a></p>`:''}<h3>출처</h3><ul>${[...(D.sources||[]),...(D.educationMeta.sources||[]),{name:'서울교통공사 열차운행시각표',url:'https://data.seoul.go.kr/dataList/OA-22522/L/1/datasetView.do'}].map(x=>`<li><a href="${esc(x.url)}" target="_blank" rel="noopener noreferrer">${esc(x.name||x.label||x.title||x.url)}</a></li>`).join('')}</ul>`);}


/* Consultation v4: six current prices, one selected monthly series, no silent truncation. */
function consultSourceKeyV3(value){
 const raw=String(value||'').trim();
 if(!raw)return '';
 try{const u=new URL(raw);u.hash='';if(u.pathname.length>1)u.pathname=u.pathname.replace(/\/+$/,'');return u.href;}catch{return raw;}
}
function consultSourcesV3(selected){
 const sourceRows=[...(D.sources||[]),...(D.educationMeta?.sources||[])];
 if(D.routeMeta?.source)sourceRows.push({name:'서울교통공사 열차운행시각표',url:D.routeMeta.source});
 selected.forEach(a=>{if(a.householdsSource)sourceRows.push({name:a.name+' 세대수 확인',url:a.householdsSource})});
 const sources=[],refs=new Map();
 for(const row of sourceRows){const key=consultSourceKeyV3(row.url);if(!key||refs.has(key))continue;const id='S'+String(sources.length+1).padStart(2,'0');refs.set(key,id);sources.push({id,name:row.name||row.label||row.title||'원자료',url:String(row.url).trim()});}
 return {sources,refs};
}
function consultChangeV3(p){
 const c=changeFor(p);
 return {pct:c.issue?null:(c.pct??null),startMedian:c.startMedian??null,startN:c.startN??0,endMedian:c.endMedian??p.current??null,endN:c.endN??p.currentN??0,issue:c.issue??null};
}
function candidateSummary(a,sourceRefs){
 const st=station(a),ed=school(a),ac=academy(a).sameDong;
 const refs=sourceRefs instanceof Map?sourceRefs:consultSourcesV3([a]).refs;
 const prices=Object.fromEntries(['sale','rent'].map(m=>[m,Object.fromEntries(AREA_KEYS.map(sz=>{
  const p=price(a,m,sz),summary={중앙값억원:p.current??null,신고행수:p.currentN??0,현재반복행수:p.currentRepeatQuality?.repeatedObservedFieldRows??null,기간변화율:consultChangeV3(p)};
  if(m===state.mode&&sz===String(state.size))summary.월별=chartSeries(p).map(d=>({월:d.month,중앙값:d.median,신고행수:d.n,반복관측행수:d.observedRepeatRows??null}));
  return [sz,summary];
 }))]));
 return {공식단지코드:a.id,단지:a.name,자치구:a.district,주소:a.address,세대수:a.households,세대수출처:refs.get(consultSourceKeyV3(a.householdsSource))||null,사용승인:a.approval??null,가격:prices,가격조건판정:budgetStatus(a),전세임대유형확인필요:a.rentCaution,임대유형확인사유:a.rentCautionReason??null,학교1km:{초:ed.elementary??null,중:ed.middle??null,고:ed.high??null,학교목록:(ed.nearby||[]).map(s=>({학교코드:s.id,학교:s.name,거리m:s.distanceM,유형:s.schoolKind??null}))},학원같은법정동:ac?{법정동:ac.name,주소확인기관:ac.total,입시검정보습:ac.academic}:null,역직선거리:{역:st.name??null,m:st.distanceM??null},실제도보경로:null,성인별노선추정:state.commutes.slice(0,adultCount()).map((x,i)=>{const r=route(a,i);return {대상:i?'성인2':'본인',목적지:x.destination||null,분:r?.minutes??null,환승:r?.transfers??null,경로:r?.path??null,전체통근확인:false,경로확인상태:a.routeVerification?.[destinationKey(x.destination)]??null}}),실제침실수:null,희망시점매물:null,현재호가:null,학교배정:null};
}
function buildConsultPromptV3(){
 const compared=state.compare.map(id=>A.find(a=>a.id===id)).filter(Boolean);
 if(compared.length>3)throw new Error('비교 후보는 최대 3곳입니다. 후보를 줄인 후 다시 시도하세요.');
 const selected=compared.length?compared:resultList().slice(0,3);
 const selectionNote=compared.length?'비교 목록에 담은 후보':'비교 목록이 비어 현재 필터·정렬의 처음 최대 3곳';
 const {sources,refs}=consultSourcesV3(selected),data=selected.map(a=>candidateSummary(a,refs));
 const changeStart=state.chartMonths===24?'2024-10~2024-12':'2025-10~2025-12';
 const sourceText=sources.map(s=>`${s.id} | ${s.name} | ${s.url}`).join('\n');
 const scopeText=`현재 가격 6종(매매·신규전세 × 59·84·114㎡ 구간)과 선택한 ${state.chartMonths}개월 보기의 변화율을 모두 포함합니다. 월별은 현재 선택 ${modeLabel()} ${areaLabel()} ${state.chartMonths}개월만 제공합니다. 다른 5종의 월별은 이 프롬프트에서 요청 범위상 제외하며, 화면·월별 CSV에서 확인할 수 있습니다. 학교 목록·성인별 경로는 전부 포함하고 길이에 따라 자동 절단하지 않습니다.`;
 const prompt=`당신은 ‘우리집 다음 주소 — 서울 가족 이사 나침반’의 근거 중심 상담 도우미입니다. 아래 공통 기준을 모든 후보에 적용해 가족의 우선순위별 장점·절충점·확인 질문을 설명하세요.\n\n[가족 조건]\n${JSON.stringify(familyConditions(),null,1)}\n\n[데이터 기준과 제한]\n조회일 ${D.meta.asOf||'2026-10-29'}. 확보 이력 2024-10~2026-09, 이번 보기 ${periodText()}(${state.chartMonths}개월). 대표가격은 2026-07~09 신고행 중앙값·억원이며 현재 호가가 아닙니다. 후보는 공식 코드 기준 관리단지입니다. ${selectionNote}을 비교합니다.\n전달 범위: ${scopeText}\n가격: 매매는 취소·해제·분양권·입주권 제외. 전세는 전세구분+월세0+명시적 신규만 포함하고 갱신·미상은 별도입니다. 전세 원문에는 해제·민간/공공 구분 필드가 없습니다. 비교 구간은 [59,60),[84,85),[114,115)㎡이며 전세의 ‘임대면적’과 매매의 ‘건물면적’ 원문 정의의 완전한 일치는 별도 확인합니다. 24/34/44평형은 사용자가 요청한 참고 검색 호칭이며 실제 공급평형·전용면적의 일대일 변환값이나 방 수로 해석하지 마세요. 특히 44평형 참고는 전용 [114,115)㎡ 구간만 집계하며 다른 전용면적의 대형 타입은 포함하지 않습니다.\n품질: 신고행 수는 독립 계약 수가 아닙니다. 특히2025 전세ZIP에 반복 관측행이 있으나 식별키가 없어 임의 삭제하지 않았습니다. 기간변화율은 ${changeStart}→2026-07~2026-09의 원행 중앙값 비교, 양쪽 각3행 이상입니다. issue가 있으면 pct는 보류이며 복구·순위화 금지입니다. 공식지수·동일주택수익률이 아닙니다. null/무거래월을0원으로 해석하거나 보간하지 마세요.\n예산: 상한이null이면 미정이며 판정 보류. 비용 포함인데 비용이null이거나 비용이예산초과여도 판정 보류. 전세임대유형확인필요=true는 가격만으로 적합판정 금지이며 false도 공공임대 미혼입 보장이 아닙니다.\n교육: 학교는 등록좌표 직선1km, 학교코드 중복제거, 특목고·특성화고 포함. 근접은 배정·입학자격·교육의 질을 뜻하지 않습니다. 학원은2026-10-27 개원등록 중 같은 법정동 주소확인 하한값, 반경1km가 아니며 성인·예체능도 포함합니다. 0은 실제기관없음 확정이 아닙니다.\n교통: 2025-09-30 평일 일반1~9호선 시간표로 중간정차30초·환승5분을 가정한 노선추정입니다. 최초대기·양끝보행·급행·도착시각별 계산은 제외합니다. 여의도/광화문/강남의 정확한 지원입력만 계산하며 다른경로는미확인입니다. 노선값으로 전체 통근한도 충족을 확정하지 마세요.\n\n[비교 후보 ${selected.length}곳]\n${JSON.stringify(data,null,1)}\n\n[답변 지침]\n1. 가족 조건의 필드별 출처를 따르세요. 시연 예시·미정·사용자 편집을 구분하고 편집값도 검증된 사실로 단정하지 마세요. 결론을 바꿀 누락 질문은 최대3개이며 미응답이면 조건부로 진행하세요. 후보가0곳이면 만들어 넣지 마세요.\n2. 사용자가 정한 중요도순서대로 후보별 장점·절충점·미확인을 표로 비교하세요. 임의 가중치·종합점수·단정추천 금지.\n3. 자녀0명은 일상·출근·재택공간 중심, 자녀가있으면 각자의 전학·입시연속성·공부공간·저녁귀가를 다루되 나이만으로학년을확정하지마세요. 실제 활성 성인의 출근조건만 고려하세요.\n4. 현재매물·대출승인·학교배정·입주자격·미래가격·침실·희망시점입주를 확정하지 마세요. 중개사·교육지원청·현장답사에서 확인할 질문을 나누고 추가조회 사실에는 확인일·출처를 붙이세요.\n\n[원자료]\n아래 S번호는 후보의 세대수출처와 연결됩니다. 같은 URL은 한 번만 수록했습니다.\n${sourceText}`;
 return {prompt,selected,data,sources,selectionNote,scopeText};
}
function consult(){
 let prepared;
 try{prepared=buildConsultPromptV3();}catch(error){toast(error.message);return;}
 const {prompt,selected,selectionNote,scopeText}=prepared;
 showModal('우리 가족 GPT 상담 준비',`<p id="consult-summary-v3">가족 조건·후보 자료·미확인 사항을 복사해 ChatGPT 또는 사내 승인된 GPT에 직접 붙여넣으세요.</p><div class="consult-context"><span>${esc(familyText())}</span><span>${modeLabel()} ${areaLabel()}</span><span>후보 ${selected.length}곳</span><span>${state.chartMonths}개월 이력</span><span>${prompt.length.toLocaleString('ko-KR')}자</span></div><p class="micro-note">${esc(selectionNote)} · 조건 출처는 입력값과 함께 전달합니다.</p><details class="nearby-schools"><summary>포함한 자료와 월별 제공 범위</summary><p class="micro-note">${esc(scopeText)}</p></details><textarea id="prompt-text" aria-label="GPT 상담 프롬프트" aria-describedby="consult-summary-v3 consult-copy-status-v3" readonly>${esc(prompt)}</textarea><div class="modal-actions"><button class="primary" id="copy-prompt">${icon('sparkles')} 상담 프롬프트 복사</button><button class="outline" id="save-prompt">TXT 저장</button></div><p id="consult-copy-status-v3" role="status" aria-live="polite" aria-atomic="true" class="version-note">복사 버튼 또는 TXT 저장을 사용하세요.</p><p class="version-note">자동 생성형 답변 API는 연결하지 않았습니다. 이 화면은 프롬프트를 만들며 GPT에 직접 붙여넣어야 상담이 시작됩니다.</p>`);
 $('modal').setAttribute('aria-labelledby','modal-title');
 $('modal').setAttribute('aria-describedby','consult-summary-v3');
 $('modal').addEventListener('close',()=>{if($('modal').getAttribute('aria-describedby')==='consult-summary-v3')$('modal').removeAttribute('aria-describedby');},{once:true});
 const status=message=>{$('consult-copy-status-v3').textContent=message;toast(message);};
 $('copy-prompt').onclick=async()=>{try{if(!navigator.clipboard?.writeText)throw new Error('Clipboard unavailable');await navigator.clipboard.writeText(prompt);status('복사했습니다. GPT에 직접 붙여넣어 주세요.');}catch{const el=$('prompt-text');el.focus();el.select();status('자동 복사가 제한되어 전체 텍스트를 선택했습니다. Ctrl+C 또는 ⌘C로 복사하거나 TXT 저장을 사용하세요.');}};
 $('save-prompt').onclick=()=>{try{download(prompt,'우리집_다음주소_GPT상담_v4.txt','text/plain;charset=utf-8');status('TXT 다운로드를 요청했습니다. 브라우저의 저장 목록을 확인하세요.');}catch{status('TXT 저장을 시작하지 못했습니다. 프롬프트 텍스트를 직접 선택해 복사하세요.');}};
 $('copy-prompt').focus();
}
function installCompactConsultV3(){
 if($('consult-main'))$('consult-main').onclick=consult;
 if($('consult-compare'))$('consult-compare').onclick=consult;
}
installCompactConsultV3();

function csvCell(v){let s=String(v??'');if(/^[=+@\t\r]/.test(s)||/^-(?!\d)/.test(s))s="'"+s;return '"'+s.replaceAll('"','""')+'"';}
function conditionSourceForCSV(key){return window.COMPASS_PROVENANCE?.activeRows().find(x=>x.키===key)?.출처||'미정';}
function csvExport(){const headers=['공식단지코드','자치구','단지','세대수','선정단위','주소','사용승인',...['매매','신규전세'].flatMap(m=>AREA_KEYS.flatMap(sz=>[`${m}${sz}_억원`,`${m}${sz}_신고행`])),'임대유형확인필요','초등1km','중등1km','고등1km','학원법정동','주소확인기관하한값_1km아님','입시검정보습','최근접역','역직선거리m','실제도보경로','본인목적지','본인목적지입력출처','본인노선추정분','성인2목적지','성인2목적지입력출처','성인2노선추정분','자료조회일','대표가격기간','전체이력','세대수출처','거래연결명','유의사항'];const rows=A.map(a=>{const ed=school(a),st=station(a),ac=academy(a).sameDong;return [a.id,a.district,a.name,a.households,'관리단지',a.address,a.approval,...['sale','rent'].flatMap(m=>AREA_KEYS.flatMap(sz=>[price(a,m,sz).current,price(a,m,sz).currentN])),a.rentCaution?'확인 필요':'미혼입 보장 아님',ed.elementary,ed.middle,ed.high,ac?.name,ac?.total,ac?.academic,st.name,st.distanceM,'미확인',state.commutes[0].destination,conditionSourceForCSV('commutes.0.destination'),route(a,0)?.minutes,adultCount()>1?state.commutes[1].destination:'',adultCount()>1?conditionSourceForCSV('commutes.1.destination'):'',adultCount()>1?route(a,1)?.minutes:null,D.meta.asOf,'2026-07~09','2024-10~2026-09',a.householdsSource,(a.transactionNames||[]).join(' / '),'24/34/44평형은참고호칭;실제집계[59,60)/[84,85)/[114,115)m2.신고행수≠독립계약수.전세해제·민간공공구분불가.학원법정동하한값.노선추정은2025.09시간표·보행대기미포함.현재매물미확인']});download('\ufeff'+[headers,...rows].map(r=>r.map(csvCell).join(',')).join('\r\n'),'서울_대표375단지_v4.csv','text/csv;charset=utf-8');toast(`전체 ${A.length}곳 비교 CSV를 저장했습니다.`);}
function monthlyExport(){const h=['공식단지코드','자치구','단지','거래구분','면적구간m2','평형참고_실제공급평형미확인','월','중앙값억원','신고행수','반복관측행수','주의'];const rows=A.flatMap(a=>['sale','rent'].flatMap(m=>AREA_KEYS.flatMap(sz=>price(a,m,sz).series.map(x=>[a.id,a.district,a.name,m==='sale'?'매매':'신규순수전세',areaRange(sz),PYEONG_REFERENCE[sz]+'평형 참고',x.month,x.median,x.n,x.observedRepeatRows??null,'신고행은독립계약수미보증;원행보존·무거래보간없음']))));download('\ufeff'+[h,...rows].map(r=>r.map(csvCell).join(',')).join('\r\n'),'서울_375단지_24개월_월별_v4.csv','text/csv;charset=utf-8');toast(`${rows.length.toLocaleString()}개 월별 집계행을 저장했습니다.`);}

function download(content,name,type){const blob=new Blob([content],{type}),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=name;document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),10000);}
function renderFamilyFields(){
 $('family-type').value=state.familyType;$('children-fields').hidden=state.familyType!=='children';$('adult-count').value=state.adultCount;$('child-count').value=state.childCount;
 $('child-ages').innerHTML=childAges().map((n,i)=>`<label><input id="age${i+1}" data-age="${i}" aria-label="자녀 ${i+1} 나이" type="number" min="0" max="40" value="${n??''}" placeholder="미정"><span>자녀 ${i+1}</span></label>`).join('');
 $('child-ages').querySelectorAll('[data-age]').forEach(el=>el.onchange=()=>{state.ages[Number(el.dataset.age)]=el.value===''?null:Math.max(0,Math.min(40,Math.floor(Number(el.value)||0)));el.value=state.ages[Number(el.dataset.age)]??'';state.example=false;renderFamilyContext();});
 if(state.commutePerson>=adultCount())state.commutePerson=0;
 $('commute-fields').innerHTML=state.commutes.slice(0,adultCount()).map((x,i)=>`<fieldset class="commute-form"><legend>${i?'배우자 / 성인 2':'본인'}</legend><label for="destination${i}">출근 역 또는 업무지역</label><input id="destination${i}" data-person="${i}" data-key="destination" list="destinations" maxlength="100" value="${esc(x.destination)}" placeholder="역·업무지역 자유입력"><div class="form-pair"><label for="arrival${i}">도착시각<input id="arrival${i}" data-person="${i}" data-key="arrival" type="time" value="${esc(x.arrival)}"></label><label for="max-commute${i}">통근 한도(분)<input id="max-commute${i}" data-person="${i}" data-key="maxMinutes" type="number" min="1" max="300" value="${x.maxMinutes??''}"></label></div></fieldset>`).join('');
 $('commute-person').innerHTML=state.commutes.slice(0,adultCount()).map((x,i)=>`<option value="${i}" ${i===state.commutePerson?'selected':''}>${i?'배우자 / 성인 2':'본인'}</option>`).join('');
 $('commute-fields').querySelectorAll('[data-key]').forEach(el=>el.onchange=()=>{const i=Number(el.dataset.person),key=el.dataset.key;state.commutes[i][key]=key==='maxMinutes'?(el.value===''?null:Math.max(1,Math.min(300,Number(el.value)||60))):el.value.trim();if(key==='maxMinutes')el.value=state.commutes[i][key]??'';state.destination=state.commutes[state.commutePerson].destination;state.example=false;render();});
 renderPriorities();renderFamilyContext();
}
function renderPriorities(){$('priorities').innerHTML=state.priorities.map((x,i)=>`<li><span>${i+1}. ${esc(x)}</span><button type="button" data-priority="${i}" data-step="-1" aria-label="${esc(x)} 중요도 올리기" ${i===0?'disabled':''}>↑</button><button type="button" data-priority="${i}" data-step="1" aria-label="${esc(x)} 중요도 내리기" ${i===state.priorities.length-1?'disabled':''}>↓</button></li>`).join('');$('priorities').querySelectorAll('button').forEach(b=>b.onclick=()=>{const i=Number(b.dataset.priority),j=i+Number(b.dataset.step);if(j<0||j>=state.priorities.length)return;[state.priorities[i],state.priorities[j]]=[state.priorities[j],state.priorities[i]];state.example=false;renderPriorities();renderFamilyContext();const target=$('priorities').querySelector('[data-priority="'+j+'"][data-step="'+b.dataset.step+'"]');(target?.disabled?$('priorities').querySelector('[data-priority="'+j+'"]:not([disabled])'):target)?.focus();});}
function renderFamilyContext(){
 $('family-summary').textContent=familyText();$('budget-label').textContent=(state.mode==='sale'?'매매':'전세')+(state.costModes[state.mode]==='included'?' 총예산 상한':' 가격 상한');$('budget-both').textContent=`매매 ${state.budgets.sale==null?'미정':fmt(state.budgets.sale)+'억'} · 전세 ${state.budgets.rent==null?'미정':fmt(state.budgets.rent)+'억'} — 각각 유지`;$('cost-mode').value=state.costModes[state.mode];$('cost-entry').hidden=state.costModes[state.mode]!=='included';$('extra-cost').value=state.costs[state.mode]??'';
 $('effective-budget').textContent=budgetReady()?`거래가격 비교 상한: ${fmt(effectiveBudget())}억원${state.costModes[state.mode]==='included'?' (입력 비용 차감)':' · 부대비용 별도'}`:state.budget==null?'예산 미정: 자동 가격 적합 판정 보류':state.costs[state.mode]==null?'예상 비용 미입력: 자동 가격 적합 판정 보류':'부대비용이 총예산보다 큽니다: 판정 보류';
 const ages=childAges(),warnings=[];if(!budgetReady())warnings.push('예산·부대비용 미정 또는 오류로 가격 적합 판정 보류');if(state.minArea!=null&&Number(state.size)<state.minArea)warnings.push(`선택면적 ${state.size}㎡는 희망 최소 ${fmt(state.minArea)}㎡보다 작음`);if(state.moveMonth&&state.moveMonth<'2026-10')warnings.push('이사 예정월이 자료 조회월보다 과거임');
 $('family-context').innerHTML=`<div><span class="overline">YOUR CONDITIONS · 비교와 상담에 전달</span><strong>${esc(familyText())}${ages.length?` <small>자녀 ${ages.map(x=>x==null?'미정':x+'세').join(' · ')}</small>`:''}</strong><p>이사 ${esc(state.moveMonth||'미정')} · 침실 ${state.bedrooms??'미정'}개 · 최소 ${state.minArea==null?'미정':fmt(state.minArea)+'㎡'} · ${state.priorities.map(esc).join(' → ')}</p><p>${state.commutes.slice(0,adultCount()).map((x,i)=>`${i?'성인2':'본인'} ${esc(x.destination||'미정')} / ${esc(x.arrival||'도착 미정')} / ${x.maxMinutes??'미정'}분`).join('　|　')}</p></div><div class="context-note"><b>초기값은 시연 예시</b><p>입력값은 이 화면에서만 처리합니다. 새로고침하면 초기화됩니다.</p></div>${warnings.length?`<p class="condition-alert">${warnings.map(esc).join(' · ')}</p>`:''}`;
 const withKids=ages.length>0;$('guide-title').innerHTML=withKids?'아이들의 시간표까지<br>맞는 집인가요?':'우리 일상에<br>맞는 집인가요?';
 const guides=withKids?[['학교 배정과 교육 연속성','나이만으로 학년을 단정하지 않습니다. 전학 일정·입시·학원 연속성과 저녁 귀가 경로를 확인하세요.'],['가족에게 필요한 공간',`침실 ${state.bedrooms??'미정'}개 · 전용 최소 ${state.minArea??'미정'}㎡ 희망. 타입별 방 수·공부 공간·수납·욕실을 평면도와 현장에서 확인하세요.`],['성인별 출근과 저녁 동선',(adultCount()>1?'두 사람의':'본인의')+' 출근, 자녀의 귀가 경로와 실제 혼잡·대기를 이용 시간에 확인하세요.']]:[['각자의 출근과 생활권','직장·취미·운동·가까운 사람들과의 생활 동선을 함께 비교하세요.'],['생활·재택 공간',`침실 ${state.bedrooms??'미정'}개 희망. 채광·수납·업무 공간·관리비를 확인하세요. 방 수는 현재 데이터에 없습니다.`],['실제 경로 확인','역 직선거리와 열차 노선 추정은 문 앞에서 직장까지의 시간이 아닙니다. 보행·대기·귀가 경로를 확인하세요.']];
 $('guide-checks').innerHTML=guides.map(([h,t],i)=>`<article><span>0${i+1}</span><div><b>${h}</b><p>${t}</p></div></article>`).join('');
}
function commutePanel(a){const st=station(a);return `<div class="station-box"><h4>${icon('train')} 출근 동선, 세 가지로 나누어 보기</h4><p><b>① 역까지 직선거리</b><br>${esc(st.name||'미확인')} · ${esc(st.line||'')} · ${fmt(st.distanceM,0)}m</p><p><b>② 실제 도보거리·시간</b><br><span class="unverified">미확인 — 단지 출입구·역 출구 경로 미확보</span></p><p><b>③ 성인별 목적지 이동</b></p>${state.commutes.slice(0,adultCount()).map((x,i)=>{const rt=route(a,i);return `<div class="commute-result"><span>${i?'배우자 / 성인 2':'본인'} → ${esc(x.destination||'목적지 미정')}</span><strong>${rt?'노선 추정 약 '+rt.minutes+'분':'경로 미확인'}</strong><small>${rt?'환승 '+rt.transfers+'회 · 실제 도착시각 경로 아님':esc(a.routeVerification?.[destinationKey(x.destination)]?.reason||'지원 3역과 일치하지 않거나 최근접역 노선이 분석 범위 밖입니다.')}</small><small>희망 ${esc(x.arrival||'미정')} 도착 / ${x.maxMinutes??'미정'}분 이내 · ${rt&&x.maxMinutes!=null&&rt.minutes>x.maxMinutes?'노선 추정만으로도 희망시간 초과':'전체 통근시간 충족 여부 미확인'}</small>${rt?`<details><summary>추정 경로</summary><p>${rt.path.map(esc).join(' → ')}</p></details>`:''}</div>`}).join('')}<p class="micro-note">2025.09.30 평일 일반열차 시간표 · 서울교통공사 1–9호선<br>중간 정차 30초·환승 5분 가정. 최초 대기·집↔역·역↔직장 보행·급행 제외. 현재 시간표 또는 도착시각별 경로가 아닙니다.</p></div>`;}
function routeText(a,person=state.commutePerson){const rt=route(a,person);return rt?`노선 추정 약 ${rt.minutes}분 · 환승 ${rt.transfers}회`:'경로 미확인';}

function render(){renderFamilyContext();renderMetrics();renderMap();renderCards();renderDetail();renderComparison();decorate();}
function segmented(id,callback){$(id).querySelectorAll('button').forEach(b=>b.onclick=()=>{Array.from($(id).children).forEach(c=>c.classList.toggle('selected',c===b));callback(b.dataset.value)});}
function bindActions(root=document){root.querySelectorAll('[data-action]').forEach(b=>b.onclick=()=>b.dataset.action==='methods'?methods():window.print());}
segmented('mode',value=>{state.budgets[state.mode]=state.budget;state.mode=value;state.budget=state.budgets[value];$('budget').value=state.budget??'';$('budget-range').value=Math.min(50,state.budget??15);state.limit=6;render();});
segmented('size',value=>{state.size=value;state.limit=6;render()});segmented('map-mode',value=>{state.mapMode=value;renderMap()});
function changeBudget(n){state.budget=n;state.budgets[state.mode]=n;state.limit=6;state.example=false;render();}
$('budget').oninput=e=>{if(e.target.value===''){changeBudget(null);return;}const n=Number(e.target.value);if(Number.isFinite(n)&&n>=.1&&n<=1000){$('budget-range').value=Math.min(50,n);changeBudget(n)}};
$('budget').onchange=e=>{if(e.target.value===''){changeBudget(null);return;}if(Number(e.target.value)<.1||Number(e.target.value)>1000){e.target.value=state.budget??'';toast('예산은 0.1억~1,000억원으로 입력하거나 미정이면 비워 주세요.')}};
$('budget-range').oninput=e=>{$('budget').value=e.target.value;changeBudget(Number(e.target.value));};
$('cost-mode').onchange=e=>{state.costModes[state.mode]=e.target.value;state.example=false;render()};
$('extra-cost').onchange=e=>{state.costs[state.mode]=e.target.value===''?null:Math.max(0,Number(e.target.value)||0);state.example=false;render()};
$('family-type').onchange=e=>{state.familyType=e.target.value;state.example=false;renderFamilyFields();render();};
$('adult-count').onchange=e=>{state.adultCount=Number(e.target.value);state.example=false;renderFamilyFields();render();};
$('child-count').onchange=e=>{state.childCount=Math.max(1,Math.min(10,Math.floor(Number(e.target.value)||1)));while(state.ages.length<state.childCount)state.ages.push(null);state.example=false;renderFamilyFields();render();};
$('commute-person').onchange=e=>{state.commutePerson=Number(e.target.value);state.destination=state.commutes[state.commutePerson].destination;render();};
const simpleFields={'move-month':'moveMonth','bedrooms':'bedrooms','min-area':'minArea','study-space':'studySpace','keep-area':'keepArea'};
Object.entries(simpleFields).forEach(([id,key])=>$(id).onchange=e=>{const num=['bedrooms','minArea'].includes(key);state[key]=num?(e.target.value===''?null:Math.max(1,Math.min(key==='bedrooms'?10:500,Number(e.target.value)||1))):e.target.value.trim();if(num)e.target.value=state[key]??'';state.example=false;renderFamilyContext();});
$('within').onchange=e=>{state.within=e.target.checked;state.limit=6;renderCards();decorate()};
$('search').oninput=e=>{state.query=e.target.value;state.limit=6;renderCards();decorate()};
$('sort').onchange=e=>{state.sort=e.target.value;state.limit=6;renderCards();decorate()};
$('show-more').onclick=()=>{state.limit+=9;renderCards();decorate()};$('all-districts').onclick=()=>{state.district='';state.query='';$('search').value='';state.limit=6;render()};
$('consult-main').onclick=consult;$('consult-compare').onclick=consult;$('export-csv').onclick=csvExport;$('export-monthly').onclick=monthlyExport;
$('reset').onclick=()=>{Object.assign(state,makeDefault());$('budget').value=15;$('budget-range').value=15;$('within').checked=true;$('search').value='';$('sort').value='budget';Object.entries(simpleFields).forEach(([id,key])=>$(id).value=state[key]??'');['mode','size','map-mode'].forEach(id=>$(id).querySelectorAll('button').forEach(b=>b.classList.toggle('selected',b.dataset.value===({mode:'sale',size:'84','map-mode':'budget'}[id]))));state.selected=A.find(a=>a.name==='관악드림타운')?.id||A[0].id;renderFamilyFields();render();toast('편집 가능한 시연 예시로 초기화했습니다.');};
$('close-modal').onclick=()=>$('modal').close();$('modal').addEventListener('click',e=>{if(e.target===$('modal')){const r=$('modal').getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)$('modal').close();}});
state.selected=A.find(a=>a.name==='관악드림타운')?.id||A[0].id;
bindActions();renderFamilyFields();renderSources();render();

async function copySiteURL(inputId='site-url-text',statusId='site-url-status'){
 const input=$(inputId),status=$(statusId);
 try{await navigator.clipboard.writeText(window.HOME_QR.url);if(status)status.textContent='주소를 복사했습니다.';toast('웹 주소를 복사했습니다. 가족 조건은 포함되지 않습니다.');}
 catch{if(input){input.focus();input.select();input.setSelectionRange(0,input.value.length);}if(status)status.textContent='주소가 선택되었습니다. Ctrl+C / ⌘C 또는 휴대폰의 복사를 사용하세요.';toast('주소를 선택했습니다. 직접 복사하거나 QR 이미지로 공유하세요.');}
}
function openQR(){
 const q=window.HOME_QR;
 showModal('휴대폰으로 우리집 다음 주소 열기',`<div class="qr-dialog"><img src="${q.svgData}" width="320" height="320" alt="공개 대시보드 주소로 연결되는 QR코드"><p>휴대폰 기본 카메라로 비춘 뒤 주소를 누르세요.</p><a href="${q.url}" target="_blank" rel="noopener noreferrer">웹사이트 직접 열기 ↗</a><label for="modal-site-url">접속 주소</label><input id="modal-site-url" class="site-url-text" readonly value="${q.url}"><div class="modal-actions"><button class="primary" id="modal-copy-url">웹 주소 복사</button><a class="outline" id="modal-save-qr" href="${q.pngData}" download="Seoul_Family_Home_QR_v4.png">QR PNG 저장</a></div><p id="modal-url-status" class="qr-status" role="status" aria-live="polite"></p><p class="version-note">인터넷 연결이 필요합니다. QR에는 웹 주소만 담겨 있으며, 현재 입력 조건과 비교 목록은 휴대폰으로 자동 이동하지 않습니다.</p></div>`);
 $('modal-copy-url').onclick=()=>copySiteURL('modal-site-url','modal-url-status');
}
$('open-qr').onclick=openQR;
$('copy-site-url').onclick=()=>copySiteURL();

/* BEGIN FAMILY CONDITION PROVENANCE V3 */
/* Family-condition provenance v3. Append after app.js; no network or persistent storage. */
(function installFamilyConditionProvenance(){
 'use strict';
 if(window.COMPASS_PROVENANCE)return;
 state.edited=state.edited||{};
 const STATUS={example:'시연예시',edited:'사용자편집',unset:'미정'};
 const TITLE={example:'아직 수정하지 않은 시연 예시입니다. 실제 가족 조건으로 확정하지 않습니다.',edited:'이 화면에서 직접 편집한 값입니다. 실제 사실 확인이나 승인 완료를 뜻하지 않습니다.',unset:'값을 입력하지 않았거나 비웠습니다. GPT가 임의로 채우면 안 됩니다.'};
 const labels={familyType:'가족 유형',adultCount:'성인 수',childCount:'자녀 수',moveMonth:'이사 예정월',bedrooms:'필요한 침실 수',minArea:'최소 전용면적',studySpace:'공부·재택·생활 공간',keepArea:'유지할 학교·학원·생활권',priorities:'중요도 순서',mode:'거래 방식',size:'비교 전용면적'};
 const empty=v=>v==null||(typeof v==='string'&&v.trim()==='')||(Array.isArray(v)&&v.length===0);
 function source(key,value){return empty(value)?'unset':state.edited[key]?'edited':'example';}
 function row(key,value,label,details){const status=source(key,value);return Object.assign({키:key,조건:label||labels[key]||key,값:value,출처:STATUS[status],상태코드:status,사용자편집여부:!!state.edited[key]},details||{});}
 function activeRows(){
  const list=[row('familyType',state.familyType)];
  if(state.familyType==='children'){
   list.push(row('adultCount',state.adultCount),row('childCount',state.childCount));
   childAges().forEach((age,i)=>list.push(row(`ages.${i}`,age,`자녀 ${i+1} 나이`)));
  }else{
   list.push(Object.assign(row('familyType',state.familyType),{키:'adultCount',조건:'성인 수',값:adultCount(),산출근거:'가족 유형에 따라 성인 수가 결정됨',출처참조:'familyType'}));
  }
  for(const mode of ['sale','rent']){
   const name=mode==='sale'?'매매':'전세';
   list.push(row(`budgets.${mode}`,state.budgets[mode],`${name} 예산 상한 (억원)`));
   list.push(row(`costModes.${mode}`,state.costModes[mode],`${name} 부대비용 포함 방식`));
   list.push(row(`costs.${mode}`,state.costs[mode],`${name} 예상 부대비용 (만원)`,{가격계산에사용:state.costModes[mode]==='included'}));
  }
  state.commutes.slice(0,adultCount()).forEach((person,i)=>{
   const who=i?'배우자 / 성인 2':'본인';
   list.push(row(`commutes.${i}.destination`,person.destination,`${who} 출근 목적지`));
   list.push(row(`commutes.${i}.arrival`,person.arrival,`${who} 출근 도착시각`));
   list.push(row(`commutes.${i}.maxMinutes`,person.maxMinutes,`${who} 허용 통근시간 (분)`));
  });
  for(const key of ['mode','size','moveMonth','bedrooms','minArea','studySpace','keepArea','priorities'])list.push(row(key,state[key]));
  return list;
 }
 function sourceSummary(rows=activeRows()){
  const result={시연예시:0,사용자편집:0,미정:0};
  rows.forEach(x=>result[x.출처]++);
  return result;
 }
 const originalFamilyConditions=familyConditions;
 familyConditions=function familyConditionsWithSources(){
  const result=originalFamilyConditions();
  const fields=activeRows(),summary=sourceSummary(fields);
  result.입력상태=summary.시연예시?`시연 예시 ${summary.시연예시}개가 남아 있음. 각 조건의 출처를 확인하며 예시를 실제 조건으로 확정하지 말 것.`:'활성 가족 조건의 초기 예시는 모두 편집되었거나 미정임. 사용자편집은 실제 확인 완료를 뜻하지 않음.';
  result.조건출처={기준:'필드별 출처. 한 필드 편집은 다른 필드의 시연 예시 상태를 바꾸지 않음.',요약:summary,필드:fields,숨긴구성원제외:true,해석규칙:['시연예시를 사용자의 실제 예산·출근지·가족 조건으로 단정하지 말 것.','사용자편집은 화면에서 직접 수정했다는 의미이며 외부 사실 검증·확정·승인이 아님.','미정은 입력하지 않았거나 비운 값이며 추측하지 말 것.','현재가격비교상한억원은 거래 방식에 해당하는 예산·비용 조건에서 계산한 값이며 해당 원조건 출처를 함께 해석할 것.']};
  return result;
 };
 function valueFor(key){const parts=key.split('.');let value=state;for(const part of parts)value=value?.[part];return value;}
 function badge(target,key){
  if(!target)return;
  const value=valueFor(key),status=source(key,value),id='condition-source-'+target.id;
  const el=document.createElement('span');el.id=id;el.className='field-source source-'+status;el.dataset.sourceKey=key;el.dataset.sourceState=status;el.textContent=STATUS[status];el.title=TITLE[status];
  const anchor=target.id==='budget'?target.closest('.budget-input'):target;
  anchor.insertAdjacentElement('afterend',el);
  const descriptions=(target.getAttribute('aria-describedby')||'').split(/\s+/).filter(x=>x&&!x.startsWith('condition-source-'));
  target.setAttribute('aria-describedby',[...descriptions,id].join(' '));
 }
 function renderBadges(){
  document.querySelectorAll('[aria-describedby]').forEach(target=>{
   const keep=target.getAttribute('aria-describedby').split(/\s+/).filter(x=>x&&!x.startsWith('condition-source-'));
   if(keep.length)target.setAttribute('aria-describedby',keep.join(' '));else target.removeAttribute('aria-describedby');
  });
  document.querySelectorAll('.field-source').forEach(el=>el.remove());
  const mapping={'family-type':'familyType','budget':`budgets.${state.mode}`,'cost-mode':`costModes.${state.mode}`,'extra-cost':`costs.${state.mode}`,'mode':'mode','size':'size','move-month':'moveMonth','bedrooms':'bedrooms','min-area':'minArea','study-space':'studySpace','keep-area':'keepArea','priorities':'priorities'};
  if(state.familyType==='children')Object.assign(mapping,{'adult-count':'adultCount','child-count':'childCount'});
  for(const[id,key]of Object.entries(mapping)){if(id==='extra-cost'&&state.costModes[state.mode]!=='included')continue;badge($(id),key);}
  if(state.familyType==='children')document.querySelectorAll('#child-ages [data-age]').forEach(el=>badge(el,`ages.${el.dataset.age}`));
  document.querySelectorAll('#commute-fields [data-key]').forEach(el=>{if(Number(el.dataset.person)<adultCount())badge(el,`commutes.${el.dataset.person}.${el.dataset.key}`);});
  const summary=sourceSummary(),note=$('family-context')?.querySelector('.context-note');
  if(note){note.innerHTML=`<b>${summary.시연예시?'시연 예시 '+summary.시연예시+'개가 남아 있습니다':'초기 예시가 남아 있지 않습니다'}</b><p>사용자편집 ${summary.사용자편집}개 · 미정 ${summary.미정}개<br>각 입력의 출처를 확인해 주세요. 편집은 실제 확인 완료를 뜻하지 않습니다.</p><p>이 화면에서만 처리하며 새로고침·초기화 시 예시로 돌아갑니다.</p>`;}
  const strip=document.querySelector('.family-strip small');if(strip)strip.textContent=summary.시연예시?'일부 입력은 시연 예시입니다. 개별 출처를 확인하세요.':'입력별 출처와 미정 조건을 확인하세요.';
  const budgetBoth=$('budget-both');if(budgetBoth)budgetBoth.textContent=`매매 ${state.budgets.sale==null?'미정':fmt(state.budgets.sale)+'억'} (${STATUS[source('budgets.sale',state.budgets.sale)]}) · 전세 ${state.budgets.rent==null?'미정':fmt(state.budgets.rent)+'억'} (${STATUS[source('budgets.rent',state.budgets.rent)]})`;
 }
 const originalRenderFamilyContext=renderFamilyContext;
 renderFamilyContext=function renderFamilyContextWithSources(){const result=originalRenderFamilyContext.apply(this,arguments);renderBadges();return result;};
 const originalRenderFamilyFields=renderFamilyFields;
 renderFamilyFields=function renderFamilyFieldsWithSources(){const result=originalRenderFamilyFields.apply(this,arguments);renderBadges();return result;};
 function mark(key){if(key)state.edited[key]=true;}
 function keyForInput(el){
  if(el?.matches?.('#child-ages [data-age]'))return `ages.${el.dataset.age}`;
  if(el?.matches?.('#commute-fields [data-key]'))return `commutes.${el.dataset.person}.${el.dataset.key}`;
  return {'family-type':'familyType','adult-count':'adultCount','child-count':'childCount','budget':`budgets.${state.mode}`,'budget-range':`budgets.${state.mode}`,'cost-mode':`costModes.${state.mode}`,'extra-cost':`costs.${state.mode}`,'move-month':'moveMonth','bedrooms':'bedrooms','min-area':'minArea','study-space':'studySpace','keep-area':'keepArea'}[el?.id]||null;
 }
 function captureInput(event){
  const el=event.target,key=keyForInput(el);if(!key)return;
  if(event.type==='input'&&!['budget','budget-range'].includes(el.id))return;
  if(event.type==='change'&&['budget','budget-range'].includes(el.id))return;
  if(el.id==='budget'&&el.value!==''){const n=Number(el.value);if(!Number.isFinite(n)||n<.1||n>1000)return;}
  mark(key);queueMicrotask(renderBadges);
 }
 document.addEventListener('input',captureInput,true);
 document.addEventListener('change',captureInput,true);
 document.addEventListener('click',event=>{
  const button=event.target.closest?.('button');if(!button||button.disabled)return;
  if(button.matches('#priorities button'))mark('priorities');
  else if(button.matches('#mode button'))mark('mode');
  else if(button.matches('#size button'))mark('size');
  else return;
  queueMicrotask(renderBadges);
 },true);
 const reset=$('reset'),originalReset=reset.onclick;
 reset.onclick=function resetWithSources(){state.edited={};const result=originalReset.apply(this,arguments);renderBadges();return result;};
 const style=document.createElement('style');style.id='family-source-style';style.textContent=`
 .field-source{display:inline-flex;align-items:center;width:auto;max-width:100%;border:1px solid transparent;border-radius:4px;padding:2px 6px;margin:6px 0 0;font-size:10px!important;font-weight:600!important;line-height:1.5!important;white-space:nowrap;letter-spacing:0!important;vertical-align:middle}
 .field-source.source-example{background:#fff5db;border-color:#e8d29c;color:#785821}
 .field-source.source-edited{background:#edf5e9;border-color:#bfd5b7;color:#315c3d}
 .field-source.source-unset{background:#f0f2ef;border-color:#d5ddd2;color:#5b6c57}
 .age-inputs .field-source{display:inline-flex;font-size:9px!important;margin-top:5px}
 .commute-form label>.field-source{display:inline-flex;font-size:10px!important}
 .filters .segmented+.field-source{margin-bottom:0}
 .family-context .context-note b{line-height:1.7;display:block}
 .family-context .context-note p{line-height:1.8}
 @media(max-width:520px){.field-source{font-size:11px!important;padding:3px 7px}.age-inputs .field-source{font-size:10px!important}.commute-form label>.field-source{font-size:11px!important}}
 @media print{.family-context .context-note{display:block!important}.family-context .context-note b,.family-context .context-note p{font-size:9px!important}}
 `;document.head.appendChild(style);
 window.COMPASS_PROVENANCE={version:'3.0',activeRows,summary:sourceSummary,refresh:renderBadges};
 renderBadges();
})();

/* END FAMILY CONDITION PROVENANCE V3 */

/* AREA FORM ACCESSIBILITY V4 */
(function(){
 const group=document.getElementById('size');
 function syncAreaButtons(){
  group.querySelectorAll('button').forEach(button=>{
   button.setAttribute('aria-pressed',String(button.classList.contains('selected')));
   button.setAttribute('aria-describedby','area-explanation');
  });
 }
 group.addEventListener('click',syncAreaButtons);
 document.getElementById('reset').addEventListener('click',syncAreaButtons);
 syncAreaButtons();
})();
/* END AREA FORM ACCESSIBILITY V4 */

/* BEGIN COMPARE ACCESSIBILITY V4 */
(function installCompareAccessibilityV4(){
 if(window.COMPASS_COMPARE_ACCESSIBILITY_V4)return;
 const renderBefore=renderComparison;
 renderComparison=function renderAccessibleComparisonV4(){
  renderBefore();
  const region=$('comparison').querySelector('.comparison-table');
  const table=region?.querySelector('table');
  if(!table)return;
  region.tabIndex=0;
  region.setAttribute('role','region');
  region.setAttribute('aria-label','선택 후보 비교표. 좁은 화면에서는 좌우로 이동해 모든 후보를 확인하세요.');
  table.setAttribute('aria-label','최대 3개 단지의 6종 현재 가격과 교육·교통 비교');
  table.querySelectorAll('thead th').forEach(cell=>cell.setAttribute('scope','col'));
  table.querySelectorAll('thead td').forEach(cell=>cell.setAttribute('role','columnheader'));
  table.querySelectorAll('tbody th').forEach(cell=>cell.setAttribute('scope','row'));
 };
 const toggleBefore=toggleCompare;
 toggleCompare=function toggleAccessibleComparisonV4(id){
  const focused=document.activeElement;
  const cardAction=focused?.getAttribute('data-compare')===id;
  const tableAction=focused?.getAttribute('data-remove')===id;
  const previousIndex=state.compare.indexOf(id);
  toggleBefore(id);
  if(cardAction){
   Array.from(document.querySelectorAll('[data-compare]')).find(button=>button.dataset.compare===id)?.focus();
  }else if(tableAction){
   const remaining=Array.from($('comparison').querySelectorAll('[data-remove]'));
   (remaining[Math.min(Math.max(previousIndex,0),remaining.length-1)]||$('consult-compare'))?.focus();
  }
 };
 window.COMPASS_COMPARE_ACCESSIBILITY_V4={version:'4.0',enhancements:['comparison table row and column headers','keyboard access to horizontal comparison region','focus preserved after compare add/remove']};
 renderComparison();
})();
/* END COMPARE ACCESSIBILITY V4 */

/* === 일별 데이터 업데이트 v4+ : 화면 표시일을 데이터(meta.asOf)와 동기화 === */
try{
 const asofEl=document.getElementById('data-asof');
 if(asofEl&&D&&D.meta&&D.meta.asOf){asofEl.textContent=formatAsOfDate(D.meta.asOf);}
}catch(e){/* 표시일 동기화 실패는 치명적이지 않음 */}
} /* end main() */
main().catch(showFatal);

/* 데이터 로딩: 정적 data.json 우선, 오프라인/file:// 시 생성된 data.js 폴백 */
async function loadData(){
 try{
  const r=await fetch('data.json',{cache:'no-cache'});
  if(r.ok){const j=await r.json();if(j&&j.apartments)return j;}
 }catch(e){/* fetch 불가(예: file://) → 폴백 */}
 if(window.HOME_DATA&&window.HOME_DATA.apartments)return window.HOME_DATA;
 throw new Error('데이터를 불러오지 못했습니다. website/data.json 또는 website/data.js를 확인하세요.');
}
function formatAsOfDate(s){const m=/^(\d{4})-(\d{2})-(\d{2})/.exec(String(s||'').trim());return m?`${m[1]}.${m[2]}.${m[3]}`:String(s||'');}
function showFatal(err){
 const raw=err&&err.message?err.message:String(err);
 try{console.error(err);}catch(e){}
 try{document.body.insertAdjacentHTML('afterbegin','<div role="alert" style="margin:1rem;padding:1rem;border:1px solid #b00;background:#fee;color:#800;font-family:sans-serif">앱을 불러오지 못했습니다: '+String(raw).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]))+'</div>');}catch(e){}
}
