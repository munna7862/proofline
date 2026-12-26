// The app under test in the demo video: a tiny bookshop with one cart per browser session.
import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';

const books = [
  { id: 1, title: 'Clean Code', author: 'Robert C. Martin', price: 30 },
  { id: 2, title: 'Refactoring', author: 'Martin Fowler', price: 42 },
  { id: 3, title: 'Release It!', author: 'Michael Nygard', price: 35 },
];
const carts = new Map();

const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Bookshop</title><style>
*{box-sizing:border-box}body{margin:0;background:#faf7f2;color:#2b2320;font:20px/1.5 "Segoe UI",system-ui,sans-serif}
header{display:flex;align-items:center;gap:24px;padding:18px 40px;background:#2b2320;color:#fff}
header b{font-size:26px;flex:1}header a{color:#ffd9a0;font-weight:600}
input{font:inherit;padding:8px 14px;border:0;border-radius:8px;width:240px}
main{max-width:860px;margin:0 auto;padding:32px 40px}h1{font-size:36px;margin:0 0 18px}
ul{list-style:none;margin:0;padding:0}li{display:flex;align-items:center;gap:20px;background:#fff;border:1px solid #e6ddd0;border-radius:12px;padding:16px 22px;margin-bottom:12px}
li span{flex:1}li small{display:block;color:#83766d}
button{font:inherit;font-weight:600;border:0;border-radius:8px;padding:9px 18px;background:#b4532a;color:#fff}
button.quiet{background:#efe7db;color:#2b2320}.total{display:flex;justify-content:space-between;font-size:30px;font-weight:700;margin:22px 0}
</style></head><body><header><b>Bookshop</b><input aria-label="Search books" placeholder="Search books"><span role="status"></span><a></a></header><main></main><script>
const main = document.querySelector('main');
const link = document.querySelector('header a');
const status = document.querySelector('[role=status]');
const onCart = location.pathname === '/cart';
link.href = onCart ? '/' : '/cart';
link.textContent = onCart ? 'Books' : 'Cart';
const get = async (url) => { const r = await fetch(url); if (!r.ok) throw new Error(r.status); return r.json(); };
async function catalog() {
  const { books } = await get('/api/books');
  main.innerHTML = '<h1>Books</h1><ul>' + books.map((b) => '<li><span>' + b.title + '<small>' + b.author + '</small></span><strong>$' + b.price + '</strong><button data-id="' + b.id + '">Add to cart</button></li>').join('') + '</ul>';
  main.onclick = async (e) => {
    if (!e.target.dataset.id) return;
    const r = await fetch('/api/cart/' + e.target.dataset.id, { method: 'POST' }).catch(() => null);
    status.textContent = r && r.ok ? 'Added to cart' : 'Could not add, try again';
  };
}
async function cart() {
  const { items, total } = await get('/api/cart');
  main.innerHTML = '<h1>Your cart</h1><ul>' + items.map((b) => '<li><span>' + b.title + '</span><strong>$' + b.price + '</strong><button class="quiet">Remove</button></li>').join('') +
    '</ul><div class="total"><span>Total</span><span data-testid="total">$' + total + '</span></div><button>Checkout</button>';
}
(onCart ? cart() : catalog()).catch(() => { main.innerHTML = '<h1>Something went wrong</h1>'; });
</script></body></html>`;

createServer((req, res) => {
  const sid = /sid=([\w-]+)/.exec(req.headers.cookie ?? '')?.[1];
  const json = (body) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
  if (req.url === '/api/books') return json({ books });
  if (req.url === '/api/cart') {
    const items = carts.get(sid) ?? [];
    return json({ items, total: items.reduce((sum, b) => sum + b.price, 0) });
  }
  if (req.method === 'POST' && req.url?.startsWith('/api/cart/')) {
    const book = books.find((b) => b.id === Number(req.url.split('/').pop()));
    if (book) carts.set(sid, [...(carts.get(sid) ?? []), book]);
    res.writeHead(book ? 204 : 404);
    return res.end();
  }
  res.writeHead(200, { 'content-type': 'text/html', ...(sid ? {} : { 'set-cookie': `sid=${randomUUID()}; Path=/` }) });
  res.end(html);
}).listen(Number(process.env.PORT ?? 4190), '127.0.0.1');
