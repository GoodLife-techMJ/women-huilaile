/**
 * 我們回來了 — 家庭點餐系統（Google Apps Script 後端）
 *
 * 這支程式只負責「存取資料」，網頁放在 GitHub Pages。
 * 安裝：
 * 1. 到 script.google.com 新增專案（或從試算表的 擴充功能 → Apps Script）
 * 2. 把這個檔案的內容貼到 Code.gs（取代原本的內容），並把下面的 SHEET_ID 改成你的試算表
 * 3. 部署 → 新增部署作業 → 類型選「網頁應用程式」
 *    執行身分：我　／　誰可以存取：所有人
 * 4. 複製網址（結尾是 /exec），貼到網站的 config.js
 */

// 存資料的試算表 ID（試算表網址 /d/ 和 /edit 中間那串）。留空白則使用綁定的試算表。
const SHEET_ID = '17dJTnEpSz6gjT2s8Y34hFBIC53_CNpfxiYZXG6YqtMk';

const SHEETS = {
  Members: ['id', 'name', 'role', 'avatar', 'created', 'phone'],   // phone 只用來找回自己的資料，不會傳給網站
  Meals:   ['id', 'date', 'meal', 'note', 'createdBy', 'created'],
  Replies: ['mealId', 'memberId', 'coming', 'wants', 'custom', 'takeout', 'note', 'updated', 'thanks'],
  Menu:    ['name', 'type'],  // type: want = 孫子想吃, take = 外帶區
  Subs:    ['endpoint', 'p256dh', 'auth', 'role', 'memberId', 'created']   // 手機通知的訂閱
};
// 通知服務用的設定放在「專案設定 → 指令碼屬性」，不寫在程式裡：
//   WORKER_URL  Cloudflare Worker 的網址（例如 https://women-huilaile-push.xxx.workers.dev）
//   SECRET      和 Worker 共用的通關密碼：不用自己填，在編輯器執行一次 pairPushService() 會自動產生並配對
function prop_(k) { return PropertiesService.getScriptProperties().getProperty(k) || ''; }
function checkSecret_(p) { const s = prop_('SECRET'); if (!s || p.secret !== s) throw new Error('forbidden'); }
function notify_(kind, mealId, endpoint) {
  const url = prop_('WORKER_URL'), secret = prop_('SECRET');
  if (!url || !secret) return;
  try {
    UrlFetchApp.fetch(url.replace(/\/$/, '') + '/notify', { method: 'post', contentType: 'application/json',
      payload: JSON.stringify({ secret, kind, mealId, endpoint }), muteHttpExceptions: true });
  } catch (e) {}
}
// 在編輯器選這個函式按「執行」一次：自動產生通關密碼並和通知服務配對（密碼不會顯示出來）
function pairPushService() {
  const url = prop_('WORKER_URL');
  if (!url) throw new Error('請先在指令碼屬性設定 WORKER_URL');
  let secret = prop_('SECRET');
  if (!secret) {
    secret = Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, '');
    PropertiesService.getScriptProperties().setProperty('SECRET', secret);
  }
  const r = UrlFetchApp.fetch(url.replace(/\/$/, '') + '/pair', { method: 'post', contentType: 'application/json',
    payload: JSON.stringify({ secret }), muteHttpExceptions: true });
  Logger.log('配對結果：' + r.getResponseCode() + ' ' + r.getContentText());
}
const DEFAULT_WANT = ['茭白筍炒絞肉', '毛豆炒絞肉', '苦瓜鑲肉', '辣牛肉', '蘿蔔滷牛肉', '蒜苗炒香腸或臘肉', '馬鈴薯炒蕃茄', '蕃茄豆腐', '爺爺牌滷蛋'];
const DEFAULT_TAKE = ['高麗菜水餃', '韭菜水餃', '豆乾', '酸菜（煮酸菜麵版）', '酸菜（辣）', '辣牛肉'];

function doGet() {
  return json_({ ok: true, msg: '我們回來了 API 運作中' });
}

function doPost(e) {
  try {
    const body = JSON.parse(e.postData.contents);
    return json_(run_(body.action, body.payload));
  } catch (err) {
    return json_({ error: String(err && err.message || err) });
  }
}

function json_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}

function sh_(name) {
  const ss = SHEET_ID ? SpreadsheetApp.openById(SHEET_ID) : SpreadsheetApp.getActive();
  let s = ss.getSheetByName(name);
  if (!s) {
    s = ss.insertSheet(name);
    s.appendRow(SHEETS[name]);
    s.getRange('A:Z').setNumberFormat('@');           // 全部存成文字，避免日期被自動轉換
    if (name === 'Menu') {
      DEFAULT_WANT.forEach(d => s.appendRow([d, 'want']));
      DEFAULT_TAKE.forEach(d => s.appendRow([d, 'take']));
    }
  } else if (!sh_.checked[name]) {                     // 舊的工作表缺欄位時自動補上（例如新增的 phone）
    const head = s.getRange(1, 1, 1, Math.max(1, s.getLastColumn())).getValues()[0].map(String);
    const missing = SHEETS[name].filter(k => head.indexOf(k) < 0);
    if (missing.length) s.getRange(1, head.length + 1, 1, missing.length).setValues([missing]);
    if (missing.length) s.getRange('A:Z').setNumberFormat('@');
  }
  sh_.checked[name] = true;
  return s;
}

sh_.checked = {};
function phone_(x) {                                  // 只留數字；+886 9xx → 09xx
  let d = String(x || '').replace(/\D/g, '');
  if (d.indexOf('886') === 0 && d.length === 12) d = '0' + d.slice(3);
  if (d.length === 9 && d[0] === '9') d = '0' + d;   // 試算表把 09xx 當數字存、吃掉開頭的 0 時補回來
  return d.length >= 8 && d.length <= 15 ? d : '';
}
function publicMember_(m) { return { id: m.id, name: m.name, role: m.role, avatar: m.avatar, created: m.created }; }

function rows_(name) {
  const v = sh_(name).getDataRange().getValues();
  const h = v.shift();
  return v.map(r => {
    const o = {};
    h.forEach((k, i) => {
      let x = r[i];
      if (x instanceof Date) x = Utilities.formatDate(x, 'Asia/Taipei', 'yyyy-MM-dd');
      o[k] = String(x);
    });
    return o;
  });
}

function findRow_(name, test) {
  const s = sh_(name);
  const v = s.getDataRange().getValues();
  const h = v[0];
  for (let i = 1; i < v.length; i++) {
    const o = {};
    h.forEach((k, j) => o[k] = String(v[i][j]));
    if (test(o)) return { sheet: s, row: i + 1, header: h };
  }
  return { sheet: s, row: 0, header: h };
}

function writeRow_(name, obj, test) {
  const f = findRow_(name, test);
  const vals = f.header.map(k => obj[k] === undefined ? '' : String(obj[k]));
  if (f.row) f.sheet.getRange(f.row, 1, 1, vals.length).setValues([vals]);
  else f.sheet.appendRow(vals);
}

function today_() { return Utilities.formatDate(new Date(), 'Asia/Taipei', 'yyyy-MM-dd'); }
function newId_() { return Utilities.getUuid().slice(0, 8); }

const H = {
  state() {
    const t = today_();
    const meals = rows_('Meals').filter(m => m.date >= t).sort((a, b) => (a.date + a.meal).localeCompare(b.date + b.meal));
    const ids = meals.map(m => m.id);
    return {
      members: rows_('Members').map(publicMember_),
      menu: rows_('Menu').filter(r => r.name && r.type !== 'take').map(r => r.name),
      takeMenu: rows_('Menu').filter(r => r.name && r.type === 'take').map(r => r.name),
      meals,
      replies: rows_('Replies').filter(r => ids.indexOf(r.mealId) >= 0)
    };
  },
  saveMember(p) {
    const all = rows_('Members');
    const id = p.id || newId_();
    const old = all.find(m => m.id === id) || {};
    const phone = p.phone !== undefined ? phone_(p.phone) : phone_(old.phone);
    if (p.phone && !phone) throw new Error('bad phone');
    if (phone && all.some(m => m.id !== id && phone_(m.phone) === phone)) throw new Error('phone taken');
    sh_('Members').getRange('A:Z').setNumberFormat('@');   // 當文字存，電話開頭的 0 才不會被吃掉
    writeRow_('Members', {
      id, name: p.name, role: p.role,
      avatar: p.avatar || old.avatar || '',
      created: old.created || new Date().toISOString(),
      phone
    }, o => o.id === id);
    return { id };
  },
  findByPhone(p) {
    const phone = phone_(p.phone);
    if (!phone) return {};
    const m = rows_('Members').find(x => x.phone && phone_(x.phone) === phone);
    return m ? { member: publicMember_(m) } : {};
  },
  createMeal(p) {
    const dup = rows_('Meals').find(m => m.date === p.date && m.meal === p.meal);
    if (dup) return { id: dup.id };
    const id = newId_();
    writeRow_('Meals', { id, date: p.date, meal: p.meal, note: p.note || '', createdBy: p.createdBy, created: new Date().toISOString() }, () => false);
    notify_('new', id);
    return { id };
  },
  deleteMeal(p) {
    const f = findRow_('Meals', o => o.id === p.id);
    if (f.row) f.sheet.deleteRow(f.row);
    return {};
  },
  reply(p) {
    writeRow_('Replies', {
      mealId: p.mealId, memberId: p.memberId, coming: p.coming || '',
      wants: JSON.stringify(p.wants || []), custom: p.custom || '',
      takeout: JSON.stringify(p.takeout || {}), note: p.note || '',
      thanks: p.thanks ? 'yes' : '', updated: new Date().toISOString()
    }, o => o.mealId === p.mealId && o.memberId === p.memberId);
    return {};
  },
  addDish(p) {
    const n = String(p.name || '').trim(), t = p.type === 'take' ? 'take' : 'want';
    if (n && rows_('Menu').every(r => !(r.name === n && r.type === t))) sh_('Menu').appendRow([n, t]);
    return {};
  },
  subscribe(p) {
    const e = String(p.endpoint || '');
    if (!/^https:\/\//.test(e)) throw new Error('bad endpoint');
    writeRow_('Subs', { endpoint: e, p256dh: p.p256dh, auth: p.auth, role: p.role === 'elder' ? 'elder' : 'kid',
      memberId: p.memberId || '', created: new Date().toISOString() }, o => o.endpoint === e);
    return { ok: true };
  },
  unsubscribe(p) {
    let list = [];
    if (p.endpoints) { checkSecret_(p); list = p.endpoints; }    // 通知服務清掉失效的裝置
    else if (p.endpoint) list = [p.endpoint];                    // 手機自己取消
    list.forEach(e => { const f = findRow_('Subs', o => o.endpoint === e); if (f.row) f.sheet.deleteRow(f.row); });
    return { ok: true };
  },
  testPush(p) {
    if (p.endpoint) notify_('test', '', String(p.endpoint));
    return { ok: true };
  },
  pushData(p) {
    checkSecret_(p);
    return { state: H.state(), subs: rows_('Subs') };
  },
  removeDish(p) {
    const t = p.type === 'take' ? 'take' : 'want';
    const f = findRow_('Menu', o => o.name === p.name && (o.type === 'take' ? 'take' : 'want') === t);
    if (f.row) f.sheet.deleteRow(f.row);
    return {};
  }
};

function run_(action, payload) {
  if (!H[action]) throw new Error('unknown action ' + action);
  if (action === 'state') return H.state();
  if (action === 'pushData') return H.pushData(payload || {});
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    return H[action](payload || {});
  } finally {
    lock.releaseLock();
  }
}
