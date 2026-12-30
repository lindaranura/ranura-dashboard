// Uji handler dengan mock fetch/env. Jalankan: npx tsx tests/stok-handler.test.ts
// Tidak menyentuh Google Sheet asli.
import assert from 'node:assert';
process.env.DASHBOARD_TOKEN = 'token-uji';
delete process.env.GOOGLE_SERVICE_ACCOUNT_JSON;
process.env.STOCK_MASTER_SHEETS = JSON.stringify([
  { key: 'swimwear', nama: 'Ranura Swimwear', spreadsheetId: 'id-a', katalogPrefix: 'Katalog Barang', masukPrefix: 'Barang Masuk', keluarPrefix: 'Barang Keluar' },
  { key: 'hijab', nama: 'Ranura Hijab & Rosal', spreadsheetId: 'id-b', katalogPrefix: 'Katalog Barang Hijab', masukPrefix: 'Barang Masuk Hijab', keluarPrefix: 'Barang Keluar Hijab' },
  { key: 'meiza', nama: 'Ranura Meiza', spreadsheetId: 'id-c' },
]);
const sheetHandler = (await import('../api/inventory/sheet.js')).default;
const updateHandler = (await import('../api/inventory/update-stock.js')).default;

function mockRes() {
  const r: any = { statusCode: 0, body: null, headers: {} };
  r.setHeader = (k: string, v: string) => { r.headers[k] = v; };
  r.status = (c: number) => { r.statusCode = c; return r; };
  r.json = (b: any) => { r.body = b; return r; };
  r.end = () => r;
  return r;
}

// GViz tiruan: swimwear+hijab punya tab, meiza tab belum ada (error GViz)
(globalThis as any).fetch = async (url: string) => {
  const tab = decodeURIComponent(url.split('sheet=')[1].split('&')[0]);
  if (url.includes('/id-c/')) {
    return { ok: true, text: async () => `x({"status":"error","errors":[{"detailed_message":"Invalid query"}]});` };
  }
  const rows = [{ c: [null, { v: 'NAMA BARANG' }] }, { c: [null, { v: `PRODUK ${tab}` }, { v: 10 }, { v: 2 }, { v: 1 }, { v: 11 }, { v: 1000 }, null, { v: 2000 }] }];
  return { ok: true, text: async () => `x(${JSON.stringify({ status: 'ok', table: { rows } })});` };
};

let res = mockRes();
await sheetHandler({ method: 'GET', query: { id: 'all', month: 'default' }, headers: {} }, res);
assert.equal(res.statusCode, 200);
assert.equal(res.body.sumber.length, 3);
assert.equal(res.body.items.length, 2);
assert.ok(res.body.warnings[0].includes('Ranura Meiza'));
assert.ok(res.body.warnings[0].includes('Katalog Barang'));
assert.ok(res.body.periode);
console.log('ok - sheet 3 master, 1 tab belum ada -> warning per sumber, periode:', res.body.periode);

// tulis tanpa token -> 401
res = mockRes();
await updateHandler({ method: 'POST', headers: {}, body: { type: 'in', sourceKey: 'swimwear', name: 'X', qty: 1 } }, res);
assert.equal(res.statusCode, 401);
console.log('ok - tulis tanpa token 401');

// master asing -> 400 (sheetId bebas ditolak)
res = mockRes();
await updateHandler({ method: 'POST', headers: { 'x-dashboard-token': 'token-uji' }, body: { type: 'in', sheetId: 'id-asing', name: 'X', qty: 1 } }, res);
assert.equal(res.statusCode, 400);
console.log('ok - master di luar env 400');

// tanpa service account -> 503 jujur, bukan sukses lokal
res = mockRes();
await updateHandler({ method: 'POST', headers: { 'x-dashboard-token': 'token-uji' }, body: { type: 'out', sourceKey: 'hijab', name: 'X', qty: 1, date: '2027-01-01', idempotencyKey: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee' } }, res);
assert.equal(res.statusCode, 503);
assert.ok(res.body.error.includes('TIDAK tersimpan'));
console.log('ok - tanpa service account 503 jujur');

// qty tidak valid -> 400
res = mockRes();
await updateHandler({ method: 'POST', headers: { 'x-dashboard-token': 'token-uji' }, body: { type: 'in', sourceKey: 'swimwear', name: 'X', qty: 0 } }, res);
assert.equal(res.statusCode, 400);
console.log('ok - qty 0 ditolak');
console.log('semua uji handler lulus');
