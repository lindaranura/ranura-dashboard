// POST /api/auth            { username, password } -> cookie sesi httpOnly
// POST /api/auth?action=logout                      -> cookie dihapus
// GET  /api/auth                                    -> { masuk, username?, terkonfigurasi, diagnostik }
//
// Salah nama pengguna/kata sandi -> 401 pesan sama, tidak membocorkan
// mana yang salah. Env login belum dipasang -> 503 pesan jujur
// (fail closed: dashboard terkunci, bukan terbuka).
import { buatCookieSesi, cookieKeluar, diagnostikEnvLogin, kredensialValid, konfigurasiLogin, sesiValid } from './_auth.js';

export default async function handler(req: any, res: any) {
  res.setHeader('Cache-Control', 'private, no-store');
  const aksi = String(req.query?.action || '');

  if (req.method === 'GET') {
    const username = sesiValid(req);
    return res.status(200).json({
      masuk: !!username,
      username: username || undefined,
      terkonfigurasi: !!konfigurasiLogin(),
      diagnostik: diagnostikEnvLogin(),
    });
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method tidak didukung' });
  }

  if (aksi === 'logout') {
    res.setHeader('Set-Cookie', cookieKeluar());
    return res.status(200).json({ ok: true });
  }

  if (!konfigurasiLogin()) {
    return res.status(503).json({
      error: 'Login dashboard belum dikonfigurasi di server (env DASHBOARD_USERNAME, DASHBOARD_PASSWORD_HASH, DASHBOARD_SESSION_SECRET). Dashboard terkunci sampai pemilik memasangnya di Vercel.',
    });
  }

  const username = String(req.body?.username || '');
  const password = String(req.body?.password || '');
  if (!kredensialValid(username, password)) {
    return res.status(401).json({ error: 'Nama pengguna atau kata sandi salah.' });
  }

  const cookie = buatCookieSesi(username.trim());
  if (!cookie) {
    return res.status(503).json({ error: 'Login dashboard belum dikonfigurasi di server.' });
  }
  res.setHeader('Set-Cookie', cookie);
  return res.status(200).json({ ok: true, username: username.trim() });
}
