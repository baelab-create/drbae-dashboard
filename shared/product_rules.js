/* ============================================================================
   닥터배 제품 SKU 분류 — 공유 규칙 (Single Source of Truth)
   ----------------------------------------------------------------------------
   이 파일이 유일한 원본입니다. 아래 두 프로그램이 같은 규칙을 씁니다.
     · 발송 명세서 포장 프로그램 : packing/…html 이 <script src>로 직접 로드
     · 납품처 분포 지도(drbae-map): publish_map_data.py 가 게시할 때 자동 주입
   ⚠ 제품·규칙을 바꿀 때는 반드시 이 파일만 고치세요.
      (한쪽에만 고쳐 두 프로그램의 분류가 어긋나던 사고가 2026-09-08에 있었습니다.)
   ============================================================================ */
/* ══════════════ 제품 SKU 분류 (닥터배 납품처 분포 앱과 동일 로직·팔레트 — 두 차트 색 구성 일치) ══════════════ */
const SKU_NAME = {
  EXO_BLUE:'엑소토카인 블루', PDRN:'피디로엔 핑크',
  LIQMASK:'엑소토카인 리퀴드 마스크', GEL500:'엑소토카인 에센스겔 500ml', GEL150:'엑소토카인 에센스겔 150ml',
  FIRM:'퍼밍크림 (장벽 크림)', CALM:'카밍 마스크 (크레이 팩)',
  EXO_BLACK:'엑소토카인 블랙', TOCO_LIQ:'토코포르테 (액상)', SCALP_B:'스칼프 부스터 500ml', SCALP_S:'스칼프 샴푸 500ml',
  /* 헤어 토닉 500ml 는 스칼프 부스터 500ml 와 같은 제품 — 2026-12-14 SCALP_B 로 통일 (HAIR_T 코드 폐지) */
  CALCI:'칼리파우더', MJ:'마이크로젝션', DERMA:'마이크로 커런트', AIR:'에어스프레이', ADAPTER:'더블 어댑터',
  STAND3:'거치대 3구', STAND6:'거치대 6구',
  SUMMER_SET:'여름 피부열 관리 3종 세트', TEST_SKIN:'스킨부스터 5종 테스트', TEST_SCALP:'두피 테스트 구성',
  DEMO:'첫구매 데모 테스트', BANNER:'미니배너 세트 (홍보물)',
  SEMINAR:'오프라인 세미나', EDU:'교육 과정',
  SB_ETC:'스킨부스터 (구성 미표기)', BASE:'기타 (택배비·브로셔 등)',
  TOCO_BRN:'토코포르테 (액상)'   // 구버전 코드 호환용 별칭 (TOCO_LIQ로 통일됨)
};
const SKU_COLOR = {
  EXO_BLUE:'#2F80D0', PDRN:'#D34E86', CALCI:'#71747B',
  GEL500:'#A9763F', GEL150:'#C79A5B', LIQMASK:'#22355F', EXO_BLACK:'#111111',
  TOCO_LIQ:'#7A4A1E', MJ:'#E03131', DERMA:'#7048E8', AIR:'#4DABF7', ADAPTER:'#64748B',
  STAND3:'#94A3B8', STAND6:'#475569',
  FIRM:'#2F9E44', CALM:'#82C91E', SCALP_B:'#B197FC', SCALP_S:'#FF8787',
  SUMMER_SET:'#FCC419', TEST_SKIN:'#ADB5BD', TEST_SCALP:'#868E96',
  DEMO:'#D0BFFF', BANNER:'#F783AC',
  SEMINAR:'#CED4DA',             // 오프라인 세미나 (기존 '기타' 회색 유지 요청)
  EDU:'#D9480F',                 // 교육 과정 (진한 테라코타 — 차트 내 고유색)
  SB_ETC:'#868E96',              // 스킨부스터인데 옵션에 구성 표기가 없는 주문
  BASE:'#B0AAA2',                // 기타는 따뜻한 회색으로 구분
  TOCO_BRN:'#7A4A1E'             // 구버전 코드 호환용 별칭
};
/* 네이버 옵션명 오타 교정 — 스토어 옵션에 오타가 있으면 분류가 '기타'로 빠지고 명세서에도 그대로 찍힌다.
   (2026-10-06: '에소토카인-블랙(두피용)' 2건). 스토어에서 옵션명을 고쳐도 지난 주문 텍스트는 그대로이므로 여기서 교정한다. */
const PRODUCT_TYPOS = [[/에소토카인/g, '엑소토카인']];
function fixProductTypos(s){
  let t = String(s == null ? '' : s);
  for(const [re, to] of PRODUCT_TYPOS) t = t.replace(re, to);
  return t;
}
function optPairs(o){
  if(typeof o!=='string') return [];
  o = fixProductTypos(o);
  return o.split(' / ').filter(p=>p.includes(':')).map(p=>{
    const i=p.indexOf(':'); return [p.slice(0,i).trim(), p.slice(i+1).trim()];
  });
}
function productsOfSku(opt, nm){
  nm = fixProductTypos(nm);
  const ps=new Set();
  for(const [k,v] of optPairs(opt)){
    if(k.includes('샵')) continue;
    const kv=k+' '+v;
    if(k.includes('교육')||/^\s*CASE\s*\d/.test(v)||k.includes('파트너 원장님')||k.includes('오프라인 행사가')) ps.add('EDU');   // 교육 과정·파트너 선택 행 — 'CASE 2 [피부] 마이크로젝션-심화'가 MJ 로 잡히지 않게 맨 앞에서
    else if(kv.includes('마이크로젝션')) ps.add('MJ');
    else if(kv.includes('더마커런트')) ps.add('DERMA');
    else if(k.includes('퍼밍 재생크림')) ps.add('FIRM');
    else if(kv.includes('거치대')) ps.add(/6\s*구/.test(kv) ? 'STAND6' : 'STAND3');
    else if(k.includes('더블')) ps.add('ADAPTER');
    else if(k.includes('에어')) ps.add('AIR');
    else if(/^스킨부스터\s*\d+\s*종/.test(k.replace(/\s/g,' '))){
      // 스킨부스터 N종 (교차선택 등) — 4종·5종·6종… 종수와 무관하게 옵션값으로 SKU 판정
      // ⚠ 순서 주의: 구체적 제품명을 먼저 판정한다.
      //   '칼리파우더-(피부&두피)'가 부위 단어('두피')에, '리퀴드 필링'이 '필링'(칼리)에 걸리면 안 됨.
      if(v.includes('피디로엔')) ps.add('PDRN');
      else if(v.includes('엑소-토코포르테')||v.includes('토코포르테')) ps.add('TOCO_LIQ');
      else if(v.includes('리퀴드')) ps.add('LIQMASK');
      else if(v.includes('칼리')||v.includes('마이크로파우더')||v.includes('필링')) ps.add('CALCI');
      else if(v.includes('에센스겔')||v.includes('에센스 겔')) ps.add(v.includes('150')?'GEL150':'GEL500');
      else if(v.includes('블랙')) ps.add('EXO_BLACK');
      // 엑소토카인은 부위로 갈림: 두피·포 스칼프 = 블랙, 그 외(피부·페이스) = 블루
      else if(v.includes('엑소토카인')) ps.add((v.includes('두피')||v.includes('포 스칼프')) ? 'EXO_BLACK' : 'EXO_BLUE');
      else if(v.includes('포 스칼프')||v.includes('두피')) ps.add('EXO_BLACK');   // 부위 표기만 있을 때
    }
    else if(k.includes('엑소토카인 블랙')) ps.add('EXO_BLACK');
    else if(k.includes('엑소토카인')) ps.add('EXO_BLUE');
    else if(k.includes('피디로엔')) ps.add('PDRN');
    else if(k.includes('토코포르테')) ps.add('TOCO_LIQ');   // 브라운/액상 = 같은 제품 → 통일
    else if(k.includes('칼리파우더')) ps.add('CALCI');
    else if(k.includes('리퀴드마스크')) ps.add('LIQMASK');
    else if(k.includes('에센스겔')||k.includes('에센스 겔')){
      if(kv.includes('150')&&kv.includes('500')){ps.add('GEL500');ps.add('GEL150');}
      else if(kv.includes('150')) ps.add('GEL150');
      else ps.add('GEL500');
    }
    else if(k.includes('퍼밍')) ps.add('FIRM');
    else if(k.includes('카밍')) ps.add('CALM');
    else if(k.includes('재생크림+크레이팩')){ps.add('FIRM');ps.add('CALM');}
    else if(k.includes('스칼프 부스터')) ps.add('SCALP_B');
    else if(k.includes('스칼프 샴푸')||k.includes('헤어 샴푸')) ps.add('SCALP_S');   // 두피 샴푸 500 (표기 2종)
    else if(k.includes('토닉')) ps.add('SCALP_B');                                  // 옛 표기 '헤어 토닉' = 스칼프 부스터
    // ⚠ '수료증'은 세미나 옵션(성함(수료증용))에도 쓰이므로 근거로 삼지 않는다
    else if(k.includes('교육')) ps.add('EDU');   // 예: "교육 과정 선택: CASE 2 [피부] + 두피 기초"
    else if(k.includes('[피부] 스킨부스터')) ps.add('TEST_SKIN');
    else if(k.includes('[두피] 테스트')) ps.add('TEST_SCALP');
    else if(k==='옵션 선택'){                          // 24년도 결제창
      if(v.includes('피디로엔')) ps.add('PDRN');
      else if(v.includes('엑소토카인')) ps.add('EXO_BLUE');
      else if(v.includes('토코포르테')) ps.add('TOCO_LIQ');
      else if(v.includes('칼리')) ps.add('CALCI');
    }
    else if(k==='구성 옵션'){                          // 예: 엑소3+피디3 (복수 가능)
      if(v.includes('엑소')) ps.add('EXO_BLUE');
      if(v.includes('피디')) ps.add('PDRN');
      if(v.includes('토코')) ps.add('TOCO_LIQ');
    }
    else if(/^스킨부스터(_두피| 5종| 3종)?$/.test(k) || k==='닥터배_필수 선택' || k==='닥터배_두피'){
      if(v.includes('피디로엔')) ps.add('PDRN');
      else if(v.includes('엑소-토코포르테')||v.includes('토코포르테')) ps.add('TOCO_LIQ');
      else if(v.includes('포 스칼프')||v.includes('두피')||v.includes('스칼프 부스터')) ps.add('EXO_BLACK');
      else if(v.includes('엑소토카인')) ps.add('EXO_BLUE');
      else if(v.includes('마이크로파우더')||v.includes('필링')) ps.add('CALCI');
    }
  }
  if(!ps.size){                                        // 옵션으로 판정 실패 → 상품명 폴백
    nm=String(nm||'');
    if(nm.includes('첫구매')||nm.includes('데모')) ps.add('DEMO');
    else if(nm.includes('교육')||/전문점.?할인\s*세트|세트\s*구성/.test(nm)) ps.add('EDU');   // 교육 과정 ('[닥터배 (공인) 파트너] 교육 구성', 2026-10 '[닥터배 파트너] 전문점-할인 세트 구성')
    else if(nm.includes('세미나')) ps.add('SEMINAR');   // 오프라인 세미나 결제 건
    else if(nm.includes('여름 피부열')) ps.add('SUMMER_SET');
    // "샴푸, 에센스겔, 토닉"처럼 구성만 나열된 결제창 기본 항목(3천원)은 제품이 아니라 기타.
    // 실제 발송 제품은 같은 주문의 다른 행(500ml 헤어 샴푸/토닉 등)으로 따로 들어오므로
    // 여기서 제품으로 세면 이중 계상이 된다.
    else if(nm.includes('샴푸') && nm.includes('토닉')) ps.add('BASE');
    else if(nm.includes('토닉')) ps.add('SCALP_B');
    else if(nm.includes('샴푸')) ps.add('SCALP_S');
    else if(nm.includes('리퀴드')&&nm.includes('마스크')) ps.add('LIQMASK');
    else if(nm.includes('에센스겔')||nm.includes('에센스 겔'))
      ps.add(nm.includes('150')?'GEL150':'GEL500');       // 예: [26년도 결제창] 에센스 겔 (첫 오픈 특가)
    else if(nm.includes('토코포르테')) ps.add('TOCO_LIQ');
    else if(nm.includes('칼리파우더')) ps.add('CALCI');
    else if(nm.includes('퍼밍')&&nm.includes('카밍')){ps.add('FIRM');ps.add('CALM');}
    else if(nm.includes('마이크로젝션')) ps.add('MJ');
    else if(nm.includes('퍼밍')) ps.add('FIRM');
    else if(nm.includes('더마커런트')||nm.includes('마이크로 커런트')||nm.includes('마이크로커런트')) ps.add('DERMA');
    else if(nm.includes('거치대')) ps.add(/6\s*구/.test(nm) ? 'STAND6' : 'STAND3');
    else if(nm.includes('배너')) ps.add('BANNER');
    // 스킨부스터인데 옵션에 구성 표기가 없는 주문 (두피는 블랙이 기본 구성)
    else if(nm.includes('스킨부스터')) ps.add(nm.includes('두피') ? 'EXO_BLACK' : 'SB_ETC');
    else ps.add('BASE');
  }
  return [...ps];
}

/* ══════════════ 서비스 제공 칩 — 제품 라인업 (2026-11-30 정리) ══════════════
   발송 명세서 포장 프로그램의 '서비스로 넣을 제품' 목록. 묶음과 순서가 그대로 화면에 나온다.
   SKU_SHORT 는 칩에만 쓰는 짧은 이름 — 묶음 제목이 맥락을 주므로 '스칼프 샴푸 500ml' 같은
   수식어를 뺀다. 차트 범례·보고서는 계속 SKU_NAME(정식 명칭)을 쓴다. */
const SKU_SHORT = {
  TOCO_LIQ:'토코포르테', LIQMASK:'리퀴드마스크',
  SCALP_S:'샴푸 500ml', SCALP_B:'부스터 500ml', GEL500:'에센스겔 500ml', GEL150:'에센스겔 150ml',
  FIRM:'퍼밍크림', CALM:'카밍 크레이팩'
};
/* 폐지된 코드 → 지금 코드. 예전에 저장된 서비스 메모(products:['HAIR_T'])를 읽을 때 쓴다 */
const SKU_ALIAS = {HAIR_T:'SCALP_B'};
function normSkus(e){
  if(!e || !Array.isArray(e.products) || !e.products.some(c=>SKU_ALIAS[c])) return e;
  const ps = [], q = {};
  for(const c0 of e.products){ const c = SKU_ALIAS[c0] || c0; if(!ps.includes(c)){ ps.push(c); q[c] = 0; } q[c] += ((e.qty||{})[c0] || 1); }
  e.products = ps; e.qty = Object.assign({}, e.qty, q); for(const k in SKU_ALIAS) delete e.qty[k];
  return e;
}
const skuLabel = c => SKU_SHORT[c] || SKU_NAME[c] || c;
const SERVICE_GROUPS = [
  {title:'스킨부스터',  skus:['EXO_BLUE','PDRN','TOCO_LIQ','CALCI','LIQMASK','EXO_BLACK']},
  {title:'500ml 제품',  skus:['SCALP_S','SCALP_B','GEL500','GEL150']},
  {title:'그 외',       skus:['DERMA','AIR','ADAPTER','STAND3','STAND6','FIRM','CALM','MJ']}
];

/* ══════════════ 마이크로젝션 프로모션 구성 (2026-12-15 새 결제창) — CASE 별 출고 기준표 ══════════════
   결제창 추가 옵션 '마이크로젝션 프로모션 구성'의 CASE 1~4 를 고르면 아래 제품이 한 묶음으로 나간다.
   주문 행에는 'CASE 1 [피부] 마이크로젝션' 한 줄만 찍히므로, 명세서 표기와 재고 차감은 이 표를 따른다.
   수량 단위 = 재고 단위(스킨부스터는 박스, 500ml 는 병, 마이크로젝션·에어건은 개).
   ⚠ 옛 결제창 '교육 과정 선택'의 CASE(…-심화 · 스킨부스터-기초 · [추가결제])는 구성이 달라 여기 해당하지 않는다.
   구성을 바꿀 때는 이 표만 고치면 발송 명세서와 재고 관리에 함께 반영된다. */
const PROMO_CASES = [
  {no:1, re:/^CASE1\[피부\]마이크로젝션$/, title:'CASE 1 [피부] 마이크로젝션', edu:'피부 교육',
   items:{LIQMASK:2, EXO_BLUE:2, PDRN:2, TOCO_LIQ:2, CALCI:1, GEL500:18, MJ:10, AIR:1}},
  {no:2, re:/^CASE2\[두피\]마이크로젝션$/, title:'CASE 2 [두피] 마이크로젝션', edu:'두피 교육',
   items:{TOCO_LIQ:1, CALCI:1, EXO_BLACK:2, SCALP_S:18, SCALP_B:18, MJ:20, AIR:1}},
  {no:3, re:/^CASE3\[피부\]\+\[두피\]마이크로젝션$/, title:'CASE 3 [피부]+[두피] 마이크로젝션', edu:'피부·두피 교육',
   items:{LIQMASK:2, EXO_BLUE:2, PDRN:2, TOCO_LIQ:2, CALCI:1, EXO_BLACK:1, GEL500:18, SCALP_S:18, SCALP_B:1, MJ:10, AIR:1}},
  {no:4, re:/^CASE4\[문의후선택\]$/, title:'CASE 4 [문의 후 선택]', edu:'두피 교육',
   items:{EXO_BLACK:1, SCALP_S:18, SCALP_B:1}}
];
/* 오프라인 행사 전용 결제창 — 상품명(re)과 옵션 '오프라인 행사가 선택'의 값(sel)으로 구성을 찾는다.
   구성 = 스마트스토어 상품 상세의 '발송되는 제품 세트 구성' 표 (증정품 포함 최종 수량). 단위는 위 CASE 표와 같다 (MJ 는 낱개: 4박스 = 20개).
   spec: 전문점 구성(150만/200만) → 명세서에 '닥터배 전문점' 표시 */
const PROMO_EVENTS = [
  {no:'KIT-150', re:/동문의\s*밤/, sel:/^\[피부\]150만원/, title:'KIT 글로벌 K뷰티학과 동문의 밤 — [피부] 세트', edu:'제품 활용 교육·멘토링', spec:['skin'],
   items:{LIQMASK:2, EXO_BLUE:2, PDRN:2, TOCO_LIQ:2, CALCI:2, GEL150:15, MJ:20, AIR:1, BANNER:1}},
  {no:'KIT-200', re:/동문의\s*밤/, sel:/^\[피부\+두피\]200만원/, title:'KIT 글로벌 K뷰티학과 동문의 밤 — [피부+두피] 세트', edu:'제품 활용 교육·멘토링', spec:['skin','scalp'],
   items:{LIQMASK:3, EXO_BLUE:3, PDRN:3, TOCO_LIQ:3, CALCI:3, EXO_BLACK:3, GEL150:15, SCALP_B:3, MJ:20, AIR:1, BANNER:1}}
];
/* 행사 구성표에 적힌 이름·수량 표기 (명세서 구성품 표) */
const EVENT_LABEL = {LIQMASK:'엑소토카인 리퀴드 마스크', EXO_BLUE:'엑소토카인 블루', PDRN:'피디로엔 핑크', TOCO_LIQ:'엑소토카인 토코포르테', CALCI:'칼리파우더',
  EXO_BLACK:'엑소토카인 블랙 포 스칼프', GEL150:'엑소토카인 에센스 겔 150mL', SCALP_B:'스칼프 부스터(헤어토닉) 500mL', MJ:'마이크로젝션', AIR:'마이크로블랙 에어건', BANNER:'미니 배너 7종'};
function promoEvent(opt, nm){
  const m = String(opt||'').match(/오프라인\s*행사가\s*선택\s*[:：]\s*([^/]+)/); if(!m) return null;
  const v = m[1].replace(/\s/g,''), e = PROMO_EVENTS.find(x=>x.re.test(String(nm||'')) && x.sel.test(v)); if(!e) return null;
  const rows = Object.keys(e.items).map(k=>{ const n = e.items[k];
    return {sku:k, name:EVENT_LABEL[k]||skuLabel(k), n, unit: k==='MJ' ? '박스' : PROMO_BOX.has(k) ? '박스' : k==='BANNER' ? '세트' : '개', show: k==='MJ' ? n/5 : n, note: k==='MJ' ? n+'개' : ''}; });
  return {no:e.no, title:e.title, edu:e.edu, items:e.items, spec:e.spec, rows,
    text: rows.map(x=>x.name+' '+x.show+x.unit+(x.note?`(${x.note})`:'')).join(' · ') + ' · ' + e.edu + ' 포함'};
}
const PROMO_BOX = new Set(['EXO_BLUE','PDRN','TOCO_LIQ','CALCI','LIQMASK','EXO_BLACK']);
/* 주문 행(옵션정보, 상품명) → 프로모션 CASE {no, title, edu, items:{SKU:수량}, text:'리퀴드마스크 2박스 · …'} 또는 null */
function promoCase(opt, nm){
  const o = String(opt||''), p = String(nm||'');
  if(/교육\s*과정\s*선택/.test(o)) return null;                                   // 옛 결제창
  { const ev = promoEvent(o, p); if(ev) return ev; }                             // 오프라인 행사 전용 결제창
  const m = o.match(/마이크로젝션\s*프로모션\s*구성\s*[:：]\s*([^/]+)/);
  const v = (m ? m[1] : p).replace(/\s/g,'');
  const c = PROMO_CASES.find(x=>x.re.test(v));
  if(!c) return null;
  const text = Object.keys(c.items).map(k=>skuLabel(k)+' '+c.items[k]+(PROMO_BOX.has(k)?'박스':'개')).join(' · ') + ' · ' + c.edu + ' 포함';
  return {no:c.no, title:c.title, edu:c.edu, items:c.items, text};
}

/* ══════════════ 개인 구매 — 상품명 '[소비자용]' (2026-12-20 첫 주문) ══════════════
   샵 납품이 아니라 일반 소비자가 산 주문. 발송 명세서는 '개인용 발송' 양식으로 따로 나간다.
   한 주문에 여러 병이 묶인 상품('…500ml, 3개')은 주문 수량이 1 이어도 pack(묶음 수)만큼 담아야 한다. */
const isConsumerOrder = nm => /\[\s*소비자\s*용\s*\]/.test(String(nm||''));
function consumerItem(opt, nm){
  const t = String(nm||'').replace(/\[\s*소비자\s*용\s*\]\s*/,'').trim();
  const o = String(opt||'').match(/(\d+)\s*개/), all = t.match(/\d+\s*개/g) || [];
  // 옵션에 적힌 개수 우선. 상품명은 개수가 하나만 적혔을 때만 믿는다 ('1개, 2개, 3개' 처럼 나열된 제목은 제외)
  const pack = Math.max(1, Number(o ? o[1] : all.length===1 ? parseInt(all[0],10) : 1) || 1);
  return {title: t.replace(/(?:\s*,\s*\d+\s*개)+\s*$/,'').trim() || t, pack};
}

/* 제품 그룹 (지도 앱의 제품 분류 표에서 사용) — skin=피부 / scalp=두피 / common=공통 / device=디바이스 / etc=세트·기타 */
const GROUP_OF = {
  EXO_BLUE:'skin', PDRN:'skin', LIQMASK:'skin', GEL500:'skin', GEL150:'skin', FIRM:'skin', CALM:'skin',
  EXO_BLACK:'scalp', TOCO_LIQ:'scalp', SCALP_B:'scalp', SCALP_S:'scalp',
  CALCI:'common',
  MJ:'device', DERMA:'device', AIR:'device', ADAPTER:'device', STAND3:'device', STAND6:'device',
  SUMMER_SET:'etc', TEST_SKIN:'etc', TEST_SCALP:'etc', DEMO:'etc', BANNER:'etc',
  SEMINAR:'etc', EDU:'etc', SB_ETC:'etc', BASE:'etc'
};

/* ══════════════ 마이크로젝션 구매 규칙 (공통 운영규칙 v1.0.0, 2026-10-07 — MJ-SHIP-001/002) ══════════════
   ▶ 마이크로젝션 단독 주문 불가(교육을 받았어도 취소 대상). 최소 동시 구매 = 마이크로젝션 1박스 + 스킨부스터 1박스 이상.
     그 이상의 비율(MJ 2박스일 때 SB 몇 박스, 엄격한 MJ<SB 등)은 미확정(U01·U02) → 자동 거절하지 않고 본사 확인.
   ▶ 발송 명세서: 구매 수량 안내는 고객 인쇄물에 포함, 출고 점검표(교육·단독·비율·파트너)는 본사 화면 전용.
   스킨부스터 박스로 세는 것 = '스킨부스터 N종 교차선택' 라인
       엑소토카인 블루 · 피디로엔 핑크 · 엑소토카인 블랙 · 토코포르테 · 리퀴드 필링 · 칼리파우더,
       구성 미표기 스킨부스터(SB_ETC), 더마커런트 세트 안의 '스킨부스터 … N박스'
   박스 수 = 수량 × 옵션의 묶음 박스 수("(3+1)4박스" = 4박스, "3+3 (6박스)" = 6박스)
   세지 않는 것 = 에센스겔 · 테스트 구성 · 두피 샴푸/토닉/스칼프 부스터 · 크림/팩,
       서비스(무상) 제공분, 교육 과정·키트 주문 행(CASE n / 교육 과정 선택 / 교육 구성) */
const MJ_RULE_SB = new Set(['EXO_BLUE','PDRN','EXO_BLACK','TOCO_LIQ','LIQMASK','CALCI','SB_ETC']);
function mjRuleCount(opt, nm, qty){
  const o = String(opt||''), p = String(nm||''), q = Number(qty)||1;
  if(/^\s*CASE\s*\d/.test(p) || /교육\s*과정\s*선택|파트너\s*원장님\s*선택/.test(o) || /교육\s*구성|전문점.?할인\s*세트/.test(p)) return {mj:0, sb:0};
  if(/^\s*\[서비스\]/.test(p) || /[:：]\s*서비스\s*$/.test(o.trim())) return {mj:0, sb:0};
  const cs = productsOfSku(o, p);
  // 묶음 구성은 옵션에 적힌 박스 수로 센다: "(3+1)4박스" → 4, "3+3 (6박스/50%할인)" → 6, "10 vial (1박스…)" → 1
  const po = o.split(/\s\/\s/).filter(x=>!/샵|인스타|성함/.test(x.split(/[:：]/)[0])).join(' / ');
  const bm = po.match(/(\d+)\s*박스/), per = bm ? Math.max(1, Number(bm[1])) : 1;
  // 박스 수가 적힌 묶음은 SKU 가 여럿이어도(예: "엑소3+피디3 (6박스)") 적힌 박스 수 그대로 — SKU 수를 곱하면 이중 계상
  const nsb = cs.filter(c=>MJ_RULE_SB.has(c)).length;
  let sb = (cs.includes('DERMA') || !nsb) ? 0 : (bm ? per : nsb) * q;
  const dm = o.match(/스킨부스터\)?\s*[:：][^/]*?(\d+)\s*박스/);          // 더마커런트 세트: "특별 구성 (스킨부스터): 피부 구성 4박스"
  if(cs.includes('DERMA') && dm) sb += Number(dm[1]) * q;
  return {mj: cs.includes('MJ') ? q * (cs.length===1 ? per : 1) : 0, sb};
}
