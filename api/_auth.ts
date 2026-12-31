// Login nama pengguna + kata sandi dashboard (keputusan pemilik 30 Des 2026).
//
// Kredensial hanya dari env Vercel yang dipasang pemilik sendiri:
// - DASHBOARD_USERNAME
// - DASHBOARD_PASSWORD_HASH  format: scrypt$<salt base64>$<hash base64>
//   (kata sandi tidak pernah plaintext di kode/repo/chat)
// - DASHBOARD_SESSION_SECRET rahasia penanda tangan sesi (>= 32 karakter)
//
// Env belum lengkap -> fail closed: login ditolak dengan pesan jujur dan
// endpoint data tetap terkunci, bukan terbuka. Sesi cookie httpOnly
// bertanda tangan HMAC, berlaku 7 hari. Token dashboard lama tetap
// diterima endpoint sebagai jalur cadangan tim (lihat sesiAtauTokenValid).
import { createHmac, scryptSync, timingSafeEqual } from 'node:crypto';

export const NAMA_COOKIE_SESI = 'ranura_session';
const UMUR_SESI_DETIK = 7 * 24 * 60 * 60;

type Env = Record<string, string | undefined>;

export function konfigurasiLogin(env: Env = process.env): { username: string; passwordHash: string; sessionSecret: string } | null {
  const username = (env.DASHBOARD_USERNAME || '').trim();
  const passwordHash = (env.DASHBOARD_PASSWORD_HASH || '').trim();
  const sessionSecret = env.DASHBOARD_SESSION_SECRET || '';
  if (!username || !passwordHash || sessionSecret.length < 32) return null;
  return { username, passwordHash, sessionSecret };
}

// Diagnostik env login (keputusan pemilik 31 Des 2026): boolean per env
// saja, tanpa nilai dan tanpa panjang persis, supaya env mana yang
// kosong/terlalu pendek bisa ditunjuk tanpa membocorkan rahasia.
export function diagnostikEnvLogin(env: Env = process.env): { usernameAda: boolean; hashAda: boolean; secretCukupPanjang: boolean } {
  return {
    usernameAda: !!(env.DASHBOARD_USERNAME || '').trim(),
    hashAda: !!(env.DASHBOARD_PASSWORD_HASH || '').trim(),
    secretCukupPanjang: (env.DASHBOARD_SESSION_SECRET || '').length >= 32,
  };
}

function samaKonstan(a: string, b: string): boolean {
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ba.length !== bb.length) {
    // Tetap bandingkan dengan dirinya agar waktu tidak membocorkan panjang.
    timingSafeEqual(ba, ba);
    return false;
  }
  return timingSafeEqual(ba, bb);
}

export function kataSandiCocok(kataSandi: string, passwordHash: string): boolean {
  const bagian = passwordHash.split('$');
  if (bagian.length !== 3 || bagian[0] !== 'scrypt') return false;
  try {
    const salt = Buffer.from(bagian[1], 'base64');
    const diharapkan = Buffer.from(bagian[2], 'base64');
    if (salt.length < 8 || diharapkan.length < 16) return false;
    const hasil = scryptSync(kataSandi, salt, diharapkan.length);
    return timingSafeEqual(hasil, diharapkan);
  } catch {
    return false;
  }
}

// Benar hanya bila nama pengguna DAN kata sandi cocok; pemanggil tidak
// membedakan mana yang salah ke pengguna.
export function kredensialValid(username: string, kataSandi: string, env: Env = process.env): boolean {
  const cfg = konfigurasiLogin(env);
  if (!cfg || !username || !kataSandi) return false;
  const userCocok = samaKonstan(username.trim(), cfg.username);
  const sandiCocok = kataSandiCocok(kataSandi, cfg.passwordHash);
  return userCocok && sandiCocok;
}

function tandaTangan(payload: string, secret: string): string {
  return createHmac('sha256', secret).update(payload).digest('base64url');
}

export function buatCookieSesi(username: string, env: Env = process.env, sekarangMs = Date.now()): string | null {
  const cfg = konfigurasiLogin(env);
  if (!cfg) return null;
  const payload = Buffer.from(JSON.stringify({ u: username, exp: Math.floor(sekarangMs / 1000) + UMUR_SESI_DETIK })).toString('base64url');
  const nilai = `${payload}.${tandaTangan(payload, cfg.sessionSecret)}`;
  return `${NAMA_COOKIE_SESI}=${nilai}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${UMUR_SESI_DETIK}`;
}

export function cookieKeluar(): string {
  return `${NAMA_COOKIE_SESI}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;
}

function cookieDariRequest(req: any, nama: string): string {
  const header = req.headers?.cookie;
  if (typeof header !== 'string') return '';
  for (const potong of header.split(';')) {
    const idx = potong.indexOf('=');
    if (idx > 0 && potong.slice(0, idx).trim() === nama) return potong.slice(idx + 1).trim();
  }
  return '';
}

// Nama pengguna sesi bila cookie sah dan belum kedaluwarsa, selain itu null.
export function sesiValid(req: any, env: Env = process.env, sekarangMs = Date.now()): string | null {
  const cfg = konfigurasiLogin(env);
  if (!cfg) return null;
  const nilai = cookieDariRequest(req, NAMA_COOKIE_SESI);
  const titik = nilai.lastIndexOf('.');
  if (titik <= 0) return null;
  const payload = nilai.slice(0, titik);
  const tanda = nilai.slice(titik + 1);
  if (!samaKonstan(tanda, tandaTangan(payload, cfg.sessionSecret))) return null;
  try {
    const isi = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (typeof isi.u !== 'string' || isi.u !== cfg.username) return null;
    if (typeof isi.exp !== 'number' || isi.exp <= Math.floor(sekarangMs / 1000)) return null;
    return isi.u;
  } catch {
    return null;
  }
}

// Gerbang endpoint data/mutasi: sesi login ATAU token dashboard lama.
// Token lama dipertahankan supaya tim yang sudah memegangnya tidak
// terkunci keluar saat login baru dipasang; pemilik bisa mencabutnya
// nanti dengan mengganti/menghapus DASHBOARD_TOKEN di Vercel.
export function sesiAtauTokenValid(req: any, env: Env = process.env): boolean {
  if (sesiValid(req, env)) return true;
  const diharapkan = env.DASHBOARD_TOKEN || '';
  if (!diharapkan) return false;
  const header = req.headers?.['x-dashboard-token'];
  let diberikan = typeof header === 'string' ? header.trim() : '';
  if (!diberikan) {
    const auth = req.headers?.authorization;
    if (typeof auth === 'string' && auth.toLowerCase().startsWith('bearer ')) diberikan = auth.slice(7).trim();
  }
  return !!diberikan && samaKonstan(diberikan, diharapkan);
}
