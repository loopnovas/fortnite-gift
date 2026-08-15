const express = require('express');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const app = express();
app.use(express.json({ limit: '200kb' }));

const DATA_DIR = path.join(__dirname, 'data');
const ORDERS_FILE = path.join(DATA_DIR, 'orders.json');
const MESSAGES_FILE = path.join(DATA_DIR, 'messages.json');

if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
if (!fs.existsSync(ORDERS_FILE)) fs.writeFileSync(ORDERS_FILE, '{}');
if (!fs.existsSync(MESSAGES_FILE)) fs.writeFileSync(MESSAGES_FILE, '{}');

/* ---------- tiny JSON file store with a write queue so concurrent
   requests can't clobber each other ---------- */
let writeLock = Promise.resolve();
function readJSON(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8') || '{}');
  } catch (e) {
    return {};
  }
}
function writeJSON(file, data) {
  writeLock = writeLock.then(
    () =>
      new Promise((resolve, reject) => {
        fs.writeFile(file, JSON.stringify(data, null, 2), (err) =>
          err ? reject(err) : resolve()
        );
      })
  );
  return writeLock;
}

/* ---------- admin auth: PIN -> short-lived bearer token ---------- */
const ADMIN_PIN = process.env.ADMIN_PIN || 'novavault26'; // override with env var in production
const tokens = new Map(); // token -> expiry ms

function makeToken() {
  const token = crypto.randomBytes(24).toString('hex');
  tokens.set(token, Date.now() + 1000 * 60 * 60 * 12); // 12h
  return token;
}
function requireAdmin(req, res, next) {
  const auth = req.headers.authorization || '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7) : null;
  const expiry = token && tokens.get(token);
  if (!expiry || expiry < Date.now()) {
    if (token) tokens.delete(token);
    return res.status(401).json({ error: 'unauthorized' });
  }
  next();
}
setInterval(() => {
  const now = Date.now();
  for (const [t, exp] of tokens) if (exp < now) tokens.delete(t);
}, 1000 * 60 * 30);

function genOrderId() {
  return (
    'LN-' +
    Date.now().toString(36).toUpperCase().slice(-6) +
    crypto.randomBytes(2).toString('hex').toUpperCase()
  );
}
function findOrderForContact(orderId, contact) {
  const orders = readJSON(ORDERS_FILE);
  const order = orders[orderId];
  if (!order) return null;
  if (order.contact.trim().toLowerCase() !== String(contact || '').trim().toLowerCase()) {
    return null;
  }
  return order;
}

/* ================= public: place an order ================= */
app.post('/api/orders', async (req, res) => {
  const { epicUser, contact, notes, items } = req.body || {};
  if (!epicUser || !contact || !Array.isArray(items) || items.length === 0) {
    return res.status(400).json({ error: 'missing required fields' });
  }
  const cleanItems = items
    .map((it) => ({
      cat: String(it.cat || '').slice(0, 80),
      vb: Number(it.vb) || 0,
      qty: Math.max(0, Number(it.qty) || 0),
      price: Number(it.price) || 0
    }))
    .filter((it) => it.qty > 0);
  if (cleanItems.length === 0) return res.status(400).json({ error: 'cart is empty' });

  const total = cleanItems.reduce((s, it) => s + it.qty * it.price, 0);
  const order = {
    orderId: genOrderId(),
    epicUser: String(epicUser).slice(0, 80),
    contact: String(contact).slice(0, 120),
    notes: String(notes || '').slice(0, 500),
    items: cleanItems,
    total,
    status: 'new',
    createdAt: new Date().toISOString()
  };
  const orders = readJSON(ORDERS_FILE);
  orders[order.orderId] = order;
  await writeJSON(ORDERS_FILE, orders);
  res.json(order);
});

/* ================= public: track an order (contact-verified) ================= */
app.get('/api/orders/:id', (req, res) => {
  const order = findOrderForContact(req.params.id, req.query.contact);
  if (!order) return res.status(404).json({ error: 'not found' });
  res.json(order);
});

app.get('/api/orders/:id/messages', (req, res) => {
  const order = findOrderForContact(req.params.id, req.query.contact);
  if (!order) return res.status(404).json({ error: 'not found' });
  const messages = readJSON(MESSAGES_FILE);
  res.json(messages[req.params.id] || []);
});

app.post('/api/orders/:id/messages', async (req, res) => {
  const { contact, text } = req.body || {};
  const order = findOrderForContact(req.params.id, contact);
  if (!order) return res.status(404).json({ error: 'not found' });
  const clean = String(text || '').trim().slice(0, 2000);
  if (!clean) return res.status(400).json({ error: 'empty message' });
  const messages = readJSON(MESSAGES_FILE);
  const arr = messages[req.params.id] || [];
  arr.push({ from: 'customer', text: clean, ts: Date.now() });
  messages[req.params.id] = arr;
  await writeJSON(MESSAGES_FILE, messages);
  res.json(arr);
});

/* ================= admin ================= */
app.post('/api/admin/login', (req, res) => {
  const { pin } = req.body || {};
  if (pin !== ADMIN_PIN) return res.status(401).json({ error: 'incorrect pin' });
  res.json({ token: makeToken() });
});

app.get('/api/admin/orders', requireAdmin, (req, res) => {
  const orders = Object.values(readJSON(ORDERS_FILE));
  orders.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
  res.json(orders);
});

app.patch('/api/admin/orders/:id', requireAdmin, async (req, res) => {
  const { status } = req.body || {};
  const allowed = ['new', 'contacted', 'paid', 'fulfilled'];
  if (!allowed.includes(status)) return res.status(400).json({ error: 'invalid status' });
  const orders = readJSON(ORDERS_FILE);
  const order = orders[req.params.id];
  if (!order) return res.status(404).json({ error: 'not found' });
  order.status = status;
  await writeJSON(ORDERS_FILE, orders);
  res.json(order);
});

app.get('/api/admin/orders/:id/messages', requireAdmin, (req, res) => {
  const messages = readJSON(MESSAGES_FILE);
  res.json(messages[req.params.id] || []);
});

app.post('/api/admin/orders/:id/messages', requireAdmin, async (req, res) => {
  const { text } = req.body || {};
  const clean = String(text || '').trim().slice(0, 2000);
  if (!clean) return res.status(400).json({ error: 'empty message' });
  const messages = readJSON(MESSAGES_FILE);
  const arr = messages[req.params.id] || [];
  arr.push({ from: 'admin', text: clean, ts: Date.now() });
  messages[req.params.id] = arr;
  await writeJSON(MESSAGES_FILE, messages);
  res.json(arr);
});

/* ================= static frontend ================= */
app.use(express.static(path.join(__dirname, 'public')));

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`loopnovas server running on http://localhost:${PORT}`);
  if (!process.env.ADMIN_PIN) {
    console.log(`Using default admin PIN "novavault26" — set ADMIN_PIN env var before deploying.`);
  }
});
