/**
 * 我們回來了 — 通知服務（Cloudflare Worker）
 * 定時讀 Google 試算表的資料，用網頁推播（Web Push）通知爺爺奶奶和孫子。
 *
 * 不需要手動輸入任何密碼：
 *  - 推播金鑰：第一次使用時自己產生，存在 KV（綁定名稱 KV），公鑰由 /vapid-public 提供給網站
 *  - 通關密碼：Apps Script 執行一次 pairPushService()，自動產生並送到 /pair（只接受第一次）
 * 一般變數：GAS_URL、SITE_URL、VAPID_SUBJECT
 * 排程（Cron Triggers，UTC）：0 12 * * *（台灣 20:00）、0 1 * * *（09:00）、0 7 * * *（15:00）
 */
const CRON_KIND = { '0 12 * * *': 'eve', '0 1 * * *': 'lunch', '0 7 * * *': 'dinner' };

const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Content-Type' };

export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    if (req.method === 'OPTIONS') return new Response(null, { headers: CORS });
    if (url.pathname === '/vapid-public') {
      const v = await getVapid(env);
      return Response.json({ publicKey: v.publicKey }, { headers: { ...CORS, 'Cache-Control': 'public, max-age=300' } });
    }
    if (req.method === 'POST' && url.pathname === '/pair') {
      let body = {}; try { body = await req.json(); } catch (e) {}
      const s = String(body.secret || '');
      if (s.length < 24) return Response.json({ error: 'secret too short' }, { status: 400 });
      const cur = await getSecret(env);
      if (cur && cur !== s) return Response.json({ error: 'already paired' }, { status: 409 });
      if (!cur) await env.KV.put('secret', s);
      return Response.json({ ok: true });
    }
    if (req.method === 'POST' && url.pathname === '/notify') {
      let body = {}; try { body = await req.json(); } catch (e) {}
      const secret = await getSecret(env);
      if (!secret || body.secret !== secret) return new Response('forbidden', { status: 403 });
      ctx.waitUntil(run(env, body.kind || 'new', body.mealId, body.endpoint));
      return Response.json({ ok: true });
    }
    if (url.pathname === '/status') {
      const out = { paired: !!(await getSecret(env)), vapid: !!(await env.KV.get('vapid')) };
      if (out.paired) {
        try { const d = await gas(env, 'pushData'); out.gas = 'ok'; out.subscriptions = d.subs.length; out.meals = d.state.meals.length; }
        catch (e) { out.gas = String(e.message || e); }
      }
      return Response.json(out, { headers: CORS });
    }
    return new Response('我們回來了 通知服務運作中', { headers: { 'content-type': 'text/plain; charset=utf-8' } });
  },
  async scheduled(event, env, ctx) {
    const kind = CRON_KIND[event.cron];
    if (kind) ctx.waitUntil(run(env, kind));
  }
};

async function getSecret(env) { return env.SECRET || (await env.KV.get('secret')) || ''; }

// 推播金鑰：第一次用時產生並存起來
async function getVapid(env) {
  const saved = await env.KV.get('vapid', 'json');
  if (saved) return saved;
  const kp = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const jwk = await crypto.subtle.exportKey('jwk', kp.privateKey);
  const raw = new Uint8Array(await crypto.subtle.exportKey('raw', kp.publicKey));
  const v = { publicKey: b64u(raw), privateJwk: { kty: 'EC', crv: 'P-256', x: jwk.x, y: jwk.y, d: jwk.d } };
  await env.KV.put('vapid', JSON.stringify(v));
  return v;
}

/* ---------------- 要通知什麼 ---------------- */
const WEEK = ['日', '一', '二', '三', '四', '五', '六'];
function twDate(offsetDays = 0) {
  const d = new Date(Date.now() + 8 * 3600e3 + offsetDays * 864e5);
  return d.toISOString().slice(0, 10);
}
function whenText(m) {
  const [, mo, da] = m.date.split('-').map(Number);
  const w = new Date(m.date + 'T00:00:00Z').getUTCDay();
  return `${mo}/${da}（${WEEK[w]}）${m.meal}`;
}
const parse = (s, d) => { try { return JSON.parse(s || 'null') ?? d; } catch (e) { return d; } };

export function buildMessages(data, kind, mealId, siteUrl, endpoint) {
  const { members, meals, replies } = data.state;
  const subs = data.subs;
  const name = id => (members.find(m => m.id === id) || {}).name || '';
  const kids = members.filter(m => m.role !== 'elder');
  const replyOf = (mid, kid) => replies.find(r => r.mealId === mid && r.memberId === kid);
  const out = [];
  const add = (sub, title, body, elder) => out.push({ sub, payload: { title, body, url: siteUrl + (elder ? 'grandparents.html' : ''), tag: 'meal' } });

  const summary = m => {
    const yes = kids.filter(k => (replyOf(m.id, k.id) || {}).coming === 'yes').map(k => k.name);
    const take = {};
    kids.forEach(k => { const r = replyOf(m.id, k.id); if (r) Object.entries(parse(r.takeout, {})).forEach(([d, q]) => { if (q > 0) take[d] = (take[d] || 0) + q; }); });
    const takeText = Object.entries(take).map(([d, q]) => `${d} ${q} 份`).join('、');
    return { yes, takeText };
  };

  if (kind === 'test') {
    subs.filter(s => !endpoint || s.endpoint === endpoint)
      .forEach(s => add(s, '我們回來了', '通知設定成功！之後有聚餐會在這裡提醒你。', s.role === 'elder'));
    return out;
  }
  if (kind === 'new') {
    const m = meals.find(x => x.id === mealId); if (!m) return out;
    const who = m.createdBy === 'elder' ? '爺爺奶奶' : (name(m.createdBy) || '家人');
    subs.forEach(s => {
      if (s.memberId && s.memberId === m.createdBy) return;
      if (s.role === 'elder') add(s, '有新的聚餐', `${who}約大家 ${whenText(m)} 回來吃飯`, true);
      else add(s, `${who}約大家回家吃飯`, `${whenText(m)}，你要回來吃嗎？點這裡回覆`, false);
    });
    return out;
  }
  let targets = [];
  if (kind === 'eve') targets = meals.filter(m => m.date === twDate(1));
  if (kind === 'lunch') targets = meals.filter(m => m.date === twDate(0) && m.meal === '午餐');
  if (kind === 'dinner') targets = meals.filter(m => m.date === twDate(0) && m.meal === '晚餐');
  targets.forEach(m => {
    const { yes, takeText } = summary(m);
    const day = kind === 'eve' ? '明天' : '今天';
    subs.forEach(s => {
      if (s.role === 'elder') {
        let body = yes.length ? `${yes.length} 人要回來：${yes.join('、')}` : '目前還沒有人說要回來';
        if (takeText) body += `。要帶走：${takeText}`;
        add(s, `${day}${m.meal}`, body, true);
      } else {
        const r = replyOf(m.id, s.memberId);
        if (!r || !r.coming) add(s, `${day}${m.meal}要回來吃嗎？`, `${whenText(m)}，你還沒回覆喔，爺爺奶奶在等你`, false);
        else if (r.coming === 'yes' && kind !== 'eve') add(s, `${day}${m.meal}記得回家吃飯`, `爺爺奶奶在等你！${yes.length} 人會回來`, false);
      }
    });
  });
  return out;
}

async function gas(env, action, payload = {}) {
  const r = await fetch(env.GAS_URL, {
    method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify({ action, payload: { ...payload, secret: await getSecret(env) } }), redirect: 'follow'
  });
  const j = await r.json();
  if (j.error) throw new Error(j.error);
  return j;
}

async function run(env, kind, mealId, endpoint) {
  const data = await gas(env, 'pushData');
  const vapid = await getVapid(env);
  const msgs = buildMessages(data, kind, mealId, env.SITE_URL, endpoint);
  const gone = [];
  let sent = 0;
  for (const { sub, payload } of msgs) {
    try {
      const status = await sendPush(sub, JSON.stringify(payload), vapid, env.VAPID_SUBJECT);
      if (status === 404 || status === 410) gone.push(sub.endpoint);
      else if (status < 300) sent++;
    } catch (e) { /* 單一裝置失敗不影響其他人 */ }
  }
  if (gone.length) await gas(env, 'unsubscribe', { endpoints: gone });
  return { kind, messages: msgs.length, sent, removed: gone.length };
}

/* ---------------- Web Push（RFC 8291 + VAPID RFC 8292） ---------------- */
const enc = new TextEncoder();
export function b64u(buf) {
  const s = btoa(String.fromCharCode(...new Uint8Array(buf)));
  return s.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
export function unb64u(s) {
  s = s.replace(/-/g, '+').replace(/_/g, '/'); while (s.length % 4) s += '=';
  return Uint8Array.from(atob(s), c => c.charCodeAt(0));
}
const concat = (...a) => { const o = new Uint8Array(a.reduce((n, x) => n + x.length, 0)); let i = 0; a.forEach(x => { o.set(x, i); i += x.length; }); return o; };

async function hkdf(salt, ikm, info, len) {
  const key = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, key, len * 8));
}

export async function encryptPayload(p256dh, authSecret, plaintext) {
  const uaPublic = unb64u(p256dh), auth = unb64u(authSecret);
  const as = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const asPublic = new Uint8Array(await crypto.subtle.exportKey('raw', as.publicKey));
  const uaKey = await crypto.subtle.importKey('raw', uaPublic, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const ecdh = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: uaKey }, as.privateKey, 256));
  const ikm = await hkdf(auth, ecdh, concat(enc.encode('WebPush: info\0'), uaPublic, asPublic), 32);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdf(salt, ikm, enc.encode('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(salt, ikm, enc.encode('Content-Encoding: nonce\0'), 12);
  const key = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, key, concat(enc.encode(plaintext), new Uint8Array([2]))));
  const header = new Uint8Array(21); header.set(salt, 0); new DataView(header.buffer).setUint32(16, 4096); header[20] = 65;
  return concat(header, asPublic, ct);
}

export async function vapidAuth(endpoint, vapid, subject) {
  const key = await crypto.subtle.importKey('jwk', { ...vapid.privateJwk, ext: true }, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const head = b64u(enc.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const claims = b64u(enc.encode(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: subject })));
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, enc.encode(head + '.' + claims));
  return `vapid t=${head}.${claims}.${b64u(sig)}, k=${vapid.publicKey}`;
}

export async function sendPush(sub, payload, vapid, subject) {
  const body = await encryptPayload(sub.p256dh, sub.auth, payload);
  const r = await fetch(sub.endpoint, {
    method: 'POST',
    headers: { Authorization: await vapidAuth(sub.endpoint, vapid, subject), 'Content-Encoding': 'aes128gcm',
      'Content-Type': 'application/octet-stream', TTL: '86400', Urgency: 'high' },
    body
  });
  return r.status;
}
