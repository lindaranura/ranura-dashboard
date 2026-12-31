// Uji logika login nama pengguna + kata sandi (tiruan, tanpa server asli).
// Jalankan: npx tsx tests/login.test.ts
import assert from 'node:assert';
import { randomBytes, scryptSync } from 'node:crypto';
import {
  buatCookieSesi, cookieKeluar, diagnostikEnvLogin, kredensialValid, konfigurasiLogin,
  sesiAtauTokenValid, sesiValid,
} from '../api/_auth.js';

let lulus = 0;
function cek(nama: string, fn: () => void) { fn(); lulus++; console.log('ok -', nama); }

const salt = randomBytes(16);
const hash = `scrypt$${salt.toString('base64')}$${scryptSync('sandi-uji-tiruan', salt, 64).toString('base64')}`;
const env = {
  DASHBOARD_USERNAME: 'pengguna-uji',
  DASHBOARD_PASSWORD_HASH: hash,
  DASHBOARD_SESSION_SECRET: 'rahasia-sesi-uji-tiruan-0123456789abcdef',
  DASHBOARD_TOKEN: 'token-lama-uji',
};

cek('login benar diterima', () => {
  assert.equal(kredensialValid('pengguna-uji', 'sandi-uji-tiruan', env), true);
});
cek('kata sandi salah ditolak', () => {
  assert.equal(kredensialValid('pengguna-uji', 'salah', env), false);
});
cek('nama pengguna salah ditolak (pesan sama, tidak membocorkan)', () => {
  assert.equal(kredensialValid('bukan-dia', 'sandi-uji-tiruan', env), false);
});
cek('env kosong fail closed', () => {
  assert.equal(konfigurasiLogin({}), null);
  assert.equal(kredensialValid('pengguna-uji', 'sandi-uji-tiruan', {}), false);
  assert.equal(buatCookieSesi('pengguna-uji', {}), null);
  assert.equal(sesiAtauTokenValid({ headers: {} }, {}), false);
});
cek('rahasia sesi terlalu pendek fail closed', () => {
  assert.equal(konfigurasiLogin({ ...env, DASHBOARD_SESSION_SECRET: 'pendek' }), null);
});
cek('cookie sesi httpOnly sah lalu kedaluwarsa ditolak', () => {
  const cookie = buatCookieSesi('pengguna-uji', env)!;
  assert.ok(cookie.includes('HttpOnly') && cookie.includes('Secure') && cookie.includes('SameSite=Lax'));
  const nilai = cookie.split(';')[0];
  assert.equal(sesiValid({ headers: { cookie: nilai } }, env), 'pengguna-uji');
  const nanti = Date.now() + 8 * 24 * 60 * 60 * 1000;
  assert.equal(sesiValid({ headers: { cookie: nilai } }, env, nanti), null);
});
cek('cookie dipalsukan ditolak', () => {
  const cookie = buatCookieSesi('pengguna-uji', env)!;
  const nilai = cookie.split(';')[0].replace(/.$/, 'x');
  assert.equal(sesiValid({ headers: { cookie: nilai } }, env), null);
});
cek('tanpa sesi dan tanpa token = 401 (gerbang tertutup)', () => {
  assert.equal(sesiAtauTokenValid({ headers: {} }, env), false);
});
cek('token dashboard lama tetap diterima (tim tidak terkunci)', () => {
  assert.equal(sesiAtauTokenValid({ headers: { 'x-dashboard-token': 'token-lama-uji' } }, env), true);
  assert.equal(sesiAtauTokenValid({ headers: { 'x-dashboard-token': 'salah' } }, env), false);
});
cek('keluar menghapus cookie', () => {
  assert.ok(cookieKeluar().includes('Max-Age=0'));
});

cek('diagnostik env lengkap semua true', () => {
  assert.deepEqual(diagnostikEnvLogin(env), { usernameAda: true, hashAda: true, secretCukupPanjang: true });
});
cek('diagnostik env kosong semua false', () => {
  assert.deepEqual(diagnostikEnvLogin({}), { usernameAda: false, hashAda: false, secretCukupPanjang: false });
});
cek('diagnostik menunjuk env yang kosong/pendek saja', () => {
  assert.deepEqual(
    diagnostikEnvLogin({ DASHBOARD_USERNAME: '  ', DASHBOARD_PASSWORD_HASH: hash, DASHBOARD_SESSION_SECRET: 'pendek' }),
    { usernameAda: false, hashAda: true, secretCukupPanjang: false },
  );
  assert.deepEqual(
    diagnostikEnvLogin({ ...env, DASHBOARD_PASSWORD_HASH: '' }),
    { usernameAda: true, hashAda: false, secretCukupPanjang: true },
  );
});

console.log(`\n${lulus} uji lulus`);
