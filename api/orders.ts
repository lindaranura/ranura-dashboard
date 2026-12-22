// GET /api/orders
// Membaca pesanan BigSeller + grup Telegram dari spreadsheet pesanan
// (tab bulan berjalan + bulan sebelumnya) lewat GViz, pola yang sama
// dengan api/inventory/sheet.ts. ID spreadsheet diambil dari env
// ORDER_SPREADSHEET_ID (fallback SPREADSHEET_ID) — jangan hardcode di sini,
// repo ini publik.
//
// Kolom Sheet: A tanggal, B pengirim/channel, C nama, F produk,
// H ukuran, I qty, K status kirim/tunda, M nomor resi, O nomor order.
// Bentuk JSON mengikuti pemetaan fetchBotOrders di src/App.tsx.
//
// KEAMANAN: endpoint ini mengembalikan data pelanggan (nama, produk,
// nomor order), jadi wajib token. Server memeriksa header
// x-dashboard-token (atau Authorization: Bearer ...) terhadap env
// DASHBOARD_TOKEN. Env belum diatur / token salah -> 401 tanpa data
// (fail closed). Set DASHBOARD_TOKEN di Vercel SEBELUM merge/deploy
// perubahan ini, kalau tidak dashboard akan kosong (401 terus).
import { timingSafeEqual } from 'node:crypto';

const BULAN_ID = [
  'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
  'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember',
];

const KELUARGA_TAB = ['Ranura Swimwear', 'Ranura Hijab', 'Ranura Meiza'];
const MAKS_PESANAN = 500;

type Pesanan = {
  id: string;
  orderNumber: string;
  platform: string;
  nama: string;
  produk: string;
  qty: number;
  orderDate: string;
  pengirim: string;
  status: string;
  resi: string;
};

function tabBulanTerakhir(): string[] {
  // Bulan berjalan + bulan sebelumnya menurut zona Asia/Jakarta.
  const bagian = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: 'numeric',
  }).formatToParts(new Date());
  const tahun = Number(bagian.find(p => p.type === 'year')?.value);
  const bulan = Number(bagian.find(p => p.type === 'month')?.value); // 1-12

  const tabs: string[] = [];
  for (const geser of [0, -1]) {
    const idx = bulan - 1 + geser;
    const thn = tahun + Math.floor(idx / 12);
    const bln = ((idx % 12) + 12) % 12;
    for (const keluarga of KELUARGA_TAB) {
      tabs.push(`${keluarga} ${BULAN_ID[bln]} ${thn}`);
    }
  }
  return tabs;
}

function platformDariPengirim(pengirim: string): string {
  const p = pengirim.toLowerCase();
  if (p.includes('shopee')) return 'shopee';
  if (p.includes('tiktok')) return 'tiktok';
  if (p.includes('blibli')) return 'blibli';
  if (p.includes('berdu') || p.includes('telegram') || p.includes('scalev')) return 'telegram';
  return 'manual';
}

// Sel tanggal GViz bisa berupa "Date(2026,11,15,10,30,0)", string tanggal,
// atau hanya teks terformat (f). Di Sheet pesanan Kolom A juga sering teks
// Indonesia ("16 Desember 2026", "16/12/2026", "16-12-2026") yang tidak
// dikenali Date(). Kembalikan ISO string; kosong bila gagal.
const BULAN_DARI_NAMA: Record<string, number> = {
  januari: 0, jan: 0,
  februari: 1, feb: 1,
  maret: 2, mar: 2,
  april: 3, apr: 3,
  mei: 4,
  juni: 5, jun: 5,
  juli: 6, jul: 6,
  agustus: 7, agu: 7, ags: 7,
  september: 8, sep: 8, sept: 8,
  oktober: 9, okt: 9,
  november: 10, nov: 10,
  desember: 11, des: 11,
};

// Komponen tanggal Sheet adalah waktu lokal Asia/Jakarta (UTC+7).
// Tolak komponen yang meluber (mis. 32/13/2026) agar tidak diam-diam
// bergeser jadi tanggal lain.
function isoDariKomponen(
  thn: number, bln: number, tgl: number,
  jam = 0, mnt = 0, dtk = 0,
): string {
  if (bln < 0 || bln > 11 || tgl < 1 || tgl > 31) return '';
  if (jam > 23 || mnt > 59 || dtk > 59) return '';
  const utc = Date.UTC(thn, bln, tgl, jam - 7, mnt, dtk);
  const d = new Date(utc + 7 * 60 * 60 * 1000);
  if (d.getUTCFullYear() !== thn || d.getUTCMonth() !== bln || d.getUTCDate() !== tgl) {
    return '';
  }
  return new Date(utc).toISOString();
}

function parseTeksTanggal(teksMentah: string): string {
  const s = teksMentah.trim();
  if (!s) return '';

  // "16 Desember 2026", "Rabu, 16 Desember 2026", boleh diikuti jam "10:30".
  let m = s.match(/(\d{1,2})\s+([A-Za-z]+)\s+(\d{4})(?:[ ,]+(\d{1,2})[:.](\d{2})(?:[:.](\d{2}))?)?/);
  if (m && m[2].toLowerCase() in BULAN_DARI_NAMA) {
    return isoDariKomponen(
      +m[3], BULAN_DARI_NAMA[m[2].toLowerCase()], +m[1],
      +(m[4] ?? 0), +(m[5] ?? 0), +(m[6] ?? 0),
    );
  }

  // "16/12/2026", "16-12-2026", "16.12.2026" (hari/bulan/tahun),
  // tahun 2 digit dianggap 20xx, boleh diikuti jam.
  m = s.match(/^(\d{1,2})[/\-.](\d{1,2})[/\-.](\d{2,4})(?:[ ,]+(\d{1,2})[:.](\d{2})(?:[:.](\d{2}))?)?/);
  if (m) {
    const thn = m[3].length === 2 ? 2000 + +m[3] : +m[3];
    return isoDariKomponen(
      thn, +m[2] - 1, +m[1],
      +(m[4] ?? 0), +(m[5] ?? 0), +(m[6] ?? 0),
    );
  }

  const d = new Date(s);
  if (!Number.isNaN(d.getTime())) return d.toISOString();
  return '';
}

function parseTanggal(sel: any): string {
  if (!sel) return '';
  const v = sel.v;
  if (typeof v === 'string') {
    const m = v.match(/^Date\((\d+),(\d+),(\d+)(?:,(\d+),(\d+),(\d+))?\)$/);
    if (m) {
      const [, thn, bln, tgl, jam = '0', mnt = '0', dtk = '0'] = m;
      return isoDariKomponen(+thn, +bln, +tgl, +jam, +mnt, +dtk);
    }
    const dariV = parseTeksTanggal(v);
    if (dariV) return dariV;
  }
  if (typeof sel.f === 'string' && sel.f.trim()) {
    return parseTeksTanggal(sel.f);
  }
  return '';
}

// Status dasbor mengikuti Sheet: Kolom K (STATUS KIRIM/TUNDA) +
// Kolom M (NO RESI). Nilai K terverifikasi: KIRIM, kosong, RETUR, CANCEL.
// Keputusan pemilik 22 Des 2026: KIRIM artinya Pesanan Dikirim, ada
// resi atau belum (sama dengan Master Data Order Netlify).
function statusDariSheet(statusK: string, resi: string): string {
  const k = statusK.trim().toUpperCase();
  if (k === 'KIRIM') return 'Pesanan Dikirim';
  if (k === 'RETUR') return 'Returned';
  if (k === 'CANCEL') return 'Cancelled';
  return 'Menunggu Diproses'; // K kosong / nilai tak dikenal
}

function teks(sel: any): string {
  if (!sel || sel.v === null || sel.v === undefined) return '';
  return String(sel.v).trim();
}

async function fetchTab(spreadsheetId: string, tabName: string): Promise<Pesanan[]> {
  const url = `https://docs.google.com/spreadsheets/d/${spreadsheetId}/gviz/tq?sheet=${encodeURIComponent(tabName)}&tqx=out:json`;
  let data: any;
  try {
    const res = await fetch(url);
    if (!res.ok) return []; // tab tidak ada / tidak bisa diakses: lewati aman
    const text = await res.text();
    const jsonStr = text.substring(text.indexOf('{'), text.lastIndexOf('}') + 1);
    data = JSON.parse(jsonStr);
  } catch {
    return [];
  }
  if (!data || data.status === 'error') return [];

  const rows = data.table?.rows || [];
  const hasil: Pesanan[] = [];

  // Kolom A hanya terisi di baris pertama tiap tanggal (sel digabung /
  // forward-fill di Sheet); baris berikutnya kosong. Warisi tanggal
  // terakhir yang valid di tab ini. Baris sebelum tanggal pertama
  // tetap fallback waktu sekarang di bawah.
  let tanggalTerakhir = '';

  for (const row of rows) {
    const c = row?.c || [];
    const tanggalBaris = parseTanggal(c[0]); // A
    if (tanggalBaris) tanggalTerakhir = tanggalBaris;
    const orderDate = tanggalTerakhir;
    const pengirim = teks(c[1]); // B
    const nama = teks(c[2]); // C
    let produk = teks(c[5]); // F
    const ukuran = teks(c[7]); // H
    const qty = parseInt(teks(c[8]), 10) || 1; // I
    const statusK = teks(c[10]); // K
    const resi = teks(c[12]); // M
    const orderNumber = teks(c[14]); // O

    if (!nama && !produk && !orderNumber) continue;
    // Lewati baris header
    const gabungan = `${nama} ${produk}`.toLowerCase();
    if (gabungan.includes('nama pembeli') || gabungan.includes('nama produk')) continue;
    if (orderNumber.toLowerCase().includes('nomor pesanan')) continue;

    if (ukuran && !produk.toLowerCase().includes(ukuran.toLowerCase())) {
      produk = produk ? `${produk} (${ukuran})` : ukuran;
    }

    const platform = platformDariPengirim(pengirim);
    hasil.push({
      id: orderNumber || `${platform}-${orderDate}-${nama}-${produk}`.replace(/\s+/g, '-'),
      orderNumber: orderNumber || '-',
      platform,
      nama: nama || 'Anonim',
      produk: produk || 'Produk',
      qty,
      orderDate: orderDate || new Date().toISOString(),
      pengirim: pengirim || '-',
      status: statusDariSheet(statusK, resi),
      resi: resi || '-',
    });
  }
  return hasil;
}

function tokenSama(diberikan: string, diharapkan: string): boolean {
  const a = Buffer.from(diberikan);
  const b = Buffer.from(diharapkan);
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

function tokenDariRequest(req: any): string {
  const header = req.headers?.['x-dashboard-token'];
  if (typeof header === 'string' && header.trim()) return header.trim();
  const auth = req.headers?.authorization;
  if (typeof auth === 'string' && auth.toLowerCase().startsWith('bearer ')) {
    return auth.slice(7).trim();
  }
  return '';
}

// CORS hanya untuk origin dashboard sendiri (same-origin). Origin lain
// tidak diberi Access-Control-Allow-Origin sama sekali.
function pasangCorsSameOrigin(req: any, res: any) {
  const origin = req.headers?.origin;
  const host = req.headers?.host;
  if (typeof origin === 'string' && typeof host === 'string') {
    try {
      if (new URL(origin).host === host) {
        res.setHeader('Access-Control-Allow-Origin', origin);
        res.setHeader('Vary', 'Origin');
      }
    } catch { /* origin tidak valid: tanpa CORS */ }
  }
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Dashboard-Token, Authorization');
}

export default async function handler(req: any, res: any) {
  pasangCorsSameOrigin(req, res);
  // Data pelanggan: jangan simpan di cache bersama/CDN.
  res.setHeader('Cache-Control', 'private, no-store');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }
  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Method tidak didukung' });
  }

  const tokenEnv = process.env.DASHBOARD_TOKEN || '';
  const tokenReq = tokenDariRequest(req);
  if (!tokenEnv || !tokenReq || !tokenSama(tokenReq, tokenEnv)) {
    return res.status(401).json({ error: 'Token dashboard tidak valid' });
  }

  const spreadsheetId = process.env.ORDER_SPREADSHEET_ID || process.env.SPREADSHEET_ID;
  if (!spreadsheetId) {
    return res.status(500).json({
      error: 'ORDER_SPREADSHEET_ID belum diatur di environment Vercel',
    });
  }

  try {
    const perTab = await Promise.all(
      tabBulanTerakhir().map(tab => fetchTab(spreadsheetId, tab))
    );

    // Dedup nomor order (sisipan Patch 6 bisa muncul di dua tab),
    // lalu urut terbaru dulu dan batasi jumlahnya.
    const terlihat = new Set<string>();
    const pesanan: Pesanan[] = [];
    for (const p of perTab.flat()) {
      const kunci = p.orderNumber !== '-' ? p.orderNumber : p.id;
      if (terlihat.has(kunci)) continue;
      terlihat.add(kunci);
      pesanan.push(p);
    }
    pesanan.sort((a, b) => b.orderDate.localeCompare(a.orderDate));

    return res.status(200).json(pesanan.slice(0, MAKS_PESANAN));
  } catch (err: any) {
    return res.status(500).json({ error: err.message });
  }
}
