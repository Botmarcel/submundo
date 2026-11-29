import express from 'express';
import pg from 'pg';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const {
  DATABASE_URL, ADMIN_TOKEN, SITE_URL = 'http://localhost:3000',
  TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID, TELEGRAM_ADMIN_CHAT_ID, GOOGLE_CLIENT_ID, ADMIN_EMAILS, GOOGLE_ALLOWED_EMAILS,
  PORT = 3000, NODE_ENV,
} = process.env;
const prod = NODE_ENV === 'production';

if (!DATABASE_URL) { console.error('Falta DATABASE_URL'); process.exit(1); }
if (!ADMIN_TOKEN || ADMIN_TOKEN.length < 16) { console.error('ADMIN_TOKEN precisa ter 16+ caracteres'); process.exit(1); }

const pool = new pg.Pool({ connectionString: DATABASE_URL });
await pool.query(fs.readFileSync(path.join(here, 'schema.sql'), 'utf8'));

/* ---------- utilidades ---------- */
const sha = s => crypto.createHash('sha256').update(s).digest('hex');
const ALPHA = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const newCode = () => 'SUB' + [...crypto.randomBytes(5)].map(b => ALPHA[b % ALPHA.length]).join('');
const newKey = () => 'ZH' + [...crypto.randomBytes(10)].map(b => ALPHA[b % ALPHA.length]).join('');
const wrap = fn => (req, res) => fn(req, res).catch(e => { console.error(e); res.status(500).json({ error: 'Erro interno' }); });
const num = v => (v === '' || v == null ? NaN : Number(String(v).replace(',', '.')));
const str = (v, min, max) => { const s = String(v ?? '').trim(); return s.length >= min && s.length <= max ? s : null; };

function readCookie(req, name) {
  for (const part of (req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return null;
}

const hits = new Map();
const limit = (max, windowMs) => (req, res, next) => {
  const k = req.path + '|' + req.ip, now = Date.now();
  const h = hits.get(k);
  if (!h || h.reset < now) hits.set(k, { n: 1, reset: now + windowMs });
  else if (++h.n > max) return res.status(429).json({ error: 'Muitas tentativas. Espere alguns minutos.' });
  next();
};
setInterval(() => { const now = Date.now(); for (const [k, h] of hits) if (h.reset < now) hits.delete(k); }, 60_000).unref();

async function tg(chat, text) {
  if (!TELEGRAM_BOT_TOKEN || !chat) return;
  try {
    await fetch(`https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/sendMessage`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ chat_id: chat, text, disable_web_page_preview: true }),
    });
  } catch (e) { console.error('telegram:', e.message); }
}

const brl = n => 'R$ ' + Number(n).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/* ---------- alertas de preço ---------- */
let checking = false;
async function checkAlerts() {
  if (checking) return; checking = true;
  try {
    const { rows: offers } = await pool.query('select id,title,price_to from offers where active and ends_at > now()');
    const { rows: alerts } = await pool.query('select id,offer_id,product,target_price,contact from alerts where triggered_at is null');
    for (const a of alerts) {
      const o = offers.find(o => (a.offer_id ? a.offer_id === o.id : o.title.toLowerCase().includes(a.product.toLowerCase()))
        && Number(o.price_to) <= Number(a.target_price));
      if (!o) continue;
      await pool.query('update alerts set triggered_at = now(), offer_id = $2 where id = $1', [a.id, o.id]);
      await tg(TELEGRAM_ADMIN_CHAT_ID, `🔔 Alerta disparou\n${o.title} chegou a ${brl(o.price_to)} (meta ${brl(a.target_price)})\nAvisar: ${a.contact}`);
    }
  } finally { checking = false; }
}
setInterval(() => checkAlerts().catch(console.error), 5 * 60_000).unref();

/* ---------- app ---------- */
const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use(express.json({ limit: '20kb' }));
app.use((req, res, next) => {
  res.set({ 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'strict-origin-when-cross-origin', 'X-Frame-Options': 'DENY' });
  if (req.path.startsWith('/admin') || req.path.startsWith('/api')) res.set({ 'X-Robots-Tag': 'noindex', 'Cache-Control': 'no-store' });
  next();
});

const indexHtml = fs.readFileSync(path.join(here, 'public/index.html'), 'utf8').replaceAll('{{SITE_URL}}', SITE_URL.replace(/\/$/, ''));
app.get('/', (req, res) => res.type('html').send(indexHtml));
app.get('/admin', (req, res) => res.sendFile(path.join(here, 'public/admin.html')));
app.get('/robots.txt', (req, res) => res.type('text').send('User-agent: *\nDisallow: /api\nDisallow: /admin\nDisallow: /go\n'));
app.use(express.static(path.join(here, 'public'), { index: false, maxAge: '7d' }));

/* sessão de membro */
async function member(req, res, next) {
  const t = readCookie(req, 'sd_s');
  if (!t) return res.status(401).json({ error: 'Sem acesso' });
  const { rows } = await pool.query('select member_id from sessions where token_hash = $1', [sha(t)]);
  if (!rows[0]) return res.status(401).json({ error: 'Sem acesso' });
  req.memberId = rows[0].member_id; next();
}
const m = [(req, res, next) => member(req, res, next).catch(e => { console.error(e); res.status(500).json({ error: 'Erro interno' }); })];

/* ---------- API do clube ---------- */
app.post('/api/access', limit(10, 10 * 60_000), wrap(async (req, res) => {
  const code = String(req.body?.code ?? '').trim().toUpperCase();
  const bad = () => res.status(404).json({ error: 'Código inválido ou já usado. Peça um convite a quem já está dentro.' });
  if (!/^[A-Z0-9]{3,24}$/.test(code)) return bad();
  const { rows: [own] } = await pool.query('select id from members where access_key = $1', [code]);
  if (own) {
    const tk = crypto.randomBytes(32).toString('hex');
    await pool.query('insert into sessions (token_hash, member_id) values ($1, $2)', [sha(tk), own.id]);
    res.setHeader('Set-Cookie', `sd_s=${tk}; HttpOnly; Path=/; Max-Age=${60 * 60 * 24 * 365}; SameSite=Lax${prod ? '; Secure' : ''}`);
    return res.json({ ok: true });
  }
  const c = await pool.connect();
  try {
    await c.query('begin');
    const { rows } = await c.query('select * from invite_codes where code = $1 for update', [code]);
    const inv = rows[0];
    if (!inv || inv.uses >= inv.max_uses) { await c.query('rollback'); return bad(); }
    await c.query('update invite_codes set uses = uses + 1 where code = $1', [code]);
    const { rows: [mem] } = await c.query('insert into members (invited_by, via_code, access_key) values ($1, $2, $3) returning id', [inv.owner_member_id, code, newKey()]);
    let made = 0;
    while (made < 3) {
      const r = await c.query("insert into invite_codes (code, kind, owner_member_id, max_uses) values ($1, 'member', $2, 1) on conflict do nothing", [newCode(), mem.id]);
      made += r.rowCount;
    }
    const token = crypto.randomBytes(32).toString('hex');
    await c.query('insert into sessions (token_hash, member_id) values ($1, $2)', [sha(token), mem.id]);
    await c.query('commit');
    res.setHeader('Set-Cookie', `sd_s=${token}; HttpOnly; Path=/; Max-Age=${60 * 60 * 24 * 365}; SameSite=Lax${prod ? '; Secure' : ''}`);
    res.json({ ok: true });
  } catch (e) { await c.query('rollback').catch(() => {}); throw e; } finally { c.release(); }
}));

app.get('/api/me', ...m, wrap(async (req, res) => {
  const { rows: invites } = await pool.query('select code, uses >= max_uses as used from invite_codes where owner_member_id = $1 order by created_at, code', [req.memberId]);
  const { rows: [{ n }] } = await pool.query('select count(*)::int as n from members where invited_by = $1', [req.memberId]);
  await pool.query('update members set access_key = $2 where id = $1 and access_key is null', [req.memberId, newKey()]);
  const { rows: [{ access_key }] } = await pool.query('select access_key from members where id = $1', [req.memberId]);
  res.json({ invites, invited: n, vip: n >= 3, key: access_key });
}));

app.get('/api/offers', ...m, wrap(async (req, res) => {
  const { rows } = await pool.query(`select id, title, store, price_from, price_to, coupon, emoji, low_note, foto_url, featured, ends_at
    from offers where active and ends_at > now() order by featured desc, created_at desc limit 100`);
  res.json({ offers: rows.map(o => ({ ...o, price_from: Number(o.price_from), price_to: Number(o.price_to) })) });
}));

app.get('/go/:id(\\d+)', ...m, wrap(async (req, res) => {
  const { rows } = await pool.query('select id, affiliate_url from offers where id = $1 and active', [req.params.id]);
  if (!rows[0]) return res.status(404).type('text').send('Oferta encerrada.');
  await pool.query('insert into clicks (offer_id, member_id) values ($1, $2)', [rows[0].id, req.memberId]);
  res.redirect(302, rows[0].affiliate_url);
}));

app.get('/api/alerts', ...m, wrap(async (req, res) => {
  const { rows } = await pool.query('select id, product, target_price, contact, triggered_at from alerts where member_id = $1 order by id desc', [req.memberId]);
  res.json({ alerts: rows.map(a => ({ ...a, target_price: Number(a.target_price) })) });
}));

app.post('/api/alerts', ...m, limit(30, 60 * 60_000), wrap(async (req, res) => {
  const product = str(req.body?.product, 2, 120), contact = str(req.body?.contact, 3, 80), price = num(req.body?.target_price);
  if (!product || !contact || !(price > 0) || price > 1_000_000) return res.status(400).json({ error: 'Confira produto, preço e contato.' });
  const { rows: [{ n }] } = await pool.query('select count(*)::int as n from alerts where member_id = $1', [req.memberId]);
  if (n >= 20) return res.status(400).json({ error: 'Limite de 20 alertas. Remova algum.' });
  const offerId = Number.isInteger(req.body?.offer_id) ? req.body.offer_id : null;
  await pool.query('insert into alerts (member_id, offer_id, product, target_price, contact) values ($1, (select id from offers where id = $2), $3, $4, $5)',
    [req.memberId, offerId, product, price, contact]);
  checkAlerts().catch(console.error);
  res.json({ ok: true });
}));

app.delete('/api/alerts/:id(\\d+)', ...m, wrap(async (req, res) => {
  await pool.query('delete from alerts where id = $1 and member_id = $2', [req.params.id, req.memberId]);
  res.json({ ok: true });
}));

app.post('/api/waitlist', limit(8, 60 * 60_000), wrap(async (req, res) => {
  const name = str(req.body?.name, 2, 80), zap = String(req.body?.whatsapp ?? '').replace(/\D/g, '');
  if (!name || zap.length < 10 || zap.length > 13) return res.status(400).json({ error: 'Confira nome e WhatsApp com DDD.' });
  await pool.query('insert into waitlist (name, whatsapp) values ($1, $2) on conflict (whatsapp) do nothing', [name, zap]);
  res.json({ ok: true });
}));

/* ---------- admin ---------- */
const tokenHash = sha(ADMIN_TOKEN);
const adminEmails = (ADMIN_EMAILS ?? GOOGLE_ALLOWED_EMAILS ?? '').split(',').map(e => e.trim().toLowerCase()).filter(Boolean);
const hmac = v => crypto.createHmac('sha256', ADMIN_TOKEN).update(v).digest('base64url');
const googleToken = email => { const p = `g1.${Date.now() + 12 * 3600_000}.${Buffer.from(email).toString('base64url')}`; return `${p}.${hmac(p)}`; };
const googleOk = t => {
  const [v, exp, em, sig] = String(t).split('.');
  if (v !== 'g1' || !em || !sig || Number(exp) < Date.now()) return false;
  const want = hmac(`g1.${exp}.${em}`);
  if (sig.length !== want.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(want))) return false;
  return adminEmails.includes(Buffer.from(em, 'base64url').toString());
};
let gKeys = { at: 0, keys: [] };
async function verifyGoogle(idt) {
  try {
    const [h, p, s] = idt.split('.');
    if (!h || !p || !s) return null;
    const head = JSON.parse(Buffer.from(h, 'base64url').toString());
    if (head.alg !== 'RS256') return null;
    if (Date.now() - gKeys.at > 3600_000 || !gKeys.keys.some(k => k.kid === head.kid)) {
      const r = await fetch('https://www.googleapis.com/oauth2/v3/certs');
      gKeys = { at: Date.now(), keys: (await r.json()).keys ?? [] };
    }
    const jwk = gKeys.keys.find(k => k.kid === head.kid);
    if (!jwk || !crypto.verify('RSA-SHA256', Buffer.from(`${h}.${p}`), crypto.createPublicKey({ key: jwk, format: 'jwk' }), Buffer.from(s, 'base64url'))) return null;
    const c = JSON.parse(Buffer.from(p, 'base64url').toString());
    if (c.aud !== GOOGLE_CLIENT_ID || !['accounts.google.com', 'https://accounts.google.com'].includes(c.iss)) return null;
    if (!(c.exp * 1000 > Date.now()) || !(c.email_verified === true || c.email_verified === 'true')) return null;
    return c;
  } catch { return null; }
}
const admin = (req, res, next) => {
  const raw = String(req.get('x-admin-token') ?? '');
  const ok = raw.startsWith('g1.') ? googleOk(raw) : crypto.timingSafeEqual(Buffer.from(sha(raw)), Buffer.from(tokenHash));
  if (!ok) return res.status(401).json({ error: 'Token inválido' });
  next();
};
app.get('/admin/auth/config', (req, res) => res.json({ googleClientId: GOOGLE_CLIENT_ID && adminEmails.length ? GOOGLE_CLIENT_ID : null }));
app.post('/admin/auth/google', limit(10, 10 * 60_000), wrap(async (req, res) => {
  const c = await verifyGoogle(String(req.body?.credential ?? ''));
  const email = String(c?.email ?? '').toLowerCase();
  if (!c || !adminEmails.includes(email)) return res.status(401).json({ error: 'Esse e-mail do Google não tem acesso ao admin' });
  res.json({ token: googleToken(email) });
}));
app.use('/admin/api', limit(300, 10 * 60_000), admin);

function offerFields(b, partial) {
  const o = {}, err = [];
  const set = (k, v, ok) => { if (v !== undefined) (ok ? (o[k] = v) : err.push(k)); };
  const has = k => b[k] !== undefined;
  if (!partial || has('title')) set('title', str(b.title, 3, 140), !!str(b.title, 3, 140));
  if (!partial || has('store')) set('store', str(b.store, 2, 30), !!str(b.store, 2, 30));
  if (!partial || has('price_from')) set('price_from', num(b.price_from), num(b.price_from) > 0);
  if (!partial || has('price_to')) set('price_to', num(b.price_to), num(b.price_to) > 0);
  if (!partial || has('affiliate_url')) set('affiliate_url', String(b.affiliate_url ?? '').trim(), /^https:\/\/[^\s]{4,1000}$/.test(String(b.affiliate_url ?? '').trim()));
  if (!partial || has('ends_in_hours')) set('ends_in_hours', num(b.ends_in_hours), num(b.ends_in_hours) > 0 && num(b.ends_in_hours) < 24 * 60);
  if (has('coupon')) o.coupon = str(b.coupon, 1, 40);
  if (has('low_note')) o.low_note = str(b.low_note, 1, 80);
  if (has('foto_url')) o.foto_url = str(b.foto_url, 1, 1000);
  if (has('emoji')) o.emoji = str(b.emoji, 1, 8) || '🔥';
  if (has('featured')) o.featured = !!b.featured;
  if (has('active')) o.active = !!b.active;
  return { o, err };
}

app.get('/admin/api/offers', wrap(async (req, res) => {
  const { rows } = await pool.query(`select o.*, (select count(*)::int from clicks c where c.offer_id = o.id) as clicks from offers o order by o.created_at desc limit 200`);
  res.json({ offers: rows });
}));

app.post('/admin/api/offers', wrap(async (req, res) => {
  const { o, err } = offerFields(req.body ?? {}, false);
  if (err.length) return res.status(400).json({ error: 'Campos inválidos: ' + err.join(', ') });
  if (o.price_to >= o.price_from) return res.status(400).json({ error: 'O preço "por" precisa ser menor que o "de".' });
  const { rows: [row] } = await pool.query(
    `insert into offers (title, store, price_from, price_to, coupon, affiliate_url, emoji, low_note, featured, ends_at, foto_url)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9, now() + make_interval(secs => $10), $11) returning id`,
    [o.title, o.store, o.price_from, o.price_to, o.coupon ?? null, o.affiliate_url, o.emoji ?? '🔥', o.low_note ?? null, o.featured ?? false, o.ends_in_hours * 3600, str(req.body?.foto_url, 1, 1000)]);
  if (req.body.announce !== false) {
    const off = Math.round((1 - o.price_to / o.price_from) * 100);
    await tg(TELEGRAM_CHAT_ID, `🔥 Oferta nova no Submundo: ${o.title}\n${brl(o.price_to)} (-${off}%) na ${o.store}\nSó para membros: ${SITE_URL}`);
  }
  checkAlerts().catch(console.error);
  res.json({ ok: true, id: row.id });
}));

app.patch('/admin/api/offers/:id(\\d+)', wrap(async (req, res) => {
  const { o, err } = offerFields(req.body ?? {}, true);
  if (err.length) return res.status(400).json({ error: 'Campos inválidos: ' + err.join(', ') });
  const sets = [], vals = [];
  for (const [k, v] of Object.entries(o)) {
    if (k === 'ends_in_hours') { vals.push(v * 3600); sets.push(`ends_at = now() + make_interval(secs => $${vals.length})`); }
    else { vals.push(v); sets.push(`${k} = $${vals.length}`); }
  }
  if (!sets.length) return res.status(400).json({ error: 'Nada para alterar' });
  vals.push(req.params.id);
  await pool.query(`update offers set ${sets.join(', ')} where id = $${vals.length}`, vals);
  checkAlerts().catch(console.error);
  res.json({ ok: true });
}));

app.delete('/admin/api/offers/:id(\\d+)', wrap(async (req, res) => {
  await pool.query('delete from offers where id = $1', [req.params.id]);
  res.json({ ok: true });
}));

app.get('/admin/api/stats', wrap(async (req, res) => {
  const q = async s => (await pool.query(s)).rows;
  const [[mem], [wl], [ck]] = await Promise.all([
    q('select count(*)::int n from members'), q('select count(*)::int n from waitlist'),
    q("select count(*)::int n from clicks where created_at > now() - interval '24 hours'")]);
  const top = await q(`select o.title, count(c.id)::int as clicks from offers o join clicks c on c.offer_id = o.id
    where c.created_at > now() - interval '7 days' group by o.id order by clicks desc limit 5`);
  res.json({ members: mem.n, waitlist: wl.n, clicks24h: ck.n, top });
}));

app.get('/admin/api/waitlist', wrap(async (req, res) => {
  res.json({ waitlist: (await pool.query('select id, name, whatsapp, created_at from waitlist order by id desc limit 500')).rows });
}));

app.get('/admin/api/alerts', wrap(async (req, res) => {
  const { rows } = await pool.query(`select a.id, a.product, a.target_price, a.contact, a.triggered_at, a.notified_at, o.title as offer_title, o.price_to
    from alerts a left join offers o on o.id = a.offer_id where a.triggered_at is not null order by a.notified_at is not null, a.triggered_at desc limit 200`);
  res.json({ alerts: rows });
}));
app.post('/admin/api/alerts/:id(\\d+)/notified', wrap(async (req, res) => {
  await pool.query('update alerts set notified_at = now() where id = $1', [req.params.id]);
  res.json({ ok: true });
}));

app.post('/admin/api/codes', wrap(async (req, res) => {
  const code = String(req.body?.code ?? newCode()).trim().toUpperCase(), uses = Math.floor(num(req.body?.max_uses ?? 1));
  if (!/^[A-Z0-9]{3,24}$/.test(code) || !(uses >= 1 && uses <= 100000)) return res.status(400).json({ error: 'Código (3-24 letras/números) ou usos inválidos' });
  const r = await pool.query("insert into invite_codes (code, kind, max_uses) values ($1, 'master', $2) on conflict do nothing", [code, uses]);
  if (!r.rowCount) return res.status(409).json({ error: 'Esse código já existe' });
  res.json({ ok: true, code });
}));

app.listen(PORT, () => console.log(`Submundo no ar na porta ${PORT}`));
