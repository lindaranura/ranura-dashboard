import React, { useEffect, useState } from 'react';

// Gerbang login nama pengguna + kata sandi sebelum dashboard tampil.
// Sesi disimpan server sebagai cookie httpOnly; komponen ini hanya
// bertanya status ke GET /api/auth dan mengirim login ke POST /api/auth.
// Env login belum dipasang di server -> pesan jujur, dashboard terkunci.
export default function LoginGate({ children }: { children: React.ReactNode }) {
  const [status, setStatus] = useState<'memeriksa' | 'masuk' | 'keluar' | 'belum-terkonfigurasi'>('memeriksa');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [mengirim, setMengirim] = useState(false);

  const periksa = async () => {
    try {
      const res = await fetch('/api/auth');
      const data = await res.json().catch(() => null);
      if (data?.masuk) setStatus('masuk');
      else if (data && data.terkonfigurasi === false) setStatus('belum-terkonfigurasi');
      else setStatus('keluar');
    } catch {
      setStatus('keluar');
    }
  };

  useEffect(() => { periksa(); }, []);

  const masuk = async (e: React.FormEvent) => {
    e.preventDefault();
    setMengirim(true);
    setError('');
    try {
      const res = await fetch('/api/auth', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password }),
      });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.ok) {
        setPassword('');
        setStatus('masuk');
      } else {
        setError(data?.error || 'Login gagal. Coba lagi.');
        if (res.status === 503) setStatus('belum-terkonfigurasi');
      }
    } catch {
      setError('Tidak bisa menghubungi server. Coba lagi.');
    } finally {
      setMengirim(false);
    }
  };

  if (status === 'masuk') return <>{children}</>;

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-50 px-4 font-sans">
      <div className="w-full max-w-sm rounded-2xl border border-slate-200 bg-white p-8 shadow-sm">
        <h1 className="text-lg font-bold text-slate-900">Dashboard Ranura</h1>
        <p className="mt-1 text-sm text-slate-500">Masuk dengan nama pengguna dan kata sandi.</p>

        {status === 'memeriksa' && (
          <p className="mt-6 text-sm text-slate-500">Memeriksa sesi…</p>
        )}

        {status === 'belum-terkonfigurasi' && (
          <div className="mt-6 rounded-xl bg-amber-50 border border-amber-200 p-4 text-sm text-amber-800">
            Login dashboard belum dikonfigurasi di server. Pemilik perlu memasang
            env <span className="font-mono">DASHBOARD_USERNAME</span>,{' '}
            <span className="font-mono">DASHBOARD_PASSWORD_HASH</span>, dan{' '}
            <span className="font-mono">DASHBOARD_SESSION_SECRET</span> di Vercel,
            lalu redeploy. Dashboard terkunci sampai saat itu.
          </div>
        )}

        {status === 'keluar' && (
          <form onSubmit={masuk} className="mt-6 space-y-4">
            <div>
              <label htmlFor="login-username" className="block text-sm font-semibold text-slate-700">Nama pengguna</label>
              <input
                id="login-username"
                type="text"
                autoComplete="username"
                required
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none"
              />
            </div>
            <div>
              <label htmlFor="login-password" className="block text-sm font-semibold text-slate-700">Kata sandi</label>
              <input
                id="login-password"
                type="password"
                autoComplete="current-password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none"
              />
            </div>
            {error && <p className="text-sm font-semibold text-red-600">{error}</p>}
            <button
              type="submit"
              disabled={mengirim}
              className="w-full rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-bold text-white hover:bg-blue-700 disabled:opacity-60"
            >
              {mengirim ? 'Memeriksa…' : 'Masuk'}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}

// Tombol keluar: menghapus cookie sesi di server lalu memuat ulang
// halaman sehingga gerbang login tampil lagi.
export function TombolKeluar() {
  const keluar = async () => {
    try { await fetch('/api/auth?action=logout', { method: 'POST' }); } catch { /* tetap muat ulang */ }
    window.location.reload();
  };
  return (
    <button
      onClick={keluar}
      className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
    >
      Keluar
    </button>
  );
}
