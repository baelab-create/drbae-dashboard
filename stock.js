/* ============================================================================
   닥터배 재고 관리 탭 (대시보드 data-pg="stock")
   ----------------------------------------------------------------------------
   · 제품 목록 = 발송 명세서 '서비스로 넣을 제품' 목록(shared/product_rules.js SERVICE_GROUPS)과 같은 묶음·순서
   · 재고 = 실사 재고(직접 입력) + 그 뒤 입고·조정 − 그 뒤 출고(주문 발송 + 서비스 발송)
   · 출고 원천 = 대시보드가 이미 불러온 발송 데이터(window.__rows, Firestore private/mapdata).
     서비스·추가발송은 포장 PC가 "[서비스] 제품명" 0원 행으로 넣어 주므로 같은 데이터에 들어 있다.
     발송일이 비어 있는 행 = 접수됐지만 아직 안 나간 주문 → '미발송 접수'로 따로 빼서 가용 재고를 계산
   · 저장 = Firestore private/inventory 문서 하나 (본사 계정만 읽기·쓰기, 읽기 1회)
       base  {SKU:{n, date:'YYYY-MM-DD', ts, at}}      실사 재고와 실사 시각
       low   {SKU:n}                                    안전재고(이 수량 이하면 '부족')
       price {SKU:{n}}                                  재고 금액 단가를 직접 정한 제품만(없으면 주문 데이터의 실판매 단가)
       moves [{id,type:'in'|'adj'|'count',sku,n,date,ts,note}]   입고·조정·실사 이력
   · 제품 분류는 shared/product_rules.js 를 따로 읽어 쓴다 (index.html 안의 옛 사본과 섞이지 않게 격리)
   ============================================================================ */
(function(){
'use strict';

const DOC = ['private','inventory'];
const GROUPS_FALLBACK = [
  {title:'스킨부스터', skus:['EXO_BLUE','PDRN','TOCO_LIQ','CALCI','LIQMASK','EXO_BLACK']},
  {title:'500ml 제품', skus:['SCALP_S','SCALP_B','GEL500','GEL150']},
  {title:'그 외',      skus:['DERMA','AIR','ADAPTER','STAND3','STAND6','FIRM','CALM','MJ']}
];
/* 재고 단위(= 재고 조사표의 EA) — 스킨부스터·마이크로젝션은 박스, 500ml·150ml 는 병, 나머지는 개 */
const BOX = new Set(['EXO_BLUE','PDRN','TOCO_LIQ','CALCI','LIQMASK','EXO_BLACK','MJ']);
const BOTTLE = new Set(['SCALP_S','SCALP_B','GEL500','GEL150','HAIR_T']);
const unitOf = c => BOX.has(c) ? '박스' : BOTTLE.has(c) ? '병' : '개';
/* 구성품이 주문 글자에 적혀 있지 않아 자동으로 뺄 수 없는 것 */
const MANUAL = {SUMMER_SET:'여름 3종 세트', TEST_SKIN:'피부 테스트 구성', TEST_SCALP:'두피 테스트 구성',
                DEMO:'첫구매 데모', SB_ETC:'스킨부스터(구성 미표기)', EDU:'교육·전문점 구성 키트'};
/* 카톤(겉박스) 한 개에 들어가는 수량 — 실사 때 '카톤 수 + 낱개'로 넣으면 합쳐서 계산한다 (2026-12-14 확인 규격) */
const PACK = {EXO_BLUE:27, PDRN:27, TOCO_LIQ:27, EXO_BLACK:27, LIQMASK:27, CALCI:27, GEL500:18, GEL150:32, SCALP_S:18, SCALP_B:42};
/* 스토어 '1박스' 상품에 들어 있는 병 수, 마이크로젝션 1박스의 스탬프 수 */
const SALEBOX = {SCALP_S:18, SCALP_B:18, GEL500:18, GEL150:15};
const MJ_BOX = 5;
/* 스킨부스터 6종 생산일(mfg)·사용기한(exp) — 2026-12-30 교수님 자료. 생산일은 사용기한에서 3년을 역산한 날짜. 새 생산분이 들어오면 이 표만 고친다 */
const LOT = {EXO_BLUE:{mfg:'2026.09.28', exp:'2029.09.28'}, PDRN:{mfg:'2026.04.21', exp:'2029.04.21'}, TOCO_LIQ:{mfg:'2026.04.21', exp:'2029.04.21'},
             CALCI:{mfg:'2025.12.21', exp:'2028.12.21'}, LIQMASK:{mfg:'2025.12.21', exp:'2028.12.21'}, EXO_BLACK:{mfg:'2026.08.12', exp:'2029.08.12'}};
/* 같은 실물을 가리키는 코드 — 헤어 토닉 500ml = 스칼프 부스터 500ml (2026-12-14 스칼프 부스터로 통일) */
const ALIAS = {TOCO_BRN:'TOCO_LIQ', HAIR_T:'SCALP_B'};
const canon = c => ALIAS[c] || c;
const cartons = (sku, n) => { const p = PACK[sku]; if(!p || n==null || isNaN(n) || n<0) return ''; return Math.floor(n/p)+'카톤 + '+fmt(n - Math.floor(n/p)*p); };
/* 재고 조사표의 제품명 → 품목 (위에서부터 먼저 맞는 것) */
const NAMEKEY = [[/블랙/,'EXO_BLACK'],[/마스크/,'LIQMASK'],[/겔.*150|150.*겔/,'GEL150'],[/겔/,'GEL500'],[/토닉/,'SCALP_B'],[/샴푸/,'SCALP_S'],
  [/부스터\s*500|스칼프\s*부스터/,'SCALP_B'],[/마이크로\s*젝션/,'MJ'],[/에어\s*(건|스프레이)/,'AIR'],[/어댑터|아답터/,'ADAPTER'],
  [/거치대.*6/,'STAND6'],[/거치대/,'STAND3'],[/커런트/,'DERMA'],[/퍼밍/,'FIRM'],[/카밍|크레이/,'CALM'],
  [/피디로엔/,'PDRN'],[/토코/,'TOCO_LIQ'],[/칼리/,'CALCI'],[/엑소토카인/,'EXO_BLUE']];
/* 재고 금액 단가 = 발송 데이터의 실제 결제 단가. 할인 행사를 뺀 정상 납품 주문 가운데 4개(3+1) 이상 묶음에서 가장 많이 결제된 값.
   스킨부스터는 교차선택이라 한 주문에 담긴 박스를 모두 더해 4박스 이상이면 묶음으로 본다(각 1박스씩 6종 = 묶음 할인).
   판매가가 바뀔 수 있으므로 최근 120일 묶음 주문을 먼저 보고, 없으면 1년으로 넓힌다.
   묶음 주문이 없는 제품(디바이스 등)은 정상 주문 전체에서 고른다. 화면에서 직접 넣은 값(private/inventory.price)이 있으면 그것을 쓴다.
   이 저장소는 공개이므로 납품 단가를 코드에 숫자로 적지 않는다 */
const EVENT = /이벤트|추석|프로모션|특가|오픈|출시|세미나|테스트|데모|로하나|(4[5-9]|[5-9]\d)\s*%/;
let AUTOP = {};
const priceOf = sku => INV.price[sku] ? {n:INV.price[sku].n, k:'man'} : (AUTOP[sku] || null);
function autoPrices(L, from, recent){
  const by = {}, SB = c => BOX.has(c) && c!=='MJ', ord = {};
  for(const l of L) if(l.no && !l.u.svc && l.amt>0) l.u.items.forEach(it=>{ if(SB(it.sku)) ord[l.no] = (ord[l.no]||0)+it.n; });
  for(const l of L){
    if(!(l.amt>0) || l.u.svc || l.u.manual || l.u.items.length!==1 || (l.dt && l.dt.ymd<from) || EVENT.test(l.text+' '+l.opt)) continue;
    const it = l.u.items[0]; (by[it.sku] = by[it.sku]||[]).push({p:Math.round(l.amt/it.n), n:Math.max(it.n, SB(it.sku) ? ord[l.no]||0 : 0), d:l.dt ? l.dt.ymd : '9999'});
  }
  const out = {};
  for(const sku in by){
    const yr = by[sku].filter(x=>x.n>=4), rc = yr.filter(x=>x.d>=recent), big = rc.length ? rc : yr, a = big.length ? big : by[sku], cnt = {};
    a.forEach(x=>{ cnt[x.p] = (cnt[x.p]||0)+1; });
    const ps = Object.keys(cnt).map(Number), near = p => ps.filter(q=>Math.abs(q-p)<=p*0.01).reduce((t,q)=>t+cnt[q],0);   // 쿠폰 몇백 원 차이는 같은 가격으로 본다
    ps.sort((x,y)=> near(y)-near(x) || cnt[y]-cnt[x] || y-x);
    out[sku] = {n:ps[0], k:'auto', c:near(ps[0]), tot:a.length, big:!!big.length};
  }
  return out;
}
const IGNORE = new Set(['BASE','BANNER','SEMINAR']);   // 재고와 무관 (택배비·홍보물·세미나 결제)

let R = null;                 // product_rules.js 에서 꺼낸 함수·표
let INV = {base:{}, low:{}, price:{}, moves:[]};
let loaded = false, loading = null;
let EDIT = false, PEDIT = false, OPEN = null, CALC = null, PASTE = false, FILL = null;
let ROWCACHE = null, ROWSRC = null;

const $ = id => document.getElementById(id);
const E = v => String(v==null?'':v).replace(/[&<>"']/g, c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const say = m => { if(typeof toast==='function') toast(m); };
const pad = n => String(n).padStart(2,'0');
const ymdOf = d => d.getFullYear()+'-'+pad(d.getMonth()+1)+'-'+pad(d.getDate());
const fmt = n => { if(n==null || isNaN(n)) return '–'; const r = Math.round(n*10)/10; return r.toLocaleString('ko-KR'); };
const stamp = ts => { const d = new Date(ts); return ymdOf(d).slice(2).replace(/-/g,'.')+' '+pad(d.getHours())+':'+pad(d.getMinutes()); };
const db = () => fdb.collection(DOC[0]).doc(DOC[1]);

/* ---------- 제품 분류 규칙 (발송 명세서와 같은 파일) ---------- */
async function loadRules(){
  if(R) return R;
  const txt = await fetch('shared/product_rules.js?t='+Date.now(), {cache:'no-store'}).then(r=>{ if(!r.ok) throw new Error('제품 규칙 파일을 읽지 못했습니다'); return r.text(); });
  R = new Function(txt + '\n;return {productsOfSku, SKU_NAME, SKU_COLOR,'
    + 'SERVICE_GROUPS:(typeof SERVICE_GROUPS!=="undefined"?SERVICE_GROUPS:null),'
    + 'skuLabel:(typeof skuLabel!=="undefined"?skuLabel:null),'
    + 'promoCase:(typeof promoCase!=="undefined"?promoCase:null),'
    + 'fix:(typeof fixProductTypos!=="undefined"?fixProductTypos:null)};')();
  R.groups = (R.SERVICE_GROUPS || GROUPS_FALLBACK).map(g=>({title:g.title, skus:g.skus.filter(c=>!ALIAS[c])}));
  R.label = c => c==='SCALP_B' ? '스칼프 부스터 500ml' : (R.skuLabel ? R.skuLabel(c) : (R.SKU_NAME[c]||c));
  R.fix = R.fix || (s=>String(s==null?'':s));
  R.skus = R.groups.flatMap(g=>g.skus);
  R.set = new Set(R.skus);
  R.byName = {};
  for(const c in R.SKU_NAME) R.byName[R.SKU_NAME[c].replace(/\s/g,'')] = canon(c);
  return R;
}

/* ---------- 주문 한 줄 → 실제로 나가는 제품 수량 ----------
   돌려주는 값: {svc, items:[{sku,n}], manual:'사유'|'', guess:bool}
   묶음 표기를 실물 수량으로 바꾼다: "(3+1)4박스"=4박스, "3+3 (6박스)"=6박스, "토코포르테 3+3"=6박스,
   "18병-1박스"=18병, "1박스(18개)"=18병, "20개 세트"=20개, "2 vial"=칼리파우더 0.2박스(10 vial = 1박스) */
function unitsOf(opt, nm, qty){
  const o = R.fix(opt), p = R.fix(nm), q = Number(qty)||1;
  const svc = /^\s*\[서비스\]/.test(p) || /[:：]\s*서비스\s*$/.test(o.trim());
  if(svc){
    const name = p.replace(/^\s*\[서비스\]\s*/,'').trim();
    let sku = R.byName[name.replace(/\s/g,'')];
    if(!sku){ const cs = R.productsOfSku(o, name).map(canon).filter(c=>R.set.has(c)); sku = cs[0]; }
    if(!sku) return {svc, items:[], manual:'서비스 제품을 알아보지 못함', guess:false};
    return {svc, items:[{sku, n:q}], manual:'', guess:false};
  }
  const pc = R.promoCase && R.promoCase(o, p);             // 마이크로젝션 프로모션 CASE 1~4 — 구성표(product_rules.js PROMO_CASES)대로 차감
  if(pc) return {svc, items:Object.keys(pc.items).map(k=>({sku:canon(k), n:(k==='MJ' ? pc.items[k]/MJ_BOX : pc.items[k])*q})).filter(x=>R.set.has(x.sku)), manual:'', guess:false};   // 구성표의 마이크로젝션은 낱개 → 재고 단위(박스)로
  /* 새 결제창(2026-12-16~) "[전문점 프로모션] 샴푸-토닉-에센스겔 60%" — 수량 1 = 1박스. 결제액이 18병(150ml 는 15개) 가격이다 */
  const sel = /샴푸/.test(p) && /토닉|겔/.test(p) && o.match(/제품\s*선택\s*[:：]\s*([^/]+)/);
  if(sel){ const k = NAMEKEY.find(x=>x[0].test(sel[1])); if(k && SALEBOX[k[1]]) return {svc, items:[{sku:k[1], n:SALEBOX[k[1]]*q}], manual:'', guess:false}; }
  if(/마이크로\s*커런트\s*[:：]\s*디바이스/.test(o)) return {svc, items:[{sku:'DERMA', n:q}], manual:'', guess:false};            // "디바이스 | 마이크로커런트: 디바이스"
  if(/에어\s*스프레이[^:：]*[:：]\s*더블\s*(아답터|어댑터)/.test(o)) return {svc, items:[{sku:'ADAPTER', n:q}], manual:'', guess:false};   // 에어스프레이 옵션에서 어댑터만 고른 것
  const cs = [...new Set(R.productsOfSku(o, p).map(canon))];
  const po = o.split(/\s\/\s/).filter(x=>!/샵|인스타|성함|파트너/.test(x.split(/[:：]/)[0])).join(' / ');
  const man = cs.find(c=>MANUAL[c]);
  if(man) return {svc, items:[], manual:(man==='EDU' && /여름/.test(p)) ? MANUAL.SUMMER_SET : MANUAL[man], guess:false};
  if(/데모|test\s*kit|테스트/i.test(p+' '+po)) return {svc, items:[], manual:'데모·테스트 구성', guess:false};
  const stock = cs.filter(c=>R.set.has(c));
  if(!stock.length) return {svc, items:[], manual:'', guess:false};          // 택배비·홍보물 등 재고와 무관

  let guess = false, manual = '';
  const sum = t => { const m = t.match(/(\d+)\s*\+\s*(\d+)/); return m ? (+m[1])+(+m[2]) : 0; };
  const boxN = () => {
    const four = po.match(/[:：]\s*(\d+)\s*박스/);        // "마이크로젝션 (5개/1박스): 4박스 25% 할인구성" — 제품명 속 '1박스'가 아니라 고른 값
    if(four) return +four[1];
    const m = po.match(/(\d+)\s*박스/) || (!po && p.match(/(\d+)\s*박스/));
    if(m) return +m[1];
    const s = sum(po) || sum(p);
    if(s) return s;
    if(/프로모션|구성|세트/.test(p) && !/교차선택|전문점 프로모션/.test(p)) guess = true;   // 묶음인데 수량 표기가 없음 → 1로 두고 '추정' 표시
    return 1;
  };
  const pieceN = () => {
    const ms = [...(po||p).matchAll(/(\d+)\s*(병|개)(?!월)/g)].map(m=>+m[1]);
    if(ms.length) return Math.max(...ms);
    const s = sum(po);
    return s || 1;
  };
  const items = [];
  const sbs = stock.filter(c=>BOX.has(c) && c!=='MJ');
  for(const c of stock){
    let n;
    if(c==='MJ') n = (stock.length===1 ? boxN() : 1);
    else if(c==='CALCI' && /(\d+)\s*vial/i.test(po) && !/\d+\s*박스/.test(po)) n = (+po.match(/(\d+)\s*vial/i)[1])/10;
    else if(BOX.has(c)){
      if(sbs.length>1){                                   // 예: "구성 옵션: 엑소3+피디3"
        const key = {EXO_BLUE:'엑소', PDRN:'피디', TOCO_LIQ:'토코'}[c];
        const m = key && po.match(new RegExp(key+'[^\\d/+]*?(\\d+)'));
        if(m) n = +m[1]; else { n = 1; guess = true; }
      } else n = boxN();
    }
    else if(BOTTLE.has(c) || c==='FIRM' || c==='CALM') n = (stock.length>1 ? 1 : pieceN());
    else n = 1;                                           // 디바이스·거치대·어댑터
    items.push({sku:c, n:n*q});
  }
  if(stock.includes('DERMA')){                            // 더마커런트 세트 안의 스킨부스터 N박스 — 어떤 제품인지 적혀 있지 않다
    const dm = o.match(/스킨부스터\)?\s*[:：]\s*([^/]*?(\d+)\s*박스)/);
    if(dm) manual = '더마커런트 세트의 스킨부스터 '+dm[1].trim();
  }
  if(stock.includes('AIR') && /어댑터|아답터/.test(po) && !stock.includes('ADAPTER')){
    if(/\+/.test(po.split(/[:：]/)[0])) items.push({sku:'ADAPTER', n:q}); else guess = true;
  }
  return {svc, items, manual, guess};
}

/* ---------- 발송 데이터 → 출고 줄 목록 (한 번만 계산) ---------- */
function shipDate(v){
  if(v==null || String(v).trim()==='' || /미발송/.test(String(v))) return null;
  let d, hasTime;
  if(v instanceof Date){ d = v; hasTime = (d.getHours()+d.getMinutes()+d.getSeconds())>0; }
  else if(typeof v==='number'){ d = new Date(Math.round((v-25569)*86400000) + new Date().getTimezoneOffset()*60000); hasTime = (v%1)>0; }
  else { const s = String(v).trim(); d = new Date(s.replace(/\./g,'-').replace(' ','T')); hasTime = /\d{1,2}:\d{2}/.test(s); }
  if(!(d instanceof Date) || isNaN(d)) return null;
  return {ymd: ymdOf(d), ts: hasTime ? d.getTime() : null};
}
function lines(){
  const rows = window.__rows || [];
  if(ROWSRC===rows && ROWCACHE) return ROWCACHE;
  const out = [];
  for(const r of rows){
    const u = unitsOf(r['옵션정보'], r['상품명'], r['수량']);
    if(!u.items.length && !u.manual) continue;
    out.push({dt: shipDate(r['발송일']), u, no: String(r['주문번호']||''),
      shop: String(r['대표샵명']||r['수취인명']||'').trim(),
      text: String(r['상품명']||'').trim(), opt: String(r['옵션정보']||'').trim(), qty: Number(r['수량'])||1,
      amt: Number(String(r['최종 상품별 총 주문금액']==null?'':r['최종 상품별 총 주문금액']).replace(/,/g,''))||0});
  }
  ROWSRC = rows; ROWCACHE = out;
  return out;
}
const isAfter = (dt, b) => !!b && ((dt.ts!=null && b.ts) ? dt.ts > b.ts : dt.ymd > b.date);
const moveAfter = (m, b) => !!b && (m.date > b.date || (m.date===b.date && (m.ts||0) > (b.ts||0)));

function calc(){
  const L = lines(), today = new Date(), d30 = ymdOf(new Date(today.getTime()-30*86400000));
  AUTOP = autoPrices(L, ymdOf(new Date(today.getTime()-365*86400000)), ymdOf(new Date(today.getTime()-120*86400000)));
  const S = {};
  R.skus.forEach(c=>{ S[c] = {sku:c, base:INV.base[c]||null, low:INV.low[c], inn:0, ord:0, svc:0, pend:0, out30:0, log:[]}; });
  const manual = [];
  let firstBase = null;
  Object.values(INV.base).forEach(b=>{ if(b && (!firstBase || b.date < firstBase)) firstBase = b.date; });
  const manFrom = firstBase || d30;
  for(const l of L){
    for(const it of l.u.items){
      const s = S[it.sku]; if(!s) continue;
      if(!l.dt){ s.pend += it.n; s.log.push({k:'pend', l, n:it.n}); continue; }
      if(l.dt.ymd >= d30) s.out30 += it.n;
      if(isAfter(l.dt, s.base)){ if(l.u.svc) s.svc += it.n; else s.ord += it.n; s.log.push({k:l.u.svc?'svc':'ord', l, n:it.n}); }
      else if(!s.base && l.dt.ymd >= d30) s.log.push({k:l.u.svc?'svc':'ord', l, n:it.n, pre:true});
    }
    if(l.u.manual && (!l.dt || l.dt.ymd >= manFrom)) manual.push(l);
  }
  for(const m of INV.moves){
    const s = S[m.sku]; if(!s || m.type==='count') continue;
    if(moveAfter(m, s.base)) s.inn += m.n;
  }
  let lowN = 0, outN = 0, noBase = 0, pendAll = 0;
  R.skus.forEach(c=>{
    const s = S[c];
    s.cur = s.base ? s.base.n + s.inn - s.ord - s.svc : null;
    s.avail = s.cur==null ? null : s.cur - s.pend;
    s.days = (s.avail!=null && s.out30>0) ? Math.floor(Math.max(0,s.avail) / (s.out30/30)) : null;
    s.st = s.cur==null ? 'none' : s.avail<=0 ? 'out' : (s.low!=null && s.avail<=s.low) ? 'low' : 'ok';
    if(s.st==='none') noBase++; if(s.st==='out') outN++; if(s.st==='low') lowN++;
    pendAll += s.pend;
    s.log.sort((a,b)=> (a.l.dt?a.l.dt.ymd:'9999') < (b.l.dt?b.l.dt.ymd:'9999') ? 1 : -1);
  });
  CALC = {S, manual, lowN, outN, noBase, pendAll, manFrom};
  return CALC;
}

/* ---------- 화면 ---------- */
const CSS = `
.stkpage{flex:1 1 auto;min-height:0;flex-direction:column;overflow-y:auto;-webkit-overflow-scrolling:touch;background:var(--neu-page,#fff)}
.stk-wrap{width:100%;max-width:1240px;margin:0 auto;padding:22px 20px 70px;box-sizing:border-box;color:#2A2E36}
.stk-head{display:flex;flex-wrap:wrap;align-items:flex-end;gap:12px 18px;margin-bottom:18px}
.stk-head h2{margin:0;font-size:22px;font-weight:900;letter-spacing:-.02em;display:flex;flex-direction:column;gap:3px}
.stk-head h2 small{font-size:11px;font-weight:700;letter-spacing:.08em;color:var(--neu-blue,#2F80ED)}
.stk-head .src{font-size:12px;color:#7A828E;line-height:1.5}
.stk-acts{margin-left:auto;display:flex;flex-wrap:wrap;gap:8px}
.stk-btn{font-family:inherit;font-size:13px;font-weight:800;border:0;border-radius:13px;padding:10px 16px;cursor:pointer;color:#2A2E36;background:var(--neu-card,#F1F3F6);box-shadow:var(--neu-out-sm,0 2px 6px rgba(0,0,0,.15));white-space:nowrap}
.stk-btn:active{box-shadow:var(--neu-in-sm,inset 0 2px 4px rgba(0,0,0,.2))}
.stk-btn.k{color:#fff;background:var(--neu-grad,linear-gradient(135deg,#2F80ED,#5EA8FF))}
.stk-btn.sm{padding:6px 10px;font-size:12px;border-radius:10px}
.stk-cards{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:16px;margin-bottom:20px}
.stk-card{background:var(--neu-card,#F1F3F6);box-shadow:var(--neu-out-sm);border-radius:20px;padding:15px 18px;min-width:0}
.stk-card small{display:block;font-size:11.5px;font-weight:700;color:#7A828E;margin-bottom:5px}
.stk-card b{font-size:25px;font-weight:900;letter-spacing:-.02em;font-variant-numeric:tabular-nums}
.stk-card b i{font-style:normal;font-size:13px;font-weight:700;color:#7A828E;margin-left:3px}
.stk-card.warn b{color:#D9480F}.stk-card.bad b{color:#E03131}
.stk-panel{background:var(--neu-card,#F1F3F6);box-shadow:var(--neu-out,0 4px 14px rgba(0,0,0,.12));border-radius:24px;padding:18px 18px 12px;margin-bottom:22px}
.stk-panel h3{margin:0 0 4px;font-size:16px;font-weight:900;letter-spacing:-.02em}
.stk-panel .hint{font-size:12px;color:#7A828E;line-height:1.55;margin:0 0 12px}
.stk-bar{display:flex;flex-wrap:wrap;align-items:center;gap:10px;background:var(--neu-card-in,#E4E7EB);box-shadow:var(--neu-in-sm);border-radius:16px;padding:12px 14px;margin-bottom:14px;font-size:13px;font-weight:700}
.stk-bar label{display:flex;align-items:center;gap:6px;font-size:12px;color:#5A626E}
.stk-in{font-family:inherit;font-size:13px;font-weight:700;border:0;border-radius:10px;padding:7px 9px;background:#fff;box-shadow:inset 2px 2px 5px rgba(160,168,180,.5);color:#2A2E36;outline:none;min-width:0;box-sizing:border-box}
.stk-in:focus{box-shadow:inset 2px 2px 5px rgba(160,168,180,.5),0 0 0 2px var(--neu-blue,#2F80ED)}
.stk-in.num{width:78px;text-align:right;font-variant-numeric:tabular-nums}
.stk-in.ct{width:52px}.stk-in.lo{width:60px}
.stk-ctn{display:inline-flex;align-items:center;gap:4px;font-size:11px;font-weight:700;color:#7A828E}
.stk-paste{background:var(--neu-card-in,#E4E7EB);box-shadow:var(--neu-in-sm);border-radius:16px;padding:12px 14px;margin:-4px 0 14px}
.stk-paste textarea{display:block;width:100%;height:150px;resize:vertical;font-family:inherit;font-size:12px;font-weight:500;line-height:1.5;white-space:pre;margin:8px 0}
.stk-paste p{margin:0;font-size:12px;color:#5A626E;line-height:1.55}
.stk-scroll{overflow-x:auto;-webkit-overflow-scrolling:touch}
.stk-t{width:100%;border-collapse:collapse;font-size:13px;min-width:860px}
.stk-t th{font-size:11px;font-weight:700;color:#7A828E;text-align:right;padding:6px 8px;white-space:nowrap;border-bottom:1px solid rgba(160,168,180,.35)}
.stk-t th:first-child,.stk-t td:first-child{text-align:left}
.stk-t td{padding:9px 8px;text-align:right;font-variant-numeric:tabular-nums;border-bottom:1px solid rgba(160,168,180,.22);white-space:nowrap}
.stk-t tr.g td{font-size:11px;font-weight:800;letter-spacing:.06em;color:var(--neu-blue,#2F80ED);padding:14px 8px 5px;border-bottom:0;text-align:left}
.stk-t tr.r{cursor:pointer}.stk-t tr.r:hover td{background:rgba(255,255,255,.55)}
.stk-t tr.r.on td{background:rgba(255,255,255,.8)}
.stk-nm{display:flex;align-items:center;gap:8px;font-weight:800}
.stk-nm i{width:9px;height:9px;border-radius:50%;background:var(--c,#999);flex:none}
.stk-nm small{font-weight:600;color:#9AA1AB;font-size:11px}
.stk-lot{display:block;margin:3px 0 0 17px;font-size:11.5px;font-weight:600;color:#7A828E}.stk-lot b{font-weight:800;color:#2A2E36}
.stk-t td.cur{font-size:15px;font-weight:900}
.stk-t td.av{font-size:15px;font-weight:900;color:var(--neu-blue,#2F80ED)}
.stk-t td .sub{display:block;font-size:10.5px;font-weight:600;color:#9AA1AB}
.stk-t td.neg{color:#C2410C}.stk-t td.pos{color:#2B8A3E}.stk-t td.dim{color:#B4BAC3}
.stk-pill{display:inline-block;font-size:11px;font-weight:800;color:#fff;border-radius:9px;padding:3px 8px}
.stk-pill.ok{background:#2E8B57}.stk-pill.low{background:#D2691E}.stk-pill.out{background:#E03131}.stk-pill.none{background:#9AA3AD}
.stk-det td{background:rgba(255,255,255,.8);text-align:left!important;white-space:normal!important;padding:4px 12px 14px!important}
.stk-det h4{margin:10px 0 6px;font-size:12.5px;font-weight:800}
.stk-lg{width:100%;border-collapse:collapse;font-size:12px}
.stk-lg td{padding:4px 6px;border-bottom:1px dashed rgba(160,168,180,.35);text-align:left;white-space:normal;vertical-align:top}
.stk-lg td.n{text-align:right;white-space:nowrap;font-weight:800;font-variant-numeric:tabular-nums}
.stk-lg td.d{white-space:nowrap;color:#5A626E}
.stk-tag{display:inline-block;font-size:10.5px;font-weight:800;border-radius:7px;padding:1px 6px;color:#fff;margin-right:4px}
.stk-tag.ord{background:#2F6BE0}.stk-tag.svc{background:#12B886}.stk-tag.pend{background:#B7791F}.stk-tag.in{background:#2E8B57}.stk-tag.adj{background:#6B7280}.stk-tag.count{background:#1F3F7A}.stk-tag.gs{background:#D2691E}
.stk-x{font-family:inherit;border:0;background:none;color:#B4BAC3;cursor:pointer;font-size:13px;padding:0 4px}.stk-x:hover{color:#E03131}
.stk-vh{display:flex;align-items:center;justify-content:space-between;gap:10px}.stk-vh span{display:flex;align-items:center;gap:8px}.stk-vh em{font-style:normal;font-size:11.5px;color:#7A828E}
.stk-vt{display:grid;grid-template-columns:2fr 1fr 1fr 1fr;gap:14px;background:var(--neu-card-in,#E4E7EB);box-shadow:var(--neu-in-sm);border-radius:16px;padding:14px 18px;margin-bottom:12px}
.stk-vt small{display:block;font-size:11.5px;font-weight:700;color:#5A626E;margin-bottom:4px}
.stk-vt b{display:block;font-size:16px;font-weight:900;letter-spacing:-.02em;font-variant-numeric:tabular-nums}
.stk-vt .t b{font-size:25px;color:var(--neu-blue,#2F80ED)}.stk-vt .t span{font-size:12px;color:#5A626E;font-variant-numeric:tabular-nums}
.stk-vw{margin:0 0 8px;font-size:12.5px;font-weight:700;color:#B4540A;line-height:1.5}.stk-vw.dim{font-weight:500;color:#7A828E}
.stk-t.stk-v{min-width:620px}.stk-v tfoot td{font-weight:900;border-bottom:0;padding-top:12px}.stk-in.num.pr{width:108px}
.stk-pk{font-size:11px;font-weight:800;border-radius:8px;padding:3px 8px;color:#1F4E96;background:#DCE9FB}
.stk-empty{font-size:12.5px;color:#9AA1AB;padding:8px 2px}
.stk-more{font-size:11.5px;color:#9AA1AB;padding:6px 2px}
@media(max-width:760px){.stk-cards{grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}.stk-wrap{padding:16px 12px 60px}.stk-acts{margin-left:0}.stk-vt{grid-template-columns:repeat(3,minmax(0,1fr));gap:12px;padding:12px 14px}.stk-vt .t{grid-column:1/-1}.stk-vt b{font-size:13px}.stk-vt .t b{font-size:22px}.stk-card b{font-size:21px}}
`;

function mount(){
  if($('stk-style')) return;
  const st = document.createElement('style'); st.id = 'stk-style'; st.textContent = CSS; document.head.appendChild(st);
  const pg = $('page-stock');
  pg.addEventListener('click', onClick);
  pg.addEventListener('input', e=>{ const i = e.target.closest('[data-ct],[data-n]'); if(i) showTotal(i.dataset.ct || i.dataset.n); });
  pg.addEventListener('keydown', e=>{ if(e.key==='Enter' && e.target.closest('#stk-move')){ e.preventDefault(); addMove(); } });
}

/* 카톤 수 + 낱개 → 합계 표시 */
function showTotal(sku){
  const el = document.querySelector('#page-stock [data-tot="'+sku+'"]'); if(!el) return;
  const q = s => document.querySelector('#page-stock ['+s+'="'+sku+'"]');
  const ct = num((q('data-ct')||{}).value), n = num((q('data-n')||{}).value);
  el.textContent = (ct===null && n===null) ? '카톤당 '+PACK[sku] : (isNaN(ct)||isNaN(n)) ? '숫자 확인' : '= '+fmt((ct||0)*PACK[sku]+(n||0))+unitOf(sku);
}
/* 재고 조사표(엑셀·문서에서 복사한 글자)를 읽어 품목별 수량으로 — {v:{SKU:{ct,n}}, date, found, miss} */
function parseSheet(txt){
  const v = {}, miss = []; let date = '';
  const dm = String(txt).match(/(20\d{2})\s*[년.\-\/]\s*(\d{1,2})\s*[월.\-\/]\s*(\d{1,2})/);
  if(dm) date = dm[1]+'-'+pad(+dm[2])+'-'+pad(+dm[3]);
  for(const raw of String(txt).split(/\r?\n/)){
    const line = raw.trim(); if(!line || /합계|요약|전체/.test(line)) continue;
    const cells = line.split(/\t|\s{2,}|\|/).map(x=>x.trim()).filter(x=>x!=='');
    const ni = cells.findIndex(x=>/[가-힣A-Za-z]{2,}/.test(x) && !/^(없음|EA|개|박스|병)$/i.test(x)); if(ni<0) continue;
    const name = cells[ni], key = NAMEKEY.find(k=>k[0].test(name));
    const nums = cells.slice(ni+1).map(x=>{ const t = x.replace(/,/g,'').replace(/\s*(EA|개|박스|병)$/i,''); return /^\d+(\.\d+)?$/.test(t) ? Number(t) : null; });
    const only = nums.filter(x=>x!==null); if(!only.length) continue;       // 수량이 없는 줄(제목·설명)
    if(!key){ miss.push(name); continue; }
    const sku = key[1]; if(v[sku] || !R.set.has(sku)) continue;
    const total = only[only.length-1], p = PACK[sku];
    if(!p){ v[sku] = {n:String(total)}; continue; }
    let ct = Math.floor(total/p), lo = total - ct*p;
    if(nums.length>=4 && nums[nums.length-3]!==null && nums[nums.length-2]!==null && nums[nums.length-3]*p + nums[nums.length-2] === total){ ct = nums[nums.length-3]; lo = nums[nums.length-2]; }
    v[sku] = {ct:String(ct), n:String(lo)};
  }
  return {v, date, found:Object.keys(v).length, miss};
}
function fillFromPaste(){
  const r = parseSheet(($('stk-paste')||{}).value||'');
  if(!r.found){ say('표에서 제품 수량을 찾지 못했습니다'); return; }
  const keep = collectEdit();
  for(const k in r.v) keep.v[k] = Object.assign(keep.v[k]||{}, r.v[k]);
  if(r.date && r.date <= ymdOf(new Date()) && String(keep.when||'').slice(0,10) !== r.date) keep.when = r.date+'T18:00';
  FILL = keep; PASTE = false; render();
  say('✓ '+r.found+'품목을 채웠습니다 — 확인 후 저장을 눌러 주세요'+(r.miss.length?' (못 알아본 줄 '+r.miss.length+'개)':''));
}

function nowLocal(){ const d = new Date(); return ymdOf(d)+'T'+pad(d.getHours())+':'+pad(d.getMinutes()); }

function render(){
  const pg = $('page-stock'); if(!pg) return;
  if(!R || !loaded){ pg.innerHTML = '<div class="stk-wrap"><div class="stk-empty">재고 데이터를 불러오는 중…</div></div>'; return; }
  const keep = FILL || (EDIT ? collectEdit() : null); FILL = null;
  const pkeep = PEDIT ? collectPrice() : null;
  const c = calc(), rowsN = (window.__rows||[]).length;
  let h = `<div class="stk-wrap">
  <div class="stk-head">
    <h2><small>DR.BAE · 본사 전용</small>재고 관리</h2>
    <div class="src">출고 원천: 발송 명세서 데이터 ${rowsN.toLocaleString('ko-KR')}행 (주문 발송 + 서비스·추가발송)<br>포장 PC가 하루 두 번(12:10·18:00) 게시한 뒤 새로고침하면 반영됩니다.</div>
    <div class="stk-acts">
      ${EDIT ? '' : '<button class="stk-btn k" data-a="edit">✎ 재고 실사 입력</button>'}
      <button class="stk-btn" data-a="csv">⬇ CSV 내려받기</button>
    </div>
  </div>
  <div class="stk-cards">
    <div class="stk-card ${c.outN?'bad':''}"><small>품절·가용 0 이하</small><b>${c.outN}<i>품목</i></b></div>
    <div class="stk-card ${c.lowN?'warn':''}"><small>안전재고 이하</small><b>${c.lowN}<i>품목</i></b></div>
    <div class="stk-card"><small>미발송 접수분 (나갈 예정)</small><b>${fmt(c.pendAll)}<i>개</i></b></div>
    <div class="stk-card ${c.manual.length?'warn':''}"><small>직접 확인할 발송 (세트·데모)</small><b>${c.manual.length}<i>건</i></b></div>
  </div>`;

  h += `<div class="stk-panel"><h3>제품별 재고</h3>
  <p class="hint">현재고 = 실사 재고 + 입고 − 주문 출고 − 서비스 출고 (실사 시각 이후 발송분만). 가용 재고 = 현재고 − 미발송 접수분. 제품 줄을 누르면 차감 내역이 펼쳐집니다. 스킨부스터 생산일은 사용기한에서 3년을 역산한 날짜입니다.${c.noBase?` <b style="color:#D2691E">실사 재고를 아직 넣지 않은 품목 ${c.noBase}개</b> — 「재고 실사 입력」으로 지금 창고 수량을 넣어 주세요.`:''}</p>`;
  if(EDIT) h += `<div class="stk-bar">
      <span>재고 실사 입력</span>
      <label>실사 시각 <input type="datetime-local" class="stk-in" id="stk-when" value="${E(keep&&keep.when||nowLocal())}"></label>
      <span style="font-weight:600;color:#7A828E;font-size:12px">센 수량만 넣으면 됩니다. 빈칸은 그대로 둡니다. 이 시각 이후 발송분부터 차감됩니다.</span>
      <span style="margin-left:auto;display:flex;gap:8px"><button class="stk-btn sm" data-a="paste">▤ 재고표 붙여넣기</button><button class="stk-btn sm" data-a="cancel">취소</button><button class="stk-btn sm k" data-a="save">저장</button></span>
    </div>` + (PASTE ? `<div class="stk-paste"><p>재고 조사표를 통째로 복사해 붙여 넣으면 제품명과 수량(카톤 수·낱개·총 재고)을 읽어 아래 칸을 채웁니다. '기준일'이 적혀 있으면 실사 시각도 그 날짜로 맞춥니다. 저장 전에 화면에서 확인할 수 있습니다.</p>
      <textarea class="stk-in" id="stk-paste" placeholder="No.	제품명	카톤당 입수량	카톤 박스	별도 EA	총 재고"></textarea>
      <button class="stk-btn sm k" data-a="fill">칸 채우기</button></div>` : '');
  h += `<div class="stk-scroll"><table class="stk-t"><thead><tr>
    <th>제품</th><th>실사 재고</th><th>입고·조정</th><th>주문 출고</th><th>서비스 출고</th><th>현재고</th><th>미발송 접수</th><th>가용 재고</th><th>안전재고</th><th>최근 30일 출고</th><th>상태</th></tr></thead><tbody>`;
  for(const g of R.groups){
    h += `<tr class="g"><td colspan="11">${E(g.title)}</td></tr>`;
    for(const sku of g.skus){
      const s = c.S[sku], u = unitOf(sku), b = s.base;
      const kv = keep && keep.v[sku] || {};
      const pk = PACK[sku];
      const baseCell = EDIT
        ? (pk ? `<span class="stk-ctn"><input class="stk-in num ct" inputmode="numeric" data-ct="${sku}" placeholder="카톤" value="${E(kv.ct||'')}">카톤 +<input class="stk-in num lo" inputmode="decimal" data-n="${sku}" placeholder="낱개" value="${E(kv.n||'')}"></span><span class="sub" data-tot="${sku}">카톤당 ${pk}</span>`
              : `<input class="stk-in num" inputmode="decimal" data-n="${sku}" placeholder="${s.cur==null?'수량':fmt(s.cur)}" value="${E(kv.n||'')}">`)
        : (b ? `${fmt(b.n)}<span class="sub">${stamp(b.ts||Date.parse(b.date))}</span>` : '<span class="stk-pill none">미입력</span>');
      const lowCell = EDIT
        ? `<input class="stk-in num" inputmode="decimal" data-low="${sku}" value="${E(kv.low!=null?kv.low:(s.low!=null?s.low:''))}">`
        : (s.low!=null ? fmt(s.low) : '<span style="color:#B4BAC3">–</span>');
      const stTxt = {ok:'정상', low:'부족', out:'품절', none:'미입력'}[s.st];
      const z = v => v ? '' : ' dim';
      h += `<tr class="r${OPEN===sku?' on':''}" data-sku="${sku}">
        <td><span class="stk-nm"><i style="--c:${E(R.SKU_COLOR[sku]||'#999')}"></i>${E(R.label(sku))}<small>${u}</small></span>${LOT[sku]?`<span class="stk-lot"><b>생산 ${LOT[sku].mfg}</b> · 기한 ${LOT[sku].exp}</span>`:''}</td>
        <td>${baseCell}</td>
        <td class="${s.inn>0?'pos':s.inn<0?'neg':'dim'}">${s.base?(s.inn>0?'+':'')+fmt(s.inn):'–'}</td>
        <td class="neg${z(s.ord)}">${s.base?(s.ord?'−':'')+fmt(s.ord):'–'}</td>
        <td class="neg${z(s.svc)}">${s.base?(s.svc?'−':'')+fmt(s.svc):'–'}</td>
        <td class="cur">${fmt(s.cur)}${pk && s.cur!=null && s.cur>=0 ? `<span class="sub">${cartons(sku, s.cur)}</span>` : ''}</td>
        <td class="neg${z(s.pend)}">${s.pend?'−'+fmt(s.pend):'0'}</td>
        <td class="av">${fmt(s.avail)}</td>
        <td>${lowCell}</td>
        <td>${fmt(s.out30)}${s.days!=null?`<span class="sub">약 ${s.days}일분</span>`:''}</td>
        <td><span class="stk-pill ${s.st}">${stTxt}</span></td></tr>`;
      if(OPEN===sku && !EDIT) h += `<tr class="stk-det"><td colspan="11">${detail(s)}</td></tr>`;
    }
  }
  h += `</tbody></table></div></div>`;

  /* 입고·조정 */
  const opts = R.groups.map(g=>`<optgroup label="${E(g.title)}">`+g.skus.map(k=>`<option value="${k}">${E(R.label(k))} (${unitOf(k)})</option>`).join('')+'</optgroup>').join('');
  const mv = INV.moves.slice().sort((a,b)=>(b.ts||0)-(a.ts||0));
  h += `<div class="stk-panel"><h3>입고 · 조정 등록</h3>
  <p class="hint">제품이 새로 들어오면 여기에 넣습니다. 파손·분실·증정처럼 명세서를 거치지 않고 줄어든 수량은 '조정'에 −로 적습니다.</p>
  <div class="stk-bar" id="stk-move">
    <label>날짜 <input type="date" class="stk-in" id="stk-md" value="${ymdOf(new Date())}"></label>
    <label>구분 <select class="stk-in" id="stk-mt"><option value="in">입고 (+)</option><option value="adj">조정 (±)</option></select></label>
    <label>제품 <select class="stk-in" id="stk-ms">${opts}</select></label>
    <label>수량 <input class="stk-in num" id="stk-mn" inputmode="decimal" placeholder="0"></label>
    <label style="flex:1 1 160px">메모 <input class="stk-in" id="stk-mm" style="flex:1;width:100%" placeholder="예: 12월 2차 생산분"></label>
    <button class="stk-btn sm k" data-a="move">등록</button>
  </div>`;
  h += mv.length ? `<table class="stk-lg">`+mv.slice(0,40).map(m=>{
      const lab = {in:'입고', adj:'조정', count:'실사'}[m.type]||m.type;
      const body = m.type==='count'
        ? `실사 ${fmt(m.n)}${unitOf(m.sku)}${m.prev!=null?` · 계산값 ${fmt(m.prev)} → 차이 ${(m.n-m.prev>0?'+':'')+fmt(m.n-m.prev)}`:' · 첫 입력'}`
        : `${m.n>0?'+':''}${fmt(m.n)}${unitOf(m.sku)}`;
      return `<tr><td class="d">${E(m.date)}</td><td><span class="stk-tag ${m.type}">${lab}</span>${E(R.label(m.sku))}</td><td>${E(m.note||'')}</td><td class="n">${body}</td><td class="n">${m.type==='count'?'':`<button class="stk-x" data-a="del" data-id="${E(m.id)}" title="삭제">✕</button>`}</td></tr>`;
    }).join('')+`</table>`+(mv.length>40?`<div class="stk-more">최근 40건만 표시 (전체 ${mv.length}건)</div>`:'')
    : '<div class="stk-empty">아직 등록한 입고·조정이 없습니다.</div>';
  h += `</div>`;

  /* 직접 확인할 발송 */
  h += `<div class="stk-panel"><h3>직접 확인할 발송 <span style="font-weight:700;color:#7A828E;font-size:12.5px">${c.manual.length}건 · ${E(c.manFrom)} 이후</span></h3>
  <p class="hint">세트·데모·교육 구성 키트처럼 주문 글자에 구성품이 적혀 있지 않은 발송입니다. 자동으로 빼지 않으니, 실제로 나간 제품은 위 '조정'에 −로 넣거나 다음 실사 때 맞춰 주세요.</p>`;
  if(c.manual.length){
    const grp = new Map();
    c.manual.forEach(l=>{ const k = l.u.manual+'|'+l.text; const g = grp.get(k) || {why:l.u.manual, text:l.text, opt:l.opt, n:0, q:0, last:'', pend:0}; g.n++; g.q += l.qty; if(!l.dt) g.pend++; else if(l.dt.ymd>g.last) g.last = l.dt.ymd; grp.set(k,g); });
    h += `<table class="stk-lg">`+[...grp.values()].sort((a,b)=>b.q-a.q).map(g=>
      `<tr><td><span class="stk-tag gs">${E(g.why)}</span>${E(g.text)}</td><td class="d">${g.last?'최근 '+E(g.last):''}${g.pend?' · 미발송 '+g.pend+'건':''}</td><td class="n">${g.n}건 · 수량 ${fmt(g.q)}</td></tr>`).join('')+`</table>`;
  } else h += '<div class="stk-empty">없습니다.</div>';
  h += `</div>` + valuePanel(c, pkeep) + `</div>`;
  pg.innerHTML = h;
  if(EDIT) Object.keys(PACK).forEach(showTotal);
}

/* ---------- 재고 금액 (현재고 × 단가) ---------- */
const won = n => Math.round(n).toLocaleString('ko-KR')+'원';
const eok = n => { if(n<10000) return won(n); const m = Math.round(n/10000), a = Math.floor(m/10000), b = m%10000; return (a ? a.toLocaleString('ko-KR')+'억 ' : '') + (b||!a ? b.toLocaleString('ko-KR')+'만' : '') + '원'; };
function valueOf(c){
  const rows = [], by = []; let total = 0;
  for(const g of R.groups){ const t = {t:g.title, v:0}; by.push(t); for(const sku of g.skus){
    const s = c.S[sku], p = priceOf(sku), q = s.cur==null ? null : Math.max(0, s.cur);
    const v = (q==null || !p) ? null : q*p.n;
    if(v!=null){ total += v; t.v += v; }
    rows.push({sku, g:g.title, q, p, v});
  } }
  return {rows, by, total, noPrice: rows.filter(r=>r.q>0 && !r.p), noStock: rows.filter(r=>r.q==null)};
}
function valuePanel(c, keep){
  const V = valueOf(c), names = a => a.map(r=>E(R.label(r.sku))).join(', ');
  let h = `<div class="stk-panel" id="stk-value"><div class="stk-vh"><h3>재고 금액 (실판매가 기준)</h3>
    ${PEDIT ? '<span><em>빈칸이면 주문 데이터 단가를 씁니다</em><button class="stk-btn sm" data-a="pcancel">취소</button><button class="stk-btn sm k" data-a="psave">저장</button></span>'
            : '<span><button class="stk-btn sm" data-a="pedit">✎ 단가 입력</button></span>'}</div>
  <p class="hint">현재고를 평소 납품가로 모두 팔았을 때의 금액입니다. 단가는 발송 명세서에서 할인 행사를 뺀 4개(3+1) 이상 묶음 주문 중 가장 많이 결제된 가격입니다. 최근 4개월 주문을 먼저 보고, 없으면 1년 안에서 찾습니다. 묶음 주문이 없는 제품은 낱개 결제 가격입니다.</p>
  <div class="stk-vt"><div class="t"><small>재고 금액 합계</small><b>${eok(V.total)}</b><span>${won(V.total)}</span></div>
    ${V.by.map(x=>`<div><small>${E(x.t)}</small><b>${eok(x.v)}</b></div>`).join('')}</div>`;
  if(V.noPrice.length) h += `<p class="stk-vw">단가가 없어 합계에서 빠진 제품: ${names(V.noPrice)}</p>`;
  if(V.noStock.length) h += `<p class="stk-vw dim">재고 미입력으로 빠진 제품: ${names(V.noStock)}</p>`;
  h += `<div class="stk-scroll"><table class="stk-t stk-v"><thead><tr><th>제품</th><th>현재고</th><th>단가</th><th>단가 근거</th><th>재고 금액</th><th>비중</th></tr></thead><tbody>`;
  let last = '';
  for(const r of V.rows){
    if(r.g!==last){ last = r.g; h += `<tr class="g"><td colspan="6">${E(r.g)}</td></tr>`; }
    const kv = keep && keep[r.sku] || {n: INV.price[r.sku] ? INV.price[r.sku].n : ''}, au = AUTOP[r.sku];
    const pct = r.v!=null && V.total ? r.v/V.total*100 : null;
    h += `<tr><td><span class="stk-nm"><i style="--c:${E(R.SKU_COLOR[r.sku]||'#999')}"></i>${E(R.label(r.sku))}</span></td>
      <td class="${r.q==null?'dim':''}">${r.q==null?'미입력':fmt(r.q)+unitOf(r.sku)}</td>
      <td class="${r.p||PEDIT?'':'dim'}">${PEDIT ? `<input class="stk-in num pr" inputmode="numeric" data-pr="${r.sku}" aria-label="${E(R.label(r.sku))} 단가" placeholder="${au?fmt(au.n):'원 / '+unitOf(r.sku)}" value="${E(kv.n)}">` : r.p ? won(r.p.n) : '미입력'}</td>
      <td class="${r.p?'':'dim'}">${!r.p ? '–' : r.p.k==='man' ? '<span class="stk-pk man">직접 입력</span>' : `${r.p.big?'묶음':'낱개'} 주문 ${r.p.tot}건 중 ${r.p.c}건`}</td>
      <td class="${r.v==null?'dim':'cur'}">${r.v==null?'–':won(r.v)}</td>
      <td class="${pct==null?'dim':''}">${pct==null?'–':pct.toFixed(1)+'%'}</td></tr>`;
  }
  return h + `</tbody><tfoot><tr><td colspan="4">합계</td><td class="cur">${won(V.total)}</td><td>${V.total?'100%':'–'}</td></tr></tfoot></table></div></div>`;
}
function collectPrice(){
  const v = {};
  document.querySelectorAll('#page-stock [data-pr]').forEach(i=>{ v[i.dataset.pr] = {n:i.value}; });
  return Object.keys(v).length ? v : null;
}
async function savePrice(){
  const v = collectPrice() || {}, price = {}, FV = firebase.firestore.FieldValue;
  for(const sku of R.skus){
    if(!v[sku]) continue;
    const n = num(v[sku].n), was = INV.price[sku];
    if(n!==null && (isNaN(n) || n<0)){ say(R.label(sku)+' 단가를 확인해 주세요'); return; }
    if(n===null){ if(was) price[sku] = FV.delete(); continue; }
    if(!was || was.n!==n) price[sku] = {n};
  }
  const ks = Object.keys(price);
  if(!ks.length){ PEDIT = false; render(); return; }
  try{
    await db().set({price, updatedAt: ymdOf(new Date())}, {merge:true});
    ks.forEach(k=>{ if(typeof price[k].n==='number') INV.price[k] = price[k]; else delete INV.price[k]; });
    PEDIT = false; render(); say('✓ 단가 '+ks.length+'품목을 저장했습니다');
  }catch(e){ console.error(e); say('저장 실패: '+(e.message||e)); }
}

function detail(s){
  const u = unitOf(s.sku), b = s.base;
  let h = `<h4>${E(R.label(s.sku))} 차감 내역 ${b?`<span style="font-weight:600;color:#7A828E">— 실사 ${stamp(b.ts||Date.parse(b.date))} 이후</span>`:'<span style="font-weight:600;color:#7A828E">— 실사 전이라 최근 30일 출고만 참고로 표시</span>'}</h4>`;
  if(!s.log.length) return h + '<div class="stk-empty">해당 기간에 나간 내역이 없습니다.</div>';
  h += '<table class="stk-lg">' + s.log.slice(0,80).map(x=>{
    const lab = {ord:'주문', svc:'서비스', pend:'미발송'}[x.k];
    const o = x.l.opt.split(/\s\/\s/).filter(t=>!/샵|인스타|성함/.test(t.split(/[:：]/)[0])).join(' / ');
    return `<tr><td class="d">${x.l.dt?E(x.l.dt.ymd):'접수'}</td><td><span class="stk-tag ${x.k}">${lab}</span>${E(x.l.shop)}</td>
      <td>${E(x.l.text)}${o && o!==x.l.text?` <span style="color:#9AA1AB">· ${E(o)}</span>`:''}${x.l.qty>1?` × ${x.l.qty}`:''}${x.l.u.guess?' <span class="stk-tag gs">수량 추정</span>':''}</td>
      <td class="n">−${fmt(x.n)}${u}</td></tr>`; }).join('') + '</table>';
  if(s.log.length>80) h += `<div class="stk-more">최근 80건만 표시 (전체 ${s.log.length}건)</div>`;
  return h;
}

/* ---------- 동작 ---------- */
function collectEdit(){
  const v = {};
  document.querySelectorAll('#page-stock [data-n]').forEach(i=>{ (v[i.dataset.n] = v[i.dataset.n]||{}).n = i.value; });
  document.querySelectorAll('#page-stock [data-ct]').forEach(i=>{ (v[i.dataset.ct] = v[i.dataset.ct]||{}).ct = i.value; });
  document.querySelectorAll('#page-stock [data-low]').forEach(i=>{ (v[i.dataset.low] = v[i.dataset.low]||{}).low = i.value; });
  return {v, when: ($('stk-when')||{}).value};
}
const num = t => { const s = String(t==null?'':t).replace(/,/g,'').trim(); if(s==='') return null; const n = Number(s); return isFinite(n) ? n : NaN; };

async function saveEdit(){
  const {v, when} = collectEdit();
  const d = new Date(when);
  if(!when || isNaN(d)){ say('실사 시각을 확인해 주세요'); return; }
  if(d.getTime() > Date.now()+60000){ say('실사 시각이 미래입니다'); return; }
  const c = CALC || calc(), base = {}, low = {}, logs = [], FV = firebase.firestore.FieldValue;
  const at = ymdOf(new Date())+' '+pad(new Date().getHours())+':'+pad(new Date().getMinutes());
  for(const sku of R.skus){
    const x = v[sku]||{}, lw = num(x.low), ct = PACK[sku] ? num(x.ct) : null, lo = num(x.n);
    if((ct!==null && (isNaN(ct) || ct<0 || ct%1)) ){ say(R.label(sku)+' 카톤 수를 확인해 주세요'); return; }
    const n = (ct===null && lo===null) ? null : (ct||0)*(PACK[sku]||0) + (lo===null ? 0 : lo);
    if(n!==null){
      if(isNaN(n) || n<0){ say(R.label(sku)+' 수량을 확인해 주세요'); return; }
      base[sku] = {n, date: ymdOf(d), ts: d.getTime(), at};
      logs.push({id:'c'+Date.now().toString(36)+sku, type:'count', sku, n, prev: c.S[sku].cur, date: ymdOf(d), ts: Date.now(), note:''});
    }
    if(lw!==null){
      if(isNaN(lw) || lw<0){ say(R.label(sku)+' 안전재고를 확인해 주세요'); return; }
      if(lw !== INV.low[sku]) low[sku] = lw;
    } else if(INV.low[sku]!=null) low[sku] = FV.delete();
  }
  if(!Object.keys(base).length && !Object.keys(low).length){ EDIT = false; render(); return; }
  try{
    const patch = {updatedAt: at};
    if(Object.keys(base).length) patch.base = base;
    if(Object.keys(low).length) patch.low = low;
    if(logs.length) patch.moves = FV.arrayUnion(...logs);
    await db().set(patch, {merge:true});
    Object.assign(INV.base, base);
    for(const k in low){ if(typeof low[k]==='number') INV.low[k] = low[k]; else delete INV.low[k]; }
    INV.moves.push(...logs);
    EDIT = false; render();
    say('✓ 저장했습니다' + (logs.length ? ' — 실사 '+logs.length+'품목' : ''));
  }catch(e){ console.error(e); say('저장 실패: '+(e.message||e)); }
}

async function addMove(){
  const type = $('stk-mt').value, sku = $('stk-ms').value, date = $('stk-md').value, note = $('stk-mm').value.trim();
  let n = num($('stk-mn').value);
  if(n===null || isNaN(n) || n===0){ say('수량을 넣어 주세요'); return; }
  if(type==='in' && n<0){ say('입고는 + 수량입니다. 줄어든 것은 구분을 조정으로 바꿔 주세요'); return; }
  if(!/^\d{4}-\d{2}-\d{2}$/.test(date)){ say('날짜를 확인해 주세요'); return; }
  const m = {id:'m'+Date.now().toString(36)+Math.random().toString(36).slice(2,5), type, sku, n, date, ts: Date.now(), note};
  try{
    await db().set({moves: firebase.firestore.FieldValue.arrayUnion(m), updatedAt: date}, {merge:true});
    INV.moves.push(m); render();
    const b = INV.base[sku];
    say(!b ? '✓ 등록했습니다 (이 제품은 실사 재고를 넣어야 계산됩니다)' : moveAfter(m,b) ? '✓ 등록했습니다' : '✓ 등록했습니다 — 실사일 이전 날짜라 현재고에는 더하지 않습니다');
  }catch(e){ console.error(e); say('등록 실패: '+(e.message||e)); }
}
async function delMove(id){
  const m = INV.moves.find(x=>x.id===id); if(!m) return;
  if(!confirm(`${m.date} ${R.label(m.sku)} ${m.n>0?'+':''}${m.n} 기록을 지울까요?`)) return;
  try{
    await db().set({moves: firebase.firestore.FieldValue.arrayRemove(m)}, {merge:true});
    INV.moves = INV.moves.filter(x=>x.id!==id); render(); say('지웠습니다');
  }catch(e){ console.error(e); say('삭제 실패: '+(e.message||e)); }
}

function downloadCsv(){
  const c = CALC || calc(), q = v => '"'+String(v==null?'':v).replace(/"/g,'""')+'"';
  const rows = [['구분','제품','단위','생산일(역산)','사용기한','실사 재고','실사 시각','입고·조정','주문 출고','서비스 출고','현재고','카톤 환산','카톤당 입수량','미발송 접수','가용 재고','안전재고','최근 30일 출고','상태','단가(원)','단가 근거','재고 금액(원)']];
  for(const g of R.groups) for(const sku of g.skus){ const s = c.S[sku], p = priceOf(sku);
    rows.push([g.title, R.SKU_NAME[sku]||sku, unitOf(sku), LOT[sku]?LOT[sku].mfg:'', LOT[sku]?LOT[sku].exp:'', s.base?s.base.n:'', s.base?s.base.at||s.base.date:'', s.base?s.inn:'', s.base?s.ord:'', s.base?s.svc:'',
      s.cur==null?'':Math.round(s.cur*10)/10, s.cur==null?'':cartons(sku, s.cur), PACK[sku]||'', s.pend, s.avail==null?'':Math.round(s.avail*10)/10, s.low==null?'':s.low, Math.round(s.out30*10)/10, {ok:'정상',low:'부족',out:'품절',none:'미입력'}[s.st],
      p?p.n:'', p?(p.k==='man'?'직접 입력':'주문 실판매가'):'', p&&s.cur!=null?Math.round(Math.max(0,s.cur)*p.n):'']); }
  const blob = new Blob(['﻿'+rows.map(r=>r.map(q).join(',')).join('\r\n')], {type:'text/csv;charset=utf-8'});
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = '닥터배_재고현황_'+ymdOf(new Date())+'.csv';
  document.body.appendChild(a); a.click(); setTimeout(()=>{ URL.revokeObjectURL(a.href); a.remove(); }, 500);
}

function onClick(e){
  const a = e.target.closest('[data-a]');
  if(a){
    const k = a.dataset.a;
    if(k==='edit'){ EDIT = true; OPEN = null; PASTE = false; render(); }
    else if(k==='cancel'){ EDIT = false; PASTE = false; render(); }
    else if(k==='paste'){ PASTE = !PASTE; render(); if(PASTE && $('stk-paste')) $('stk-paste').focus(); }
    else if(k==='fill') fillFromPaste();
    else if(k==='save') saveEdit();
    else if(k==='move') addMove();
    else if(k==='del') delMove(a.dataset.id);
    else if(k==='csv') downloadCsv();
    else if(k==='pedit'){ PEDIT = true; render(); }
    else if(k==='pcancel'){ PEDIT = false; render(); }
    else if(k==='psave') savePrice();
    return;
  }
  if(EDIT || e.target.closest('input,select,button,.stk-det')) return;
  const r = e.target.closest('tr.r');
  if(r){ OPEN = (OPEN===r.dataset.sku ? null : r.dataset.sku); render(); }
}

async function open(){
  const pg = $('page-stock'); if(!pg) return;
  mount();
  if(loaded){ render(); return; }
  render();
  if(!loading) loading = (async()=>{
    await loadRules();
    const d = await db().get();
    const x = d.exists ? d.data() : {};
    INV = {base: x.base||{}, low: x.low||{}, price: x.price||{}, moves: x.moves||[]};
    loaded = true;
  })();
  try{ await loading; render(); }
  catch(e){ loading = null; console.error(e); pg.innerHTML = '<div class="stk-wrap"><div class="stk-empty">재고 데이터를 불러오지 못했습니다: '+E(e.message||e)+'</div></div>'; }
}

window.Stock = {open, render:()=>{ if(loaded) render(); }, _unitsOf:(o,p,q)=>unitsOf(o,p,q), _loadRules:loadRules, _parseSheet:parseSheet, _value:()=>valueOf(calc())};
})();
