// GET /api/orders
// Membaca pesanan BigSeller + grup Telegram dari spreadsheet pesanan
// (tab bulan berjalan + bulan sebelumnya) lewat GViz, pola yang sama
// dengan api/inventory/sheet.ts. ID spreadsheet diambil dari env
// ORDER_SPREADSHEET_ID (fallback SPREADSHEET_ID) — jangan hardcode di sini,
// repo ini publik.
//
// Kolom Sheet: A tanggal, B pengirim/channel, C nama, F produk,
// H ukuran, I qty, O nomor order.
// Bentuk JSON mengikuti pemetaan fetchBotOrders di src/App.tsx.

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
// atau hanya teks terformat (f). Kembalikan ISO string; kosong bila gagal.
function parseTanggal(sel: any): string {
  if (!sel) return '';
  const v = sel.v;
  if (typeof v === 'string') {
    const m = v.match(/^Date\((\d+),(\d+),(\d+)(?:,(\d+),(\d+),(\d+))?\)$/);
    if (m) {
      const [, thn, bln, tgl, jam = '0', mnt = '0', dtk = '0'] = m;
      // Nilai Sheet adalah waktu lokal Asia/Jakarta (UTC+7).
      const utc = Date.UTC(+thn, +bln, +tgl, +jam - 7, +mnt, +dtk);
      return new Date(utc).toISOString();
    }
    const d = new Date(v);
    if (!Number.isNaN(d.getTime())) return d.toISOString();
  }
  if (typeof sel.f === 'string' && sel.f.trim()) {
    const d = new Date(sel.f);
    if (!Number.isNaN(d.getTime())) return d.toISOString();
  }
  return '';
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

  for (const row of rows) {
    const c = row?.c || [];
    const pengirim = teks(c[1]); // B
    const nama = teks(c[2]); // C
    let produk = teks(c[5]); // F
    const ukuran = teks(c[7]); // H
    const qty = parseInt(teks(c[8]), 10) || 1; // I
    const orderNumber = teks(c[14]); // O
    const orderDate = parseTanggal(c[0]); // A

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
      status: 'Menunggu Diproses',
    });
  }
  return hasil;
}

export default async function handler(req: any, res: any) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }
  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Method tidak didukung' });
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

    res.setHeader('Cache-Control', 's-maxage=60, stale-while-revalidate=120');
    return res.status(200).json(pesanan.slice(0, MAKS_PESANAN));
  } catch (err: any) {
    return res.status(500).json({ error: err.message });
  }
}
