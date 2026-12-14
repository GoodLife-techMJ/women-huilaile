/* ================= 資料連線 ================= */
const API = (window.API_URL || '').trim();
const PAGE = document.body.dataset.page;          // 'kid' 或 'elder'

async function call(action, payload){
  if (!API) return Mock[action](payload || {});   // 還沒設定網址時：本機預覽模式
  const r = await fetch(API, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },   // 用 text/plain 避免跨網域預檢
    body: JSON.stringify({ action, payload: payload || {} })
  });
  const j = await r.json();
  if (j.error) throw new Error(j.error);
  return j;
}

/* 本機預覽：資料存在瀏覽器裡 */
const Mock = (() => {
  const K = 'family-meal-mock';
  const blank = () => ({ members:[], meals:[], replies:[],
    menu:['茭白筍炒絞肉','毛豆炒絞肉','苦瓜鑲肉','辣牛肉','蘿蔔滷牛肉','蒜苗炒香腸或臘肉','馬鈴薯炒蕃茄','蕃茄豆腐','爺爺牌滷蛋'],
    takeMenu:['高麗菜水餃','韭菜水餃','豆乾','酸菜（煮酸菜麵版）','酸菜（辣）','辣牛肉'] });
  const load = () => { try { return JSON.parse(localStorage.getItem(K)) || blank() } catch(e){ return blank() } };
  const save = d => { try { localStorage.setItem(K, JSON.stringify(d)) } catch(e){} };
  const id = () => Math.random().toString(36).slice(2, 10);
  return {
    state(){ const d = load(); const t = todayStr();
      d.meals = d.meals.filter(m => m.date >= t).sort((a,b)=>(a.date+a.meal).localeCompare(b.date+b.meal));
      return JSON.parse(JSON.stringify(d)); },
    saveMember(p){ const d = load(); const i = p.id || id(); const o = d.members.find(m=>m.id===i);
      if (p.phone && d.members.some(m => m.id !== i && m.phone === p.phone)) throw new Error('phone taken');
      if (o) Object.assign(o, {name:p.name, role:p.role, avatar:p.avatar||o.avatar, phone:p.phone||o.phone||''});
      else d.members.push({id:i, name:p.name, role:p.role, avatar:p.avatar||'', phone:p.phone||''});
      save(d); return {id:i}; },
    findByPhone(p){ const m = load().members.find(x => x.phone && x.phone === p.phone); return m ? { member: {id:m.id,name:m.name,role:m.role,avatar:m.avatar} } : {}; },
    createMeal(p){ const d = load(); const dup = d.meals.find(m=>m.date===p.date&&m.meal===p.meal);
      if (dup) return {id:dup.id}; const i = id(); d.meals.push({id:i, ...p}); save(d); return {id:i}; },
    deleteMeal(p){ const d = load(); d.meals = d.meals.filter(m=>m.id!==p.id); save(d); return {}; },
    reply(p){ const d = load(); d.replies = d.replies.filter(r=>!(r.mealId===p.mealId&&r.memberId===p.memberId));
      d.replies.push({...p, wants:JSON.stringify(p.wants||[]), takeout:JSON.stringify(p.takeout||{})}); save(d); return {}; },
    addDish(p){ const d = load(); const k = p.type==='take'?'takeMenu':'menu'; const n=(p.name||'').trim(); if(n&&!d[k].includes(n)) d[k].push(n); save(d); return {}; },
    removeDish(p){ const d = load(); const k = p.type==='take'?'takeMenu':'menu'; d[k] = d[k].filter(x=>x!==p.name); save(d); return {}; }
  };
})();

/* ================= 小工具 ================= */
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function todayStr(d = new Date()){ return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0'); }
const WEEK = ['日','一','二','三','四','五','六'];
function whenText(m){
  const [y,mo,da] = m.date.split('-').map(Number);
  const d = new Date(y, mo-1, da);
  const diff = Math.round((d - new Date(new Date().toDateString())) / 864e5);
  const rel = diff===0 ? '今天' : diff===1 ? '明天' : diff===2 ? '後天' : '';
  return `<span class="wd">${mo}月${da}日（${WEEK[d.getDay()]}）</span><span class="wm">${m.meal}</span>` + (rel ? `<div class="hint" style="font-size:24px">${rel}</div>` : '');
}
function shortWhen(m){ const [,mo,da] = m.date.split('-').map(Number); const d=new Date(m.date+'T00:00');
  return `${mo}/${da}（${WEEK[d.getDay()]}）${m.meal}`; }
function avatar(m, cls=''){
  if (m && m.avatar) return `<img class="av ${cls}" src="${esc(m.avatar)}" alt="">`;
  return `<span class="av ${cls}">${esc((m && m.name || '?').slice(0,1))}</span>`;
}
function toast(t){ const el = $('#toast'); el.textContent = t; el.classList.add('show');
  clearTimeout(toast.t); toast.t = setTimeout(()=>el.classList.remove('show'), 1600); }
const ic = (n, cls='') => `<span class="ic ic-${n} ${cls}" aria-hidden="true"></span>`;
const isElder = m => m && m.role === 'elder';
const parseJ = (s, d) => { try { return typeof s === 'string' ? JSON.parse(s || 'null') ?? d : (s ?? d) } catch(e){ return d } };

/* ================= 狀態 ================= */
let S = { members:[], menu:[], takeMenu:[], meals:[], replies:[] };
let meId = (()=>{ try { return localStorage.getItem('family-meal-me') } catch(e){ return null } })();
let curMeal = null, mode = null, pending = null, draft = null, saving = false, view = 'home';

const me = () => S.members.find(m => m.id === meId);
const mealOf = () => S.meals.find(m => m.id === curMeal) || S.meals[0];
function replyOf(mealId, memberId){
  const r = S.replies.find(r => r.mealId === mealId && r.memberId === memberId);
  return r ? { coming:r.coming, wants:parseJ(r.wants,[]), custom:r.custom||'', takeout:parseJ(r.takeout,{}), note:r.note||'', thanks:!!r.thanks && r.thanks!=='false' }
           : { coming:'', wants:[], custom:'', takeout:{}, note:'', thanks:false };
}

const CACHE_KEY = 'family-meal-cache';
let firstLoad = true;
async function refresh(){
  if (firstLoad) {                       // 先顯示上次的內容，不用等連線
    firstLoad = false;
    try { const c = JSON.parse(localStorage.getItem(CACHE_KEY)); if (c && c.menu) { S = c; render(); } } catch(e){}
  }
  try {
    const fresh = await call('state');
    if (pending || saving) return;       // 正在送出自己的修改時，不要用舊資料蓋掉
    S = fresh; draft = null;              // 用最新資料重建自己的回覆
    try { localStorage.setItem(CACHE_KEY, JSON.stringify(S)) } catch(e){}
  }
  catch(e){ toast('連線不穩，再試一次'); return; }
  if (meId && (!me() || isElder(me()))) meId = null;
  render();
}

/* ================= 畫面 ================= */
function render(){
  if (PAGE === 'elder') return renderElder();
  if (!meId || mode === 'setup') return renderSetup();
  return renderKid();
}

function header(){
  const m = me();
  return `<div class="top">${avatar(m)}<div class="who">${esc(m.name)}</div>
    <button onclick="openSetup()">改名字／照片</button></div>`;
}
function tabs(always){
  if (S.meals.length < (always ? 1 : 2)) return '';
  const cur = mealOf();
  const by = m => { const t = starter(m); return t ? `<span class="by">${t.av}${t.name}發起</span>` : ''; };
  return `<div class="tabs" role="tablist" aria-label="選聚餐日期">${S.meals.map(m =>
    `<button class="tab ${m.id===cur.id?'on':''}" role="tab" aria-selected="${m.id===cur.id}" onclick="pickMeal('${m.id}')"><span class="tw">${shortWhen(m)}</span>${by(m)}</button>`).join('')}</div>`;
}
function starter(m){
  if (m.createdBy === 'elder') return { av: `<span class="av mini elder-mini">${ic('heart')}</span>`, name: '爺爺奶奶' };
  const c = S.members.find(x => x.id === m.createdBy);
  return c ? { av: avatar(c, 'mini'), name: m.createdBy === meId ? '我' : esc(c.name) } : null;
}
function comingList(meal){
  const kids = S.members.filter(m => !isElder(m));
  const yes = kids.filter(k => replyOf(meal.id, k.id).coming === 'yes');
  const no  = kids.filter(k => replyOf(meal.id, k.id).coming === 'no');
  const wait = kids.filter(k => !replyOf(meal.id, k.id).coming);
  return { yes, no, wait };
}

/* ---------- 孫子首頁：大家發起的聚餐 ---------- */
function renderHome(){
  let h = header();
  h += `<div class="home-head"><h1 class="home-title">誰要回家吃飯？</h1>
    <div class="hint">點一場聚餐來回覆</div></div>`;
  h += S.meals.map(m => {
    const { yes } = comingList(m); const mine = replyOf(m.id, meId).coming; const t = starter(m);
    const st = mine === 'yes' ? '<span class="mystate st-yes">你會回去</span>' : mine === 'no' ? '<span class="mystate st-no">這次不回去</span>' : '<span class="mystate st-wait">還沒回覆</span>';
    return `<button class="mealcard" onclick="pickMeal('${m.id}')">
      ${st}<div class="when">${whenText(m)}</div>
      ${m.note ? `<div class="mc-note">${esc(m.note)}</div>` : ''}
      <div class="mc-foot">${t ? `<span class="by">${t.av}${t.name}發起</span>` : '<span></span>'}
        <span class="mc-yes">${yes.slice(0,4).map(p => avatar(p, 'mini')).join('')}<b>${yes.length}</b> 人會回來</span></div>
    </button>`; }).join('');
  h += `<button class="big go" onclick="openCreate()">＋ 發起新的聚餐</button>` + pushCard();
  $('#app').innerHTML = h;
}

/* ---------- 孫子頁 ---------- */
function renderKid(){
  const meal = mealOf();
  if (meal && view === 'home') return renderHome();
  let h = header();
  if (!meal) {
    h += `<div class="card" style="text-align:center"><h2>現在還沒有聚餐</h2>
      <div class="hint">發起一場，讓大家一起回家吃飯！</div>
      <button class="big go" onclick="openCreate()">＋ 發起聚餐</button></div>` + pushCard();
    $('#app').innerHTML = h; return;
  }
  const r = draft && draft.mealId === meal.id ? draft : (draft = { mealId: meal.id, ...replyOf(meal.id, meId) });
  const { yes, wait } = comingList(meal);
  const wantCount = d => S.replies.filter(x => x.mealId===meal.id && x.memberId!==meId && x.coming!=='no' && parseJ(x.wants,[]).includes(d)).length + (r.wants.includes(d)?1:0);

  h += tabs(true);
  h += `<div class="card"><div class="when">${whenText(meal)}</div>
    ${meal.note ? `<div class="note">${ic('announce')}${esc(meal.note)}</div>` : ''}
    <button class="big go ${r.coming==='yes'?'on':''} ${r.coming==='no'?'dim':''}" onclick="setComing('yes')">${r.coming==='yes'?'<span class="chk"></span>':ic('home','onbtn')}我要回家吃</button>
    <button class="big no ${r.coming==='no'?'on':''}" onclick="setComing('no')">${r.coming==='no'?'<span class="chk"></span>':''}這次不回去</button>
  </div>`;

  h += pushCard();
  h += `<div class="card"><div class="count">會回家吃飯 <b>${yes.length}</b> 人</div>
    <div class="people">${yes.map(p=>`<div class="person">${avatar(p)}${esc(p.name)}</div>`).join('') || '<div class="hint">還沒有人回覆，當第一個！</div>'}</div>
    ${wait.length ? `<div class="hint" style="margin-top:10px">還沒回覆：${wait.map(p=>esc(p.name)).join('、')}</div>` : ''}</div>`;

  h += `<div class="card wantsec"><h2>${ic('bowl')}孫子想吃</h2>
    <div class="hint" style="margin-bottom:10px">點想吃的菜，可以選好幾樣</div>
    <div class="dishes">${S.menu.map(d => { const c = wantCount(d);
      return `<button class="dish ${r.wants.includes(d)?'on':''}" onclick="toggleWant('${esc(d)}')"><span class="ck"></span><span class="dn">${esc(d)}</span>${c?`<small>${c} 人想吃</small>`:''}</button>`; }).join('')}</div>
    <label class="t">其他想吃的</label>
    ${customList(r.custom).length ? `<div class="chips">${customList(r.custom).map((x,i) =>
      `<span class="chip">${esc(x)}<button onclick="rmCustom(${i})" aria-label="刪掉${esc(x)}">×</button></span>`).join('')}</div>` : ''}
    <div class="addrow"><input type="text" id="custom" placeholder="${customList(r.custom).length ? '再打一樣' : '例如：奶奶的紅豆湯'}" enterkeyhint="done"
      onkeydown="if(event.key==='Enter'&&!event.isComposing){event.preventDefault();addCustom()}">
      <button class="addbtn" onclick="addCustom()">加入</button></div>
    <div class="hint" style="margin-top:6px">打一樣按一次「加入」</div>
  </div>`;

  h += `<div class="card takesec"><div class="thanks">謝謝爺爺奶奶<br>填滿冰箱 ${ic('heart')}</div>
    <h2>${ic('takeout')}外帶區</h2>
    <div class="hint" style="margin-bottom:6px">想帶回家的，按 ＋ 選幾份</div>
    ${S.takeMenu.map(d => { const q = r.takeout[d] || 0;
      return `<div class="row"><div class="n">${esc(d)}</div><div class="ctl">
        <button class="step" onclick="stepTake('${esc(d)}',-1)" aria-label="少一份">−</button>
        <div class="qty ${q?'':'z'}">${q}</div>
        <button class="step" onclick="stepTake('${esc(d)}',1)" aria-label="多一份">＋</button></div></div>`; }).join('')}
  </div>`;

  h += `<div class="card"><label class="t" style="margin-top:0">想跟爺爺奶奶說的話</label>
    <textarea id="note" placeholder="例如：會晚一點到，大概 7 點" oninput="edit('note',this.value)">${esc(r.note)}</textarea></div>`;

  h += `<button class="big go thankbtn ${r.thanks?'on':''}" onclick="sayThanks()">${ic('heart','onbtn')}謝謝爺爺奶奶</button>
    ${r.thanks ? '<div class="hint" style="text-align:center;margin:-4px 0 16px">爺爺奶奶看得到你的愛心</div>' : ''}`;

  h += `<button class="big plain" onclick="openCreate()">＋ 發起新的聚餐</button>
        <button class="big plain" onclick="openMenu()">${ic('pencil')}編輯菜單</button>
        ${meal.createdBy===meId ? `<button class="big plain" style="color:var(--red);border-color:var(--red)" onclick="delMeal()">取消這場聚餐</button>`:''}
        <button class="big plain homebtn" onclick="goHome()">${ic('home')}回首頁</button>`;
  $('#app').innerHTML = h; showCurTab();
}

/* ---------- 爺爺奶奶頁（只看結果，字最大） ---------- */
function renderElder(){
  const meal = mealOf();
  let h = `<div class="gp"><div class="elder-title">${ic('home')}我們回來了</div>`;
  h += pushCard();
  if (!meal) {
    h += `<div class="card" style="text-align:center"><h2 style="font-size:32px">這幾天還沒有人約</h2>
      <button class="big go" onclick="openCreate()">叫孫子回來吃飯</button></div>
      <button class="big plain" onclick="refresh().then(()=>toast('已更新'))">${ic('refresh')}重新看一次</button></div>`;
    $('#app').innerHTML = h; return;
  }
  const { yes, wait } = comingList(meal);
  const rs = yes.map(p => ({ p, r: replyOf(meal.id, p.id) }));

  const wantTally = {};
  rs.forEach(({p, r}) => r.wants.forEach(d => (wantTally[d] = wantTally[d] || []).push(p.name)));
  const takeTally = {};
  S.members.filter(m=>!isElder(m)).forEach(p => { const r = replyOf(meal.id, p.id);
    Object.entries(r.takeout).forEach(([d, q]) => { if (q>0) { (takeTally[d] = takeTally[d] || {n:0, who:[]}); takeTally[d].n += q; takeTally[d].who.push(`${p.name} ${q}`); } }); });
  const customs = S.members.map(p => ({p, r: replyOf(meal.id, p.id)})).filter(x => x.r.custom && x.r.coming!=='no');
  const notes = S.members.map(p => ({p, r: replyOf(meal.id, p.id)})).filter(x => x.r.note);

  h += tabs();
  h += `<div class="card" style="text-align:center"><div class="when">${whenText(meal)}</div>
    ${meal.note ? `<div class="note">${ic('announce')}${esc(meal.note)}</div>` : ''}</div>`;

  const thanked = p => replyOf(meal.id, p.id).thanks;
  const face = p => `<div class="person"><div class="avw">${avatar(p)}${thanked(p) ? `<span class="love" title="謝謝爺爺奶奶">${ic('heart')}</span>` : ''}</div>${esc(p.name)}</div>`;
  const otherThanks = S.members.filter(p => !isElder(p) && thanked(p) && !yes.includes(p));
  h += `<div class="card"><div class="count">會回來吃飯 <b>${yes.length}</b> 人</div>
    <div class="people">${yes.map(face).join('') || '<div class="hint" style="font-size:24px">還沒有人回覆</div>'}</div>
    ${otherThanks.length ? `<div class="hint" style="margin-top:12px;font-size:24px">也說謝謝：</div><div class="people">${otherThanks.map(face).join('')}</div>` : ''}
    ${wait.length ? `<div class="hint" style="margin-top:12px;font-size:24px">還沒說：${wait.map(p=>esc(p.name)).join('、')}</div>` : ''}</div>`;

  const wl = Object.entries(wantTally).sort((a,b)=>b[1].length-a[1].length);
  h += `<div class="card wantsec"><h2 style="font-size:32px">${ic('bowl')}孫子想吃</h2>
    ${wl.map(([d, who]) => `<div class="tally"><div>${esc(d)}<span>${who.map(esc).join('、')}</span></div><b>${who.length} 人</b></div>`).join('')}
    ${customs.map(({p, r}) => `<div class="msg">${avatar(p)}<div><b>${esc(p.name)}</b> 還想吃：${esc(r.custom)}</div></div>`).join('')}
    ${!wl.length && !customs.length ? '<div class="hint" style="font-size:24px">還沒有人點菜</div>' : ''}</div>`;

  const tl = Object.entries(takeTally);
  h += `<div class="card takesec"><div class="thanks">謝謝爺爺奶奶<br>填滿冰箱 ${ic('heart')}</div>
    <h2 style="font-size:32px">${ic('takeout')}要帶走的</h2>
    ${tl.map(([d, t]) => `<div class="tally"><div>${esc(d)}<span>${t.who.map(esc).join('、')}</span></div><b>${t.n} 份</b></div>`).join('')
      || '<div class="hint" style="font-size:24px">還沒有人要帶走</div>'}</div>`;

  if (notes.length) h += `<div class="card"><h2 style="font-size:32px">${ic('chat')}孫子說</h2>
    ${notes.map(({p, r}) => `<div class="msg">${avatar(p)}<div><b>${esc(p.name)}</b>：${esc(r.note)}</div></div>`).join('')}</div>`;

  h += `<button class="big plain" onclick="refresh().then(()=>toast('已更新'))">${ic('refresh')}重新看一次</button>
        <button class="big plain" onclick="openCreate()">叫孫子回來吃飯</button></div>`;
  $('#app').innerHTML = h; showCurTab();
}

/* ---------- 第一次設定：手機號碼 → 找回資料，或填名字＋大頭貼 ---------- */
let setupData = null;
const savedPhone = () => { try { return localStorage.getItem('family-meal-phone') || '' } catch(e){ return '' } };
const phoneDigits = x => { let d = String(x || '').replace(/\D/g, ''); if (d.indexOf('886') === 0 && d.length === 12) d = '0' + d.slice(3); return d; };
function openSetup(){ const m = me() || {}; setupData = { step:'form', name:m.name||'', avatar:m.avatar||'', phone: savedPhone() }; mode = 'setup'; render(); }
function renderSetup(){
  if (!setupData) setupData = { step:'phone', name:'', avatar:'', phone:'' };
  const d = setupData, first = !meId;
  const head = `<h1>${first ? `${ic('home')}我們回來了` : '修改我的資料'}</h1>`;
  if (d.step === 'phone') {
    $('#app').innerHTML = head + `
      <div class="hint" style="text-align:center">先輸入你的手機號碼，換手機也找得回自己的資料</div>
      <div class="card">
        <label class="t" style="margin-top:0">你的手機號碼</label>
        <input type="tel" id="ph" inputmode="numeric" autocomplete="tel" value="${esc(d.phone)}" placeholder="例如：0912345678" oninput="setupData.phone=this.value">
        <div class="hint" style="margin-top:8px">只用來找回你的資料，家人看不到你的號碼。</div>
      </div>
      <button class="big go" onclick="lookupPhone()">下一步</button>
      <button class="later" onclick="setupData.step='form';setupData.phone='';renderSetup()">沒有手機號碼，直接登記</button>`;
    return;
  }
  if (d.step === 'found') {
    const f = d.found;
    $('#app').innerHTML = head + `
      <div class="card found">
        <div class="pick">${avatar(f, 'l')}</div>
        <div class="when">歡迎回來，${esc(f.name)}！</div>
        <div class="hint" style="text-align:center">這支號碼已經登記過，按「是我」就會用原本的名字、大頭貼和回覆。</div>
      </div>
      <button class="big go" onclick="useFound()">是我</button>
      <button class="big plain" onclick="setupData.step='phone';setupData.phone='';renderSetup()">不是我，換一個號碼</button>`;
    return;
  }
  $('#app').innerHTML = head + `
    ${first ? '<div class="hint" style="text-align:center">第一次使用，先讓大家認識你</div>' : ''}
    <div class="card">
      <label class="t" style="margin-top:0">1. 你的名字</label>
      <input type="text" id="nm" value="${esc(d.name)}" placeholder="例如：小明" oninput="setupData.name=this.value">
      <label class="t">2. 大頭貼</label>
      <div class="pick">
        ${d.avatar ? `<img class="av" src="${esc(d.avatar)}" alt="">` : `<span class="av">${ic('camera','cam')}</span>`}
        <button class="big plain" style="margin:0" onclick="$('#file').click()">${d.avatar ? '換一張照片' : '上傳照片'}</button>
        ${cropSrc && d.avatar ? `<button class="big plain" style="margin:0" onclick="openCrop()">調整位置和大小</button>` : ''}
      </div>
      ${first ? '' : `<label class="t">3. 手機號碼</label>
      <input type="tel" inputmode="numeric" value="${esc(d.phone)}" placeholder="綁定後換手機也找得回來" oninput="setupData.phone=this.value">
      <div class="hint" style="margin-top:8px">家人看不到你的號碼。</div>`}
    </div>
    <button class="big go" onclick="saveSetup()">完成</button>
    ${first ? `<button class="later" onclick="setupData.step='phone';renderSetup()">回上一步</button>` : `<button class="big no" onclick="mode=null;render()">取消</button>`}`;
}
async function lookupPhone(){
  const ph = phoneDigits(setupData.phone);
  if (ph.length < 8) return toast('請輸入完整的手機號碼');
  setupData.phone = ph; toast('查詢中…');
  try {
    const r = await call('findByPhone', { phone: ph });
    if (r.member) { setupData.found = r.member; setupData.step = 'found'; }
    else setupData.step = 'form';
    renderSetup();
  } catch(e) { toast('連線不穩，再按一次'); }
}
async function useFound(){
  meId = setupData.found.id;
  try { localStorage.setItem('family-meal-me', meId); localStorage.setItem('family-meal-phone', setupData.phone); localStorage.removeItem('push-synced'); } catch(e){}
  mode = null; setupData = null; draft = null; await refresh(); syncSub(); toast(`歡迎回來！`);
}
/* ---------- 大頭貼裁切（像 IG：兩指縮放、拖曳移動，圓框內就是頭像） ---------- */
let crop = null, cropSrc = null;
$('#file').addEventListener('change', e => {
  const f = e.target.files[0]; e.target.value = ''; if (!f) return;
  const url = URL.createObjectURL(f), img = new Image();
  img.onload = () => { cropSrc = img; openCrop(); };
  img.onerror = () => toast('這張照片打不開，換一張試試');
  img.src = url;
});
function openCrop(){
  const img = cropSrc; if (!img) return;
  const V = Math.min(320, window.innerWidth - 60);
  const min = Math.max(V / img.naturalWidth, V / img.naturalHeight);
  crop = { V, min, scale: min, x: (V - img.naturalWidth * min) / 2, y: (V - img.naturalHeight * min) / 2, pts: new Map() };
  $('#sheet').innerHTML = `<h2>調整大頭貼</h2>
    <div class="hint">用兩隻手指放大縮小，拖曳可以移動。圓圈裡面就是頭像。</div>
    <div class="crop-box"><canvas id="cropc" width="${V*2}" height="${V*2}" style="width:${V}px;height:${V}px"></canvas></div>
    <div class="zoom-row">
      <button class="step" onclick="zoomBy(1/1.15)" aria-label="縮小">−</button>
      <input type="range" id="zoom" min="1" max="4" step="0.01" value="1" oninput="zoomTo(this.value)" aria-label="放大縮小">
      <button class="step" onclick="zoomBy(1.15)" aria-label="放大">＋</button>
    </div>
    <button class="big go" onclick="cropDone()">用這張照片</button>
    <button class="big plain" onclick="$('#file').click()">重新選照片</button>
    <button class="big no" onclick="closeMask()">取消</button>`;
  $('#mask').classList.add('show');
  const c = $('#cropc');
  c.addEventListener('pointerdown', ev => { try { c.setPointerCapture(ev.pointerId); } catch(e){} crop.pts.set(ev.pointerId, { x: ev.clientX, y: ev.clientY }); });
  c.addEventListener('pointermove', cropMove);
  ['pointerup','pointercancel','pointerleave'].forEach(t => c.addEventListener(t, ev => crop.pts.delete(ev.pointerId)));
  c.addEventListener('wheel', ev => { ev.preventDefault(); const r = c.getBoundingClientRect(); zoomAt(crop.scale * (ev.deltaY < 0 ? 1.08 : 1/1.08), ev.clientX - r.left, ev.clientY - r.top); }, { passive: false });
  drawCrop();
}
function cropMove(ev){
  if (!crop || !crop.pts.has(ev.pointerId)) return;
  const pts = crop.pts, prev = [...pts.values()].map(p => ({...p}));
  const before = pts.get(ev.pointerId); const was = { ...before };
  before.x = ev.clientX; before.y = ev.clientY;
  if (pts.size === 1) { crop.x += before.x - was.x; crop.y += before.y - was.y; clampCrop(); drawCrop(); }
  else if (pts.size >= 2) {                      // 兩指：依兩指距離縮放，以兩指中間為中心
    const now = [...pts.values()].slice(0, 2);
    const old = prev.slice(0, 2);
    const d0 = Math.hypot(old[0].x - old[1].x, old[0].y - old[1].y), d1 = Math.hypot(now[0].x - now[1].x, now[0].y - now[1].y);
    const r = $('#cropc').getBoundingClientRect();
    const mx = (now[0].x + now[1].x) / 2 - r.left, my = (now[0].y + now[1].y) / 2 - r.top;
    const omx = (old[0].x + old[1].x) / 2 - r.left, omy = (old[0].y + old[1].y) / 2 - r.top;
    crop.x += mx - omx; crop.y += my - omy;
    if (d0 > 0) zoomAt(crop.scale * d1 / d0, mx, my); else { clampCrop(); drawCrop(); }
  }
}
function zoomAt(ns, cx, cy){
  ns = Math.min(crop.min * 4, Math.max(crop.min, ns));
  const k = ns / crop.scale;
  crop.x = cx - (cx - crop.x) * k; crop.y = cy - (cy - crop.y) * k; crop.scale = ns;
  clampCrop(); drawCrop();
  const z = $('#zoom'); if (z) z.value = (crop.scale / crop.min).toFixed(2);
}
function zoomTo(v){ zoomAt(crop.min * Number(v), crop.V / 2, crop.V / 2); }
function zoomBy(f){ zoomAt(crop.scale * f, crop.V / 2, crop.V / 2); }
function clampCrop(){                              // 照片一定要蓋滿整個框
  const w = cropSrc.naturalWidth * crop.scale, h = cropSrc.naturalHeight * crop.scale, V = crop.V;
  crop.x = Math.min(0, Math.max(V - w, crop.x)); crop.y = Math.min(0, Math.max(V - h, crop.y));
}
function drawCrop(){
  const c = $('#cropc'); if (!c) return;
  const g = c.getContext('2d'), V = crop.V, d = 2;
  g.setTransform(d, 0, 0, d, 0, 0); g.clearRect(0, 0, V, V);
  g.imageSmoothingQuality = 'high';
  g.drawImage(cropSrc, crop.x, crop.y, cropSrc.naturalWidth * crop.scale, cropSrc.naturalHeight * crop.scale);
  g.fillStyle = 'rgba(0,0,0,.5)';                  // 圓框外面變暗
  g.beginPath(); g.rect(0, 0, V, V); g.arc(V/2, V/2, V/2 - 4, 0, Math.PI * 2, true); g.fill();
  g.strokeStyle = 'rgba(255,255,255,.95)'; g.lineWidth = 3;
  g.beginPath(); g.arc(V/2, V/2, V/2 - 4, 0, Math.PI * 2); g.stroke();
}
function cropDone(){
  const S = 320, out = document.createElement('canvas'); out.width = out.height = S;
  const g = out.getContext('2d'); g.imageSmoothingQuality = 'high';
  const sx = -crop.x / crop.scale, sy = -crop.y / crop.scale, sw = crop.V / crop.scale;
  g.drawImage(cropSrc, sx, sy, sw, sw, 0, 0, S, S);
  let q = 0.85, data = out.toDataURL('image/jpeg', q);
  while (data.length > 42000 && q > 0.5) { q -= 0.07; data = out.toDataURL('image/jpeg', q); }   // 試算表一格放得下
  setupData.avatar = data; closeMask(); renderSetup();
}
async function saveSetup(){
  const d = setupData;
  if (!d.name.trim()) return toast('請寫上名字');
  const ph = phoneDigits(d.phone);
  if (d.phone && ph.length < 8) return toast('手機號碼好像不完整');
  toast('儲存中…');
  const body = { id: meId, name: d.name.trim(), role: 'kid', avatar: d.avatar };
  if (ph) body.phone = ph;
  let res;
  try { res = await call('saveMember', body); }
  catch(e) {
    if (/phone taken/.test(e.message)) return toast('這支號碼已經有人登記了');
    if (/bad phone/.test(e.message)) return toast('手機號碼好像不對');
    return toast('沒存成功，再按一次');
  }
  meId = res.id;
  try { localStorage.setItem('family-meal-me', meId); if (ph) localStorage.setItem('family-meal-phone', ph); } catch(e){}
  mode = null; setupData = null; await refresh(); syncSub(); toast('好了！');
}

/* ---------- 回覆：每次點選就自動送出 ---------- */
function pickMeal(id){ flush(); curMeal = id; view = 'meal'; draft = null; render(); scrollTo(0,0); }
function goHome(){ flush(); curMeal = null; view = 'home'; draft = null; render(); scrollTo(0,0); }
function showCurTab(){ const t = document.querySelector('.tab.on'); if (t) t.scrollIntoView({ inline:'center', block:'nearest' }); }
function setComing(v){ draft.coming = v; render(); save(true); }
function toggleWant(d){ const w = draft.wants; const i = w.indexOf(d); i>=0 ? w.splice(i,1) : w.push(d);
  if (!draft.coming) draft.coming = 'yes'; render(); save(); }
function stepTake(d, n){ const q = Math.max(0, (draft.takeout[d]||0) + n); if (q) draft.takeout[d] = q; else delete draft.takeout[d]; render(); save(); }
function edit(k, v){ draft[k] = v; save(); }
const customList = c => String(c || '').split(/[、,，\n]+/).map(x => x.trim()).filter(Boolean);
function addCustom(){
  const el = $('#custom'); const items = customList(el.value); if (!items.length) { el.focus(); return; }
  const list = customList(draft.custom); items.forEach(x => { if (!list.includes(x)) list.push(x); });
  draft.custom = list.join('、'); if (!draft.coming) draft.coming = 'yes';
  render(); save(true); const n = $('#custom'); if (n) n.focus();
}
function rmCustom(i){ const list = customList(draft.custom); list.splice(i, 1); draft.custom = list.join('、'); render(); save(true); }
async function sayThanks(){
  draft.thanks = true; save(true); await flush();
  toast('已說謝謝！'); goHome();                  // 回首頁選別的聚餐
}
function save(now){ clearTimeout(pending); pending = setTimeout(flush, now ? 0 : 900); }
async function flush(){
  if (!pending || !draft) return; clearTimeout(pending); pending = null;
  const d = { ...draft, memberId: meId };
  saving = true;
  try {
    await call('reply', d);
    const i = S.replies.findIndex(r => r.mealId===d.mealId && r.memberId===meId);
    const row = { ...d, wants: JSON.stringify(d.wants), takeout: JSON.stringify(d.takeout) };
    i >= 0 ? S.replies[i] = row : S.replies.push(row);
    toast('已送出');
    if (document.activeElement.tagName !== 'INPUT' && document.activeElement.tagName !== 'TEXTAREA') render();
  } catch(e){ toast('沒送出去，再按一次'); }
  finally { saving = false; }
}

/* ---------- 發起聚餐 ---------- */
let createData = null;
function nextSat(){ const d = new Date(); d.setDate(d.getDate() + ((6 - d.getDay() + 7) % 7 || 7)); return todayStr(d); }
function openCreate(){ createData = { date: nextSat(), meal: '晚餐', note: '' }; drawCreate(); $('#mask').classList.add('show'); }
function drawCreate(){
  const c = createData;
  $('#sheet').innerHTML = `<h2>發起聚餐</h2>
    <label class="t">哪一天</label><input type="date" value="${c.date}" min="${todayStr()}" onchange="createData.date=this.value">
    <label class="t">哪一餐</label>
    <div class="seg"><button class="${c.meal==='午餐'?'on':''}" onclick="createData.meal='午餐';drawCreate()">午餐</button>
      <button class="${c.meal==='晚餐'?'on':''}" onclick="createData.meal='晚餐';drawCreate()">晚餐</button></div>
    <label class="t">想說的話（可以不寫）</label>
    <input type="text" value="${esc(c.note)}" placeholder="例如：奶奶生日，大家早點到" oninput="createData.note=this.value">
    <button class="big go" onclick="doCreate()">發起</button>
    <button class="big no" onclick="closeMask()">取消</button>`;
}
async function doCreate(){
  if (!createData.date) return toast('請選日期');
  const res = await call('createMeal', { ...createData, createdBy: PAGE === 'elder' ? 'elder' : meId });
  closeMask(); curMeal = res.id; view = 'meal'; draft = null; await refresh(); toast('已發起！'); scrollTo(0,0);
}
async function delMeal(){
  const m = mealOf(); if (!m) return;
  if (!confirm('確定要取消 ' + shortWhen(m) + ' 這場聚餐嗎？')) return;
  await call('deleteMeal', { id: m.id }); curMeal = null; draft = null; await refresh(); toast('已取消');
}

/* ---------- 編輯菜單 ---------- */
function openMenu(){ drawMenu(); $('#mask').classList.add('show'); }
function menuBlock(title, list, type, ph){
  return `<h2 style="margin-top:18px">${title}</h2>
    ${list.map(d => `<div class="menuitem"><span>${esc(d)}</span><button onclick="rmDish('${esc(d)}','${type}')">刪除</button></div>`).join('')}
    <div style="display:flex;gap:10px;margin-top:12px"><input type="text" id="new-${type}" placeholder="${ph}">
    <button class="step" style="flex:none;width:72px;height:auto;border-radius:14px;font-size:24px" onclick="addDish('${type}')">加入</button></div>`;
}
function drawMenu(){
  $('#sheet').innerHTML = `<h2>編輯菜單</h2><div class="hint">爺爺奶奶的拿手菜都放進來</div>
    ${menuBlock(`${ic('bowl')}孫子想吃`, S.menu, 'want', '例如：麻油雞')}
    ${menuBlock(`${ic('takeout')}外帶區`, S.takeMenu, 'take', '例如：蘿蔔糕')}
    <button class="big no" style="margin-top:22px" onclick="closeMask()">完成</button>`;
}
async function addDish(type){ const v = $('#new-'+type).value.trim(); if (!v) return;
  await call('addDish', { name: v, type }); await refresh(); drawMenu(); toast('已加入'); }
async function rmDish(d, type){ await call('removeDish', { name: d, type }); await refresh(); drawMenu(); }
function closeMask(){ $('#mask').classList.remove('show'); }
$('#mask').addEventListener('click', e => { if (e.target.id === 'mask') closeMask(); });


/* ================= 手機通知 ================= */
const UA = navigator.userAgent;
const IS_IOS = /iPhone|iPad|iPod/.test(UA) || (/Macintosh/.test(UA) && navigator.maxTouchPoints > 1);
const IN_APP = /Line\/|FBAN|FBAV|Instagram|MicroMessenger/i.test(UA);
const STANDALONE = (window.matchMedia && matchMedia('(display-mode: standalone)').matches) || navigator.standalone === true;
const PUSH_OK = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
let pushState = 'checking', pushSub = null, pushKey = '';
const SHARE_SVG = '<svg class="share" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v12M7.5 7.5 12 3l4.5 4.5M5 11v8.5A1.5 1.5 0 0 0 6.5 21h11a1.5 1.5 0 0 0 1.5-1.5V11" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';

function b64uToBytes(s){ s = s.replace(/-/g,'+').replace(/_/g,'/'); while (s.length % 4) s += '='; return Uint8Array.from(atob(s), c => c.charCodeAt(0)); }
async function serverKey(){
  if (pushKey) return pushKey;
  const r = await fetch(window.PUSH_URL.replace(/\/$/, '') + '/vapid-public');
  pushKey = (await r.json()).publicKey;
  return pushKey;
}
function sameKey(sub, key){
  try {
    const a = new Uint8Array(sub.options.applicationServerKey), b = b64uToBytes(key);
    return a.length === b.length && a.every((x, i) => x === b[i]);
  } catch(e) { return true; }                       // 瀏覽器不支援比對時就當作相同
}
function pushDismissed(){ try { return Number(localStorage.getItem('push-later') || 0) > Date.now(); } catch(e){ return false; } }

async function initPush(){
  if (IN_APP) { pushState = 'inapp'; return render(); }
  if (!PUSH_OK || !window.PUSH_URL) { pushState = (IS_IOS && !STANDALONE) ? 'ios-home' : 'unsupported'; return render(); }
  let reg;
  try { reg = await navigator.serviceWorker.register('sw.js'); } catch(e) { pushState = 'unsupported'; return render(); }
  try { pushSub = await reg.pushManager.getSubscription(); } catch(e) { pushSub = null; }
  if (pushSub) {                                   // 通知服務換過金鑰時，舊的訂閱要重新開
    try {
      const key = await serverKey();
      if (!sameKey(pushSub, key)) {
        const old = pushSub.endpoint; await pushSub.unsubscribe(); pushSub = null;
        call('unsubscribe', { endpoint: old }).catch(()=>{});
        try { localStorage.removeItem('push-synced') } catch(e){}
      }
    } catch(e) {}
  }
  if (pushSub && Notification.permission === 'granted') {
    pushState = 'on';
    syncSub();                                     // 名字或身分換了也會更新
  } else pushState = Notification.permission === 'denied' ? 'denied' : 'default';
  render();
}
function subPayload(){
  const j = pushSub.toJSON();
  return { endpoint: j.endpoint, p256dh: j.keys.p256dh, auth: j.keys.auth,
           role: PAGE === 'elder' ? 'elder' : 'kid', memberId: PAGE === 'elder' ? '' : (meId || '') };
}
function syncSub(){
  if (!pushSub) return;
  const p = subPayload(), key = p.endpoint + '|' + p.role + '|' + p.memberId;
  try { if (localStorage.getItem('push-synced') === key) return; } catch(e){}
  call('subscribe', p).then(() => { try { localStorage.setItem('push-synced', key) } catch(e){} }).catch(()=>{});
}
async function enablePush(){
  try {
    const perm = await Notification.requestPermission();      // 一定要在按下按鈕時才問
    if (perm !== 'granted') { pushState = perm === 'denied' ? 'denied' : 'default'; return render(); }
    const reg = await navigator.serviceWorker.ready;
    pushSub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64uToBytes(await serverKey()) });
    try { localStorage.removeItem('push-synced') } catch(e){}
    await call('subscribe', subPayload());
    try { localStorage.setItem('push-synced', subPayload().endpoint + '|' + subPayload().role + '|' + subPayload().memberId) } catch(e){}
    pushState = 'on'; render(); toast('通知已開啟');
    call('testPush', { endpoint: pushSub.endpoint }).catch(()=>{});
  } catch(e) { toast('沒有開成功，再按一次'); }
}
async function testPush(){
  if (!pushSub) return;
  try { await call('testPush', { endpoint: pushSub.endpoint }); toast('已送出，幾秒內會收到'); } catch(e){ toast('沒送出去，再按一次'); }
}
function pushLater(){ try { localStorage.setItem('push-later', String(Date.now() + 7 * 864e5)) } catch(e){} render(); }
function copyLink(){
  const u = location.href.split('?')[0];
  (navigator.clipboard ? navigator.clipboard.writeText(u) : Promise.reject()).then(() => toast('網址已複製'), () => prompt('長按複製這個網址', u));
}
function pushCard(){
  const who = PAGE === 'elder' ? '孫子們要回來吃飯' : '有人約回家吃飯';
  if (pushState === 'on') return `<div class="push-on">手機通知已開啟<button onclick="testPush()">傳一則測試通知</button></div>`;
  if (pushState === 'checking' || pushState === 'unsupported' || pushDismissed()) return '';
  let inner = '';
  if (pushState === 'default') inner = `
    <p>${who}、或聚餐前一天，手機會跳出提醒。</p>
    <button class="big go" onclick="enablePush()">開啟通知</button>`;
  else if (pushState === 'ios-home') inner = `
    <p>iPhone 要先把網站加到主畫面，才能收到通知。只要做一次：</p>
    <ol class="steps">
      <li>點畫面下方的分享按鈕 ${SHARE_SVG}</li>
      <li>往下滑，點「加入主畫面」</li>
      <li>點右上角的「加入」</li>
      <li>回到主畫面，點「我們回來了」圖示打開，再按「開啟通知」</li>
    </ol>
    <p class="hint">要用 Safari 打開這個網址才看得到分享按鈕。</p>`;
  else if (pushState === 'inapp') inner = `
    <p>在 LINE 裡打開的網頁收不到通知。請改用 ${IS_IOS ? 'Safari' : 'Chrome'} 打開這個網址。</p>
    <button class="big plain" onclick="copyLink()">複製網址</button>
    <p class="hint">${IS_IOS ? '或點右下角的「⋯」，選「用 Safari 開啟」。' : '或點右上角的「⋮」，選「用預設瀏覽器開啟」。'}</p>`;
  else if (pushState === 'denied') inner = `
    <p>這支手機把通知關掉了。</p>
    <p class="hint">${IS_IOS ? '請到「設定 → 通知 → 我們回來了」，打開「允許通知」。' : '請點網址列左邊的圖示 → 權限 → 通知 → 允許。'}</p>`;
  return `<div class="card push-card"><h2>${ic('announce')}手機通知</h2>${inner}
    <button class="later" onclick="pushLater()">以後再說</button></div>`;
}

/* ---------- 啟動與自動更新 ---------- */
refresh();
initPush();
setInterval(() => {
  const a = document.activeElement;
  if ((PAGE === 'kid' && mode === 'setup') || pending || $('#mask').classList.contains('show') || (a && /INPUT|TEXTAREA/.test(a.tagName))) return;
  refresh();
}, 20000);
