import { google } from 'googleapis';
import fs from 'fs';
import path from 'path';
import {
  bangunBarisMutasi,
  cariMaster,
  gabungKeterisianFormula,
  namaTab,
  parseMasterStok,
  parseTanggalMutasi,
  penandaRef,
  rencanaTulis,
  sudahAdaRef,
} from './_master.js';
import { sesiAtauTokenValid } from '../_auth.js';

// Barang masuk/keluar dari dashboard -> baris baru di tab
// "Barang Masuk/Keluar [Hijab] <Bulan Tahun>" Sheet master produknya
// (daftar master dari env STOCK_MASTER_SHEETS, lihat _master.ts), ditulis
// via service account yang sama (GOOGLE_SERVICE_ACCOUNT_JSON).
//
// Kejujuran jalur tulis:
// - Wajib token dashboard (gerbang yang ada; tidak ada peran owner/admin).
// - Master hanya dari konfigurasi env; sheetId bebas dari klien ditolak.
// - Tab bulan mutasi belum ada -> 409 menyebut nama tab, TIDAK jatuh ke
//   tab bulan lain.
// - Service account belum terpasang -> 503, bukan sukses lokal semu.
// - idempotencyKey sama (klik ulang/retry) -> tidak menulis dua kali;
//   penanda [ref:...] di kolom catatan/keterangan jadi buktinya di Sheet.
// - Sesudah tulis, baris dibaca ulang; penanda tidak ditemukan -> 502.
// - Batasan pemilik: isi/struktur/formula Sheet master yang sudah ada
//   tidak diubah sedikit pun. Hanya menambah baris baru di bawah data
//   terakhir tab masuk/keluar; sel formula dianggap terisi, baris tujuan
//   diverifikasi kosong, kolom di luar A:F tidak disentuh.

function kredensialServiceAccount(): any | null {
  if (process.env.GOOGLE_SERVICE_ACCOUNT_JSON) {
    try {
      return JSON.parse(process.env.GOOGLE_SERVICE_ACCOUNT_JSON);
    } catch {
      return null;
    }
  }
  if (process.env.GOOGLE_PRIVATE_KEY && (process.env.GOOGLE_CLIENT_EMAIL || process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL)) {
    return {
      client_email: process.env.GOOGLE_CLIENT_EMAIL || process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL,
      private_key: process.env.GOOGLE_PRIVATE_KEY.replace(/\\n/g, '\n'),
    };
  }
  const keyPath = path.resolve(process.cwd(), 'service-account.json');
  if (fs.existsSync(keyPath)) {
    try {
      return JSON.parse(fs.readFileSync(keyPath, 'utf8'));
    } catch {
      return null;
    }
  }
  return null;
}

export default async function handler(req: any, res: any) {
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Dashboard-Token, Authorization');
  // CORS hanya same-origin (pola api/orders.ts).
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

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method Not Allowed' });
  }
  if (!sesiAtauTokenValid(req)) {
    return res.status(401).json({ error: 'Belum masuk. Mutasi stok hanya untuk yang sudah login dashboard atau pemegang token dashboard.' });
  }

  try {
    const { type, sourceKey, sheetId, name, qty, keterangan, platform, catatan, date, idempotencyKey } = req.body || {};
    if (type !== 'in' && type !== 'out') {
      return res.status(400).json({ error: 'type harus "in" (barang masuk) atau "out" (barang keluar)' });
    }
    const namaBarang = String(name || '').trim();
    const jumlah = Number(qty);
    if (!namaBarang || !Number.isInteger(jumlah) || jumlah <= 0) {
      return res.status(400).json({ error: 'name wajib diisi dan qty harus bilangan bulat positif' });
    }

    const { masters } = parseMasterStok();
    const master = cariMaster(masters, sourceKey, sheetId);
    if (!master) {
      return res.status(400).json({ error: 'Master stok produk ini tidak ada di konfigurasi env (STOCK_MASTER_SHEETS). Mutasi tidak ditulis.' });
    }

    const { formattedDate, periode } = parseTanggalMutasi(date);
    const targetSheetName = namaTab(master, type === 'in' ? 'masuk' : 'keluar', periode);
    const ref = penandaRef(idempotencyKey);

    const keyData = kredensialServiceAccount();
    if (!keyData?.client_email || !keyData?.private_key) {
      return res.status(503).json({
        error: 'GOOGLE_SERVICE_ACCOUNT_JSON belum terpasang/valid di env Vercel. Mutasi TIDAK tersimpan ke Google Sheet.',
      });
    }

    const auth = new google.auth.JWT({
      email: keyData.client_email,
      key: keyData.private_key,
      scopes: ['https://www.googleapis.com/auth/spreadsheets'],
    });
    const sheets = google.sheets({ version: 'v4', auth });

    const meta = await sheets.spreadsheets.get({ spreadsheetId: master.spreadsheetId });
    const availableTabs = meta.data.sheets?.map((s) => s.properties?.title || '') || [];
    if (!availableTabs.includes(targetSheetName)) {
      return res.status(409).json({
        error: `Tab "${targetSheetName}" belum ada di Sheet master ${master.nama}. Buat tab bulan ${periode} dulu; mutasi tidak ditulis ke tab bulan lain.`,
        targetSheetName,
      });
    }

    const dataResp = await sheets.spreadsheets.values.get({
      spreadsheetId: master.spreadsheetId,
      range: `'${targetSheetName}'!A4:F10000`,
    });
    const formulaResp = await sheets.spreadsheets.values.get({
      spreadsheetId: master.spreadsheetId,
      range: `'${targetSheetName}'!A4:F10000`,
      valueRenderOption: 'FORMULA',
    });
    const rows = gabungKeterisianFormula(dataResp.data.values || [], formulaResp.data.values || []);

    if (sudahAdaRef(rows, ref)) {
      return res.status(200).json({
        success: true,
        duplicate: true,
        message: 'Mutasi ini sudah tercatat sebelumnya (kunci idempoten sama); tidak ditulis ulang.',
        master: master.nama,
        targetSheetName,
      });
    }

    const baris = bangunBarisMutasi({
      type,
      formattedDate,
      name: namaBarang,
      qty: jumlah,
      keterangan: keterangan ? String(keterangan) : undefined,
      platform: platform ? String(platform) : undefined,
      catatan: catatan ? String(catatan) : undefined,
      ref,
    });
    const { targetRow, valuesToUpdate } = rencanaTulis(rows, 4, baris, formattedDate);
    const endRow = targetRow + valuesToUpdate.length - 1;
    // Baris tujuan harus benar-benar kosong di A:F (termasuk formula);
    // bila tidak, berhenti daripada menimpa isi yang sudah ada.
    for (let r = targetRow; r <= endRow; r++) {
      const existing = rows[r - 4] || [];
      if (existing.some((c: any) => c !== undefined && c !== null && String(c).trim() !== '')) {
        return res.status(409).json({
          error: `Baris ${r} tab "${targetSheetName}" ternyata sudah berisi; mutasi tidak ditulis agar tidak menimpa data Sheet master.`,
          targetSheetName,
        });
      }
    }
    const updateRange = `'${targetSheetName}'!${baris.startCol}${targetRow}:${baris.endCol}${endRow}`;

    await sheets.spreadsheets.values.update({
      spreadsheetId: master.spreadsheetId,
      range: updateRange,
      valueInputOption: 'USER_ENTERED',
      requestBody: { values: valuesToUpdate },
    });

    // Baca ulang baris mutasi: sukses hanya bila barisnya benar-benar ada.
    const verify = await sheets.spreadsheets.values.get({
      spreadsheetId: master.spreadsheetId,
      range: `'${targetSheetName}'!A${endRow}:F${endRow}`,
    });
    const tertulis = (verify.data.values?.[0] || []).map((c: any) => String(c));
    const namaTertulis = type === 'in' ? tertulis[1] : tertulis[2];
    if (namaTertulis !== namaBarang || (ref && !tertulis.some((c) => c.includes(ref)))) {
      return res.status(502).json({
        error: `Tulis ke tab "${targetSheetName}" tidak terverifikasi di baris ${endRow}. Periksa Sheet sebelum mencoba lagi agar tidak dobel.`,
        targetSheetName,
        updateRange,
      });
    }

    return res.status(200).json({
      success: true,
      duplicate: false,
      master: master.nama,
      targetSheetName,
      updateRange,
      rowValues: baris.values,
    });
  } catch (err: any) {
    console.error('Gagal menulis mutasi stok ke Sheet:', err?.message || err);
    return res.status(500).json({ error: `Gagal menulis ke Google Sheet: ${err?.message || String(err)}` });
  }
}
