import express from 'express';
import pg from 'pg';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const {
  DATABASE_URL, ADMIN_TOKEN, SITE_URL = 'http://localhost:3000',
  TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID, TELEGRAM_ADMIN_CHAT_ID,
  GOOGLE_CLIENT_ID, GOOGLE_ALLOWED_EMAILS = '',
  PORT = 3000, NODE_ENV,
} = process.env;
const prod = NODE_ENV === 'production';

if (!DATABASE_URL) { console.error('Falta DATABASE_URL'); process.exit(1); }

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

/* ---------- admin (Google OAuth + lista de e-mails) ---------- */
const allowedEmails = new Set(
  GOOGLE_ALLOWED_EMAILS.split(',').map(s => s.trim().toLowerCase()).filter(Boolean)
);

async function verifyGoogleToken(idToken) {
  if (!idToken || !GOOGLE_CLIENT_ID || !allowedEmails.size) return null;
  const url = `https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(idToken)}`;
  const r = await fetch(url);
  if (!r.ok) return null;
  const data = await r.json().catch(() => null);
  if (!data) return null;

  const nowSec = Math.floor(Date.now() / 1000);
  const email = String(data.email || '').trim().toLowerCase();
  const verified = data.email_verified === true || data.email_verified === 'true';
  const expOk = Number(data.exp || 0) > nowSec;
  const audOk = data.aud === GOOGLE_CLIENT_ID;

  if (!audOk || !expOk || !verified || !allowedEmails.has(email)) return null;
  return { email, name: data.name || email };
}

const admin = (req, res, next) => {
  const auth = req.get('authorization') || '';
  const match = auth.match(/^Bearer\s+(.+)$/i);
  const token = match ? match[1].trim() : '';
  if (!token) return res.status(401).json({ error: 'Login Google obrigatório' });

  verifyGoogleToken(token)
    .then(user => {
      if (!user) return res.status(403).json({ error: 'Conta Google não autorizada' });
      req.adminUser = user;
      next();
    })
    .catch(err => {
      console.error('google auth:', err);
      res.status(500).json({ error: 'Erro ao validar login Google' });
    });
};

app.use('/admin/api', limit(300, 10 * 60_000), admin);

function offerFields(b, partial) {
  const o = {}, err = [];
  const set = (k, v, ok) => { if (v !== undefined) (ok ? (o