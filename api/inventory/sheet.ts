import REAL_PRODUCTION_DATA from '../../src/data/realProductionItems.json' with { type: 'json' };
import { MasterStok, cariMaster, namaTab, parseMasterStok, resolvePeriode } from './_master.js';
import { sesiAtauTokenValid } from '../_auth.js';

// Stok Barang dari banyak Sheet master (env STOCK_MASTER_SHEETS; lihat
// _master.ts). Periode katalog dihitung ulang tiap request menurut
// Asia/Jakarta, jadi polling 45 detik melewati pergantian bulan langsung
// membaca tab bulan baru. Tab bulan baru belum ada -> warning per sumber
// bernama tab-nya; stok bulan lama tidak disajikan seolah terkini.

function kategoriDariNama(master: MasterStok, name: string): string {
  const n = name.toLowerCase();
  if (master.key === 'hijab' || master.katalogPrefix.toLowerCase().includes('hijab')) {
    if (n.includes('rosal')) return 'Rompi Sholat Rosal';
    if (n.includes('outer') || n.includes('murih')) return 'Ranura Outer & Hijab';
    return 'Ranura Hijab';
  }
  if (n.includes('kids')) return 'Baju Renang Anak';
  if (n.includes('female')) return 'Baju Renang Muslimah';
  if (n.includes('male')) return 'Baju Renang Pria';
  if (n.includes('proswim')) return 'Ranura Proswim';
  return 'Baju Renang Ranura';
}

async function fetchMaster(master: MasterStok, periode: string) {
  const tabName = namaTab(master, 'katalog', periode);
  const url = `https://docs.google.com/spreadsheets/d/${master.spreadsheetId}/gviz/tq?sheet=${encodeURIComponent(tabName)}&tqx=out:json`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Tab "${tabName}" HTTP ${res.status}`);
  const text = await res.text();
  const jsonStr = text.substring(text.indexOf('{'), text.lastIndexOf('}') + 1);
  const data = JSON.parse(jsonStr);
  if (data.status === 'error' || !data.table) {
    const pesan = data.errors?.[0]?.detailed_message || data.errors?.[0]?.message || 'tab tidak ditemukan';
    throw new Error(`Tab "${tabName}" gagal dibaca: ${pesan}. Buat tab katalog ${periode} di Sheet master ini bila belum ada.`);
  }
  const rows = data.table?.rows || [];

  // Produk dasar lama hanya untuk master yang ID-nya cocok; master baru dari
  // env mulai dari baris katalognya sendiri.
  const baseItems: any[] = JSON.parse(JSON.stringify(REAL_PRODUCTION_DATA));
  const itemsMap = new Map<string, any>();
  baseItems
    .filter((i) => i.sourceSheetId === master.spreadsheetId)
    .forEach((it) => {
      it.sourceKey = master.key;
      it.sourceSheetName = master.nama;
      itemsMap.set(it.name.trim().toUpperCase(), it);
    });

  for (let i = 0; i < rows.length; i++) {
    const c = rows[i]?.c || [];
    const name = c[1]?.v ? String(c[1].v).trim() : '';
    if (!name || name.toLowerCase().includes('kosongkan') || name.toLowerCase().includes('nama barang')) continue;

    const key = name.toUpperCase();
    const initialStock = Number(c[2]?.v) || 0;
    const stockIn = Number(c[3]?.v) || 0;
    const stockOut = Number(c[4]?.v) || 0;
    const stock = Number(c[5]?.v) || 0; // kolom F STOK AKHIR
    const buyPrice = Math.round(Number(c[6]?.v) || 0);
    const sellPrice = Math.round(Number(c[8]?.v) || 0);

    if (itemsMap.has(key)) {
      const existing = itemsMap.get(key);
      existing.stock = stock;
      existing.initialStock = initialStock;
      existing.stockIn = stockIn;
      existing.stockOut = stockOut;
      if (buyPrice > 0) existing.buyPrice = buyPrice;
      if (sellPrice > 0) existing.sellPrice = sellPrice;
      existing.status = stock > 15 ? 'optimal' : stock > 5 ? 'warning' : 'critical';
      existing.activeMonth = tabName;
      existing.sourceKey = master.key;
      existing.sourceSheetName = master.nama;
    } else {
      let sku = c[0]?.v ? String(c[0].v).trim() : name;
      if (!sku || ['januari', 'februari', 'maret', 'april', 'mei', 'juni', 'juli', 'agustus', 'september', 'oktober', 'november', 'desember', 'bulan'].includes(sku.toLowerCase())) {
        sku = name;
      }
      itemsMap.set(key, {
        id: `item-${master.key}-${itemsMap.size + 1}`,
        name,
        sku,
        category: kategoriDariNama(master, name),
        stock,
        reserved: 0,
        initialStock,
        stockIn,
        stockOut,
        buyPrice,
        sellPrice,
        status: stock > 15 ? 'optimal' : stock > 5 ? 'warning' : 'critical',
        unit: 'pcs',
        sourceKey: master.key,
        sourceSheetId: master.spreadsheetId,
        sourceSheetName: master.nama,
        activeMonth: tabName,
      });
    }
  }

  return Array.from(itemsMap.values());
}

export default async function handler(req: any, res: any) {
  // CORS hanya same-origin; data stok tidak lagi terbuka tanpa masuk.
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
  res.setHeader('Cache-Control', 'private, no-store');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }
  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Method tidak didukung' });
  }
  // Sesi login ATAU token dashboard lama (jalur cadangan tim).
  if (!sesiAtauTokenValid(req)) {
    return res.status(401).json({ error: 'Belum masuk. Login dashboard atau token dashboard tidak valid.' });
  }

  try {
    const requested = (req.query?.id as string) || 'all';
    const month = (req.query?.month as string) || 'default';
    const periode = resolvePeriode(month);
    const { masters, warnings: configWarnings } = parseMasterStok();

    const terpilih = requested === 'all' || requested === 'default'
      ? masters
      : [cariMaster(masters, requested, requested)].filter(Boolean) as MasterStok[];
    if (terpilih.length === 0) {
      return res.status(400).json({ error: `Master stok "${requested}" tidak ada di konfigurasi env.`, periode });
    }

    const hasil = await Promise.all(terpilih.map(async (m) => {
      try {
        return { master: m, tab: namaTab(m, 'katalog', periode), items: await fetchMaster(m, periode), error: null as string | null };
      } catch (e: any) {
        return { master: m, tab: namaTab(m, 'katalog', periode), items: [] as any[], error: e?.message || String(e) };
      }
    }));
    const warnings = [...configWarnings, ...hasil.filter((h) => h.error).map((h) => `${h.master.nama}: ${h.error}`)];
    const merged = hasil.flatMap((h) => h.items);
    const sumber = hasil.map((h) => ({ key: h.master.key, nama: h.master.nama, tab: h.tab, ok: !h.error, jumlah: h.items.length }));

    if (hasil.every((h) => h.error)) {
      return res.status(502).json({ error: `Semua sumber stok gagal dibaca (${periode}).`, warnings, periode, sumber });
    }
    return res.status(200).json({ items: merged, warnings, periode, sumber, syncedAt: new Date().toISOString() });
  } catch (err: any) {
    return res.status(500).json({ error: err.message });
  }
}
