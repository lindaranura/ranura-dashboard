// Uji logika tiruan stok banyak master + barang masuk/keluar.
// Jalankan: npx tsx tests/stok-master.test.ts
// Tidak menyentuh Google Sheet asli.
import assert from 'node:assert';
import {
  bangunBarisMutasi, cariMaster, namaTab, parseMasterStok,
  parseTanggalMutasi, penandaRef, periodeJakarta, rencanaTulis,
  resolvePeriode, sudahAdaRef, tokenValid,
} from '../api/inventory/_master.js';

let lulus = 0;
function cek(nama: string, fn: () => void) {
  fn(); lulus++; console.log('ok -', nama);
}

// 1) Daftar master banyak (3+) dari env, tanpa ubah kode
cek('env 3 master terbaca + prefix bawaan', () => {
  const env = { STOCK_MASTER_SHEETS: JSON.stringify([
    { key: 'swimwear', nama: 'Ranura Swimwear', spreadsheetId: 'id-a', katalogPrefix: 'Katalog Barang', masukPrefix: 'Barang Masuk', keluarPrefix: 'Barang Keluar' },
    { key: 'hijab', nama: 'Ranura Hijab & Rosal', spreadsheetId: 'id-b', katalogPrefix: 'Katalog Barang Hijab', masukPrefix: 'Barang Masuk Hijab', keluarPrefix: 'Barang Keluar Hijab' },
    { key: 'meiza', nama: 'Ranura Meiza', spreadsheetId: 'id-c' },
  ]) };
  const { masters, warnings } = parseMasterStok(env);
  assert.equal(masters.length, 3);
  assert.equal(warnings.length, 0);
  assert.equal(namaTab(masters[2], 'katalog', 'Januari 2027'), 'Katalog Barang Januari 2027');
  assert.equal(namaTab(masters[1], 'masuk', 'Januari 2027'), 'Barang Masuk Hijab Januari 2027');
  assert.equal(cariMaster(masters, 'meiza')?.spreadsheetId, 'id-c');
  assert.equal(cariMaster(masters, undefined, 'id-b')?.key, 'hijab');
  assert.equal(cariMaster(masters, 'tidak-ada', 'id-asing'), undefined);
});

cek('env rusak -> fallback 2 master lama + warning jujur', () => {
  const { masters, warnings } = parseMasterStok({ STOCK_MASTER_SHEETS: '{bukan json' });
  assert.equal(masters.length, 2);
  assert.ok(warnings[0].includes('bukan JSON valid'));
  const kosong = parseMasterStok({});
  assert.equal(kosong.masters.length, 2);
});

// 2) Ganti bulan realtime Asia/Jakarta melewati tengah malam 1 Jan 2027
cek('periode default berganti tepat tengah malam Jakarta', () => {
  const sebelum = new Date('2026-12-31T16:59:00Z'); // 23.59 WIB 31 Des
  const sesudah = new Date('2026-12-31T17:01:00Z'); // 00.01 WIB 1 Jan
  assert.equal(resolvePeriode('default', sebelum), 'Desember 2026');
  assert.equal(resolvePeriode('default', sesudah), 'Januari 2027');
  assert.equal(resolvePeriode('Desember 2026', sesudah), 'Desember 2026'); // pilihan eksplisit tetap
  assert.equal(periodeJakarta(-1, sesudah), 'Desember 2026');
  assert.deepEqual(parseTanggalMutasi(undefined, sesudah), { formattedDate: '01/01/2027', periode: 'Januari 2027' });
  assert.deepEqual(parseTanggalMutasi('2026-11-02'), { formattedDate: '02/11/2026', periode: 'November 2026' });
});

// 3) Baris masuk/keluar sesuai kolom Sheet terverifikasi
cek('baris masuk A-F dan keluar B-F', () => {
  const ref = penandaRef('123e4567-e89b-12d3-a456-426614174000');
  assert.equal(ref, '[ref:123e4567e89b]');
  const masuk = bangunBarisMutasi({ type: 'in', formattedDate: '02/11/2026', name: 'RANURA KIDS BLACK GREY XL', qty: 3, keterangan: 'PRODUKSI', platform: '', catatan: 'Batch 01', ref });
  assert.equal(masuk.startCol, 'A');
  assert.deepEqual(masuk.values, ['02/11/2026', 'RANURA KIDS BLACK GREY XL', 3, 'PRODUKSI', '', `Batch 01 ${ref}`]);
  const keluar = bangunBarisMutasi({ type: 'out', formattedDate: '02/11/2026', name: 'RANURA MALE BLACK GREEN M', qty: 1, platform: 'SHOPEE RANURA', catatan: '', ref });
  assert.equal(keluar.startCol, 'B'); // kolom A kode barang dikosongkan
  assert.deepEqual(keluar.values, ['02/11/2026', 'RANURA MALE BLACK GREEN M', 1, 'SHOPEE RANURA', ref]);
});

// 4) Rencana tulis: bawah data terakhir, pemisah hari baru, tab kosong
cek('rencana tulis sesudah baris terakhir + pemisah antarhari', () => {
  const rowsMasuk = [
    ['', '', '', '', '', ''],                                            // baris 4
    ['02/11/2026', 'RANURA KIDS BLACK GREY XL', '3', 'PRODUKSI'],        // 5
    ['', 'RANURA KIDS BLACK GREY M', '3', 'PRODUKSI'],                   // 6
  ];
  const barisHariSama = bangunBarisMutasi({ type: 'in', formattedDate: '02/11/2026', name: 'X', qty: 1 });
  assert.deepEqual(rencanaTulis(rowsMasuk, 4, barisHariSama, '02/11/2026'),
    { targetRow: 7, valuesToUpdate: [barisHariSama.values] });
  const barisHariBaru = bangunBarisMutasi({ type: 'in', formattedDate: '03/11/2026', name: 'X', qty: 1 });
  const rencana = rencanaTulis(rowsMasuk, 4, barisHariBaru, '03/11/2026');
  assert.equal(rencana.targetRow, 7);
  assert.deepEqual(rencana.valuesToUpdate[0], ['', '', '', '', '', '']);
  assert.deepEqual(rencana.valuesToUpdate[1], barisHariBaru.values);
  // tab baru hanya header: mulai baris 5
  assert.equal(rencanaTulis([[]], 4, barisHariBaru, '03/11/2026').targetRow, 5);
  // keluar: tanggal di kolom B
  const rowsKeluar = [[], ['', '02/11/2026', 'RANURA FEMALE BLACK PINK L', '1', 'SHOPEE RANURA', '']];
  const barisKeluar = bangunBarisMutasi({ type: 'out', formattedDate: '02/11/2026', name: 'Y', qty: 1 });
  assert.equal(rencanaTulis(rowsKeluar, 4, barisKeluar, '02/11/2026').targetRow, 6);
});

// 5) Idempoten: penanda yang sudah ada terdeteksi, tidak dobel
cek('ref sama terdeteksi di kolom F', () => {
  const ref = penandaRef('aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee');
  const rows = [['02/11/2026', 'X', '1', 'PRODUKSI', '', `catatan ${ref}`]];
  assert.equal(sudahAdaRef(rows, ref), true);
  assert.equal(sudahAdaRef(rows, penandaRef('ffffffff-0000-1111-2222-333333333333')), false);
  assert.equal(penandaRef('pendek'), '');
});

// 6) Gerbang token fail-closed
cek('token dashboard wajib dan cocok persis', () => {
  const env = { DASHBOARD_TOKEN: 'rahasia-uji' };
  assert.equal(tokenValid({ headers: { 'x-dashboard-token': 'rahasia-uji' } }, env), true);
  assert.equal(tokenValid({ headers: { 'x-dashboard-token': 'salah' } }, env), false);
  assert.equal(tokenValid({ headers: {} }, env), false);
  assert.equal(tokenValid({ headers: { 'x-dashboard-token': 'rahasia-uji' } }, {}), false);
});

console.log(`\n${lulus} kelompok uji lulus`);

// 8) Batasan pemilik: sel formula hasil kosong tetap dianggap terisi,
//    baris baru ditulis di bawahnya, tidak menimpa.
cek('formula kosong tidak ditimpa', async () => {});
{
  const { gabungKeterisianFormula } = await import('../api/inventory/_master.js');
  const tampil = [['02/11/2026', 'X', '1', 'PRODUKSI', '', ''], ['', '', '', '', '', '']];
  const formula = [['02/11/2026', 'X', '1', 'PRODUKSI', '', ''], ['', '=IF(A5="";"";A5)', '', '', '', '']];
  const gabung = gabungKeterisianFormula(tampil, formula);
  const baris = bangunBarisMutasi({ type: 'in', formattedDate: '02/11/2026', name: 'Y', qty: 1 });
  // baris 4 data, baris 5 formula kosong -> tujuan baris 6 (di bawahnya)
  assert.equal(rencanaTulis(gabung, 4, baris, '02/11/2026').targetRow, 6);
  console.log('ok - formula kosong tidak ditimpa (tujuan di bawahnya)');
}
