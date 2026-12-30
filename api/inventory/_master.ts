// Konfigurasi Sheet master stok + logika murni mutasi barang masuk/keluar.
//
// Daftar master dari env STOCK_MASTER_SHEETS (JSON array), contoh format
// (nilai asli hanya di env Vercel, jangan commit):
// [
//   {"key":"swimwear","nama":"Ranura Swimwear","spreadsheetId":"<id>",
//    "katalogPrefix":"Katalog Barang","masukPrefix":"Barang Masuk",
//    "keluarPrefix":"Barang Keluar"},
//   {"key":"hijab","nama":"Ranura Hijab & Rosal","spreadsheetId":"<id>",
//    "katalogPrefix":"Katalog Barang Hijab","masukPrefix":"Barang Masuk Hijab",
//    "keluarPrefix":"Barang Keluar Hijab"}
// ]
// Menambah master = menambah satu objek di env itu (tanpa ubah kode).
// Prefix boleh dikosongkan; bawaan mengikuti pola swimwear di atas.
// Tab per bulan: "<prefix> <Bulan Tahun>", mis. "Barang Masuk Januari 2027".
//
// Bila STOCK_MASTER_SHEETS belum diisi, dipakai dua master lama
// (env STOCK_SWIMWEAR_SPREADSHEET_ID / STOCK_HIJAB_SPREADSHEET_ID, lalu
// literal lama sebagai fallback terakhir) supaya stok tidak putus sebelum
// pemilik memasang env baru.

import { timingSafeEqual } from 'crypto';

export interface MasterStok {
  key: string;
  nama: string;
  spreadsheetId: string;
  katalogPrefix: string;
  masukPrefix: string;
  keluarPrefix: string;
}

const LEGACY_SWIMWEAR_ID = '19oOIWUVLd8UiVkG8BgOI2YG1cbCsQ_Wx_EWJ3Ujo2pA';
const LEGACY_HIJAB_ID = '1dJUmz5-vh8DhSV60PVMV3bjix-TmyEtJZSQzSPv3zLM';

export const BULAN_ID = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];

function masterLama(env: Record<string, string | undefined>): MasterStok[] {
  return [
    {
      key: 'swimwear',
      nama: 'Ranura Swimwear',
      spreadsheetId: env.STOCK_SWIMWEAR_SPREADSHEET_ID || LEGACY_SWIMWEAR_ID,
      katalogPrefix: 'Katalog Barang',
      masukPrefix: 'Barang Masuk',
      keluarPrefix: 'Barang Keluar',
    },
    {
      key: 'hijab',
      nama: 'Ranura Hijab & Rosal',
      spreadsheetId: env.STOCK_HIJAB_SPREADSHEET_ID || LEGACY_HIJAB_ID,
      katalogPrefix: 'Katalog Barang Hijab',
      masukPrefix: 'Barang Masuk Hijab',
      keluarPrefix: 'Barang Keluar Hijab',
    },
  ];
}

export function parseMasterStok(env: Record<string, string | undefined> = process.env): { masters: MasterStok[]; warnings: string[] } {
  const mentah = (env.STOCK_MASTER_SHEETS || '').trim();
  if (!mentah) return { masters: masterLama(env), warnings: [] };

  let parsed: any;
  try {
    parsed = JSON.parse(mentah);
  } catch {
    return { masters: masterLama(env), warnings: ['STOCK_MASTER_SHEETS bukan JSON valid; memakai dua master lama. Perbaiki env di Vercel.'] };
  }
  if (!Array.isArray(parsed) || parsed.length === 0) {
    return { masters: masterLama(env), warnings: ['STOCK_MASTER_SHEETS harus JSON array berisi minimal satu master; memakai dua master lama.'] };
  }

  const masters: MasterStok[] = [];
  const warnings: string[] = [];
  const keyTerlihat = new Set<string>();
  parsed.forEach((m: any, i: number) => {
    const key = String(m?.key || '').trim().toLowerCase();
    const spreadsheetId = String(m?.spreadsheetId || m?.id || '').trim();
    if (!key || !spreadsheetId) {
      warnings.push(`Master stok #${i + 1} di STOCK_MASTER_SHEETS dilewati: key/spreadsheetId kosong.`);
      return;
    }
    if (keyTerlihat.has(key)) {
      warnings.push(`Master stok "${key}" duplikat di STOCK_MASTER_SHEETS; yang pertama dipakai.`);
      return;
    }
    keyTerlihat.add(key);
    masters.push({
      key,
      nama: String(m?.nama || m?.name || key).trim(),
      spreadsheetId,
      katalogPrefix: String(m?.katalogPrefix || 'Katalog Barang').trim(),
      masukPrefix: String(m?.masukPrefix || 'Barang Masuk').trim(),
      keluarPrefix: String(m?.keluarPrefix || 'Barang Keluar').trim(),
    });
  });
  if (masters.length === 0) {
    return { masters: masterLama(env), warnings: [...warnings, 'Tidak ada master valid di STOCK_MASTER_SHEETS; memakai dua master lama.'] };
  }
  return { masters, warnings };
}

export function cariMaster(masters: MasterStok[], sourceKey?: string, sheetId?: string): MasterStok | undefined {
  const key = (sourceKey || '').trim().toLowerCase();
  if (key) {
    const byKey = masters.find((m) => m.key === key);
    if (byKey) return byKey;
  }
  const id = (sheetId || '').trim();
  if (id) return masters.find((m) => m.spreadsheetId === id);
  return undefined;
}

// Periode katalog "Bulan Tahun" menurut Asia/Jakarta, digeser `geser` bulan.
export function periodeJakarta(geser = 0, now: Date = new Date()): string {
  const bagian = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta', year: 'numeric', month: 'numeric' }).formatToParts(now);
  const tahun = Number(bagian.find((p) => p.type === 'year')?.value);
  const bulan = Number(bagian.find((p) => p.type === 'month')?.value);
  const idx = bulan - 1 + geser;
  return `${BULAN_ID[((idx % 12) + 12) % 12]} ${tahun + Math.floor(idx / 12)}`;
}

// 'default'/'all'/kosong -> bulan berjalan Jakarta (dihitung ulang tiap
// panggilan, jadi polling melewati tengah malam pergantian bulan langsung
// mengikuti bulan baru). "Desember 2026" dipakai apa adanya.
export function resolvePeriode(param?: string, now: Date = new Date()): string {
  const p = (param || '').trim();
  if (!p || p === 'default' || p === 'all') return periodeJakarta(0, now);
  const m = p.match(/^([A-Za-z]+)\s+(\d{4})$/);
  if (m) {
    const nama = BULAN_ID.find((b) => b.toLowerCase() === m[1].toLowerCase());
    if (nama) return `${nama} ${m[2]}`;
  }
  const namaSaja = BULAN_ID.find((b) => b.toLowerCase() === p.toLowerCase());
  if (namaSaja) return `${namaSaja} ${periodeJakarta(0, now).split(' ')[1]}`;
  return periodeJakarta(0, now);
}

export function namaTab(master: MasterStok, jenis: 'katalog' | 'masuk' | 'keluar', periode: string): string {
  const prefix = jenis === 'katalog' ? master.katalogPrefix : jenis === 'masuk' ? master.masukPrefix : master.keluarPrefix;
  return `${prefix} ${periode}`;
}

// Tanggal mutasi: input "yyyy-mm-dd" dari dashboard, atau hari ini Jakarta.
// Mengembalikan tanggal tampil dd/mm/yyyy (format sel Sheet) + periodenya.
export function parseTanggalMutasi(date?: string, now: Date = new Date()): { formattedDate: string; periode: string } {
  const p = (date || '').trim();
  const m = p.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (m) {
    const tahun = Number(m[1]);
    const bulan = Number(m[2]);
    const hari = Number(m[3]);
    if (bulan >= 1 && bulan <= 12 && hari >= 1 && hari <= 31) {
      return {
        formattedDate: `${String(hari).padStart(2, '0')}/${String(bulan).padStart(2, '0')}/${tahun}`,
        periode: `${BULAN_ID[bulan - 1]} ${tahun}`,
      };
    }
    throw new Error(`Tanggal mutasi tidak valid: ${p}`);
  }
  if (p) throw new Error(`Tanggal mutasi harus yyyy-mm-dd: ${p}`);
  const bagian = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now);
  const ambil = (t: string) => bagian.find((x) => x.type === t)?.value || '';
  return {
    formattedDate: `${ambil('day')}/${ambil('month')}/${ambil('year')}`,
    periode: periodeJakarta(0, now),
  };
}

// Kunci idempoten: dashboard membuat satu kunci per niat simpan; penanda
// pendeknya ditulis di kolom CATATAN/KETERANGAN baris mutasi. Klik ulang /
// retry dengan kunci sama terdeteksi dari penanda itu dan tidak menulis lagi.
export function penandaRef(idempotencyKey?: string): string {
  const key = (idempotencyKey || '').trim();
  if (!/^[A-Za-z0-9-]{8,64}$/.test(key)) return '';
  return `[ref:${key.replace(/-/g, '').slice(0, 12)}]`;
}

export interface BarisMutasi {
  startCol: string;
  endCol: string;
  dateColIdx: number; // indeks kolom tanggal di rentang baca A:F
  values: (string | number)[];
}

// Struktur terverifikasi dari kedua Sheet master (tab November 2026):
// - Barang Masuk: header baris 3 A TANGGAL, B NAMA BARANG, C JUMLAH MASUK,
//   D KETERANGAN, E PLATFORM, F CATATAN. Data mulai baris 5.
// - Barang Keluar: header baris 3 A KODE BARANG, B TANGGAL, C NAMA BARANG,
//   D JUMLAH KELUAR, E ORDERAN, F KETERANGAN. Data mulai baris 5/6.
// Katalog menghitung MASUK/KELUAR dengan SUMIF nama barang persis, jadi
// nama harus sama persis dengan nama di katalog (dashboard mengirimnya).
export function bangunBarisMutasi(input: {
  type: 'in' | 'out';
  formattedDate: string;
  name: string;
  qty: number;
  keterangan?: string;
  platform?: string;
  catatan?: string;
  ref?: string;
}): BarisMutasi {
  const ref = input.ref ? ` ${input.ref}` : '';
  if (input.type === 'in') {
    return {
      startCol: 'A',
      endCol: 'F',
      dateColIdx: 0,
      values: [input.formattedDate, input.name, input.qty, input.keterangan || 'PRODUKSI', input.platform || '', `${input.catatan || ''}${ref}`.trim()],
    };
  }
  const keteranganKeluar = `${input.catatan || input.keterangan || ''}${ref}`.trim();
  return {
    startCol: 'B',
    endCol: 'F',
    dateColIdx: 1,
    values: [input.formattedDate, input.name, input.qty, input.platform || 'SHOPEE', keteranganKeluar],
  };
}

// Batasan pemilik: isi Sheet master yang sudah ada tidak boleh diubah
// sedikit pun; satu-satunya penulisan adalah menambah baris baru
// masuk/keluar. Sel berisi formula yang hasilnya kosong tampak kosong pada
// bacaan biasa, jadi keterisian baris dicek juga dari bacaan FORMULA:
// sel formula apa pun dianggap terisi dan tidak pernah ditimpa.
export function gabungKeterisianFormula(rowsTampil: any[][], rowsFormula: any[][]): any[][] {
  const jumlah = Math.max(rowsTampil.length, rowsFormula.length);
  const hasil: any[][] = [];
  for (let i = 0; i < jumlah; i++) {
    const tampil = rowsTampil[i] || [];
    const formula = rowsFormula[i] || [];
    const baris: any[] = [];
    for (let c = 0; c < 6; c++) {
      const f = formula[c];
      baris[c] = (typeof f === 'string' && f.startsWith('=')) ? f : (tampil[c] ?? '');
    }
    hasil.push(baris);
  }
  return hasil;
}

export function sudahAdaRef(rows: any[][], ref: string): boolean {
  if (!ref) return false;
  return rows.some((r) => String(r?.[5] || '').includes(ref));
}

// Rencana tulis di bawah baris data terakhir pada rentang A:F mulai
// `startRow` (baris 4, tepat di bawah header baris 3). Baris kosong pemisah
// antarhari mengikuti kebiasaan Sheet: hari baru diawali baris kosong.
export function rencanaTulis(rows: any[][], startRow: number, baris: BarisMutasi, formattedDate: string): { targetRow: number; valuesToUpdate: (string | number)[][] } {
  let maxPopulatedRow = startRow - 1;
  let lastDate = '';
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i] || [];
    // Kolom B..F menentukan baris data; kolom A keluar (kode) biasanya kosong
    // dan daftar samping di kolom G+ tidak ikut terbaca.
    const terisi = r.slice(1, 6).some((c: any) => c !== undefined && c !== null && String(c).trim() !== '')
      || (baris.dateColIdx === 0 && String(r[0] || '').trim() !== '');
    if (terisi) {
      maxPopulatedRow = startRow + i;
      const d = String(r[baris.dateColIdx] || '').trim();
      if (/^\d{2}\/\d{2}\/\d{4}$/.test(d)) lastDate = d;
    }
  }
  const targetRow = Math.max(5, maxPopulatedRow + 1);
  const valuesToUpdate: (string | number)[][] = [];
  if (maxPopulatedRow >= 5 && lastDate && lastDate !== formattedDate) {
    valuesToUpdate.push(Array(baris.values.length).fill(''));
  }
  valuesToUpdate.push(baris.values);
  return { targetRow, valuesToUpdate };
}

// Gerbang tulis: dashboard tidak punya peran owner/admin; gerbang yang ada
// adalah token dashboard yang sama dengan GET /api/orders (fail closed).
export function tokenDariRequest(req: any): string {
  const header = req.headers?.['x-dashboard-token'];
  if (typeof header === 'string' && header.trim()) return header.trim();
  const auth = req.headers?.authorization;
  if (typeof auth === 'string' && auth.toLowerCase().startsWith('bearer ')) return auth.slice(7).trim();
  return '';
}

export function tokenValid(req: any, env: Record<string, string | undefined> = process.env): boolean {
  const diharapkan = env.DASHBOARD_TOKEN || '';
  const diberikan = tokenDariRequest(req);
  if (!diharapkan || !diberikan) return false;
  const a = Buffer.from(diberikan);
  const b = Buffer.from(diharapkan);
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}
