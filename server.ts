import express from "express";
import fs from "fs";
import path from "path";
import { createServer as createViteServer } from "vite";
import { GoogleGenAI } from "@google/genai";
import dotenv from "dotenv";
import inventorySheetHandler from "./api/inventory/sheet.js";
import inventoryUpdateStockHandler from "./api/inventory/update-stock.js";

dotenv.config();

const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: {
    headers: {
      'User-Agent': 'aistudio-build',
    }
  }
});

async function startServer() {
  const app = express();
  const PORT = 3000;

  app.use(express.json());

  // API Route for Orders (reads directly from data/telegram_orders.json)
  app.get("/api/orders", (req, res) => {
    try {
      const ordersFile = path.join(process.cwd(), 'data', 'telegram_orders.json');
      if (fs.existsSync(ordersFile)) {
        const raw = fs.readFileSync(ordersFile, 'utf8');
        return res.json(JSON.parse(raw));
      }
    } catch (e) {}
    res.json([]);
  });

  app.delete("/api/orders/:id", async (req, res) => {
    try {
      const resp = await fetch('http://localhost:3001/api/orders/' + req.params.id, {
        method: 'DELETE'
      });
      const data = await resp.json();
      return res.json(data);
    } catch (err: any) {
      return res.status(500).json({ error: err.message });
    }
  });

  app.post("/api/orders/test", async (req, res) => {
    try {
      const resp = await fetch('http://localhost:3001/api/orders/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(req.body)
      });
      const data = await resp.json();
      return res.json(data);
    } catch (err: any) {
      return res.status(500).json({ error: err.message });
    }
  });

  // Stok Barang: handler yang sama dengan Vercel (banyak Sheet master dari
  // env STOCK_MASTER_SHEETS, periode Jakarta realtime, barang masuk/keluar
  // tertulis ke tab master produknya dengan token dashboard).
  app.post("/api/inventory/update-stock", (req, res) => inventoryUpdateStockHandler(req, res));
  app.get("/api/inventory/sheet", (req, res) => inventorySheetHandler(req, res));

  app.post("/api/gemini/chat", async (req, res) => {
    try {
      const { message, history } = req.body;
      
      const systemInstruction = `
        Anda adalah AI Asisten Customer Service 24-Jam untuk toko online Ranura & Mayudee, produsen pakaian renang apung keselamatan dan perlengkapan ibadah premium di Indonesia.
        Tugas utama Anda adalah menjawab pertanyaan pelanggan di marketplace (Shopee, TikTok Shop, dll) dengan sangat cepat, ramah, profesional, dan akurat untuk mempertahankan performa chat toko di atas 95% (standar marketplace).
        
        Informasi Produk:
        1. Baju Renang Apung Ranura (SKU: RANURA-APUNG-V2)
           - Kategori: Pakaian Apung / Keselamatan Renang
           - Deskripsi: Baju renang dengan teknologi apung built-in yang menjaga tubuh tetap mengambang di air. Aman untuk pemula dan anak-anak. Bahan lycra premium anti-UV, ringan, cepat kering.
           - Ukuran: S, M, L, XL, XXL
           - Harga: Rp 450.000 per pcs
        2. Baju Renang Apung Anak Ranura (SKU: RANURA-APUNG-KIDS)
           - Kategori: Pakaian Apung / Keselamatan Renang Anak
           - Deskripsi: Versi anak dari Baju Renang Apung Ranura. Dilengkapi pelampung internal yang tidak terlihat, desain ceria dan nyaman. Cocok untuk usia 3-12 tahun.
           - Ukuran: XS (3-5th), S (5-7th), M (7-9th), L (9-12th)
           - Harga: Rp 350.000 per pcs
        3. Rompi Sholat Madani Mayudee (SKU: MAYUDEE-MADANI-M1)
           - Kategori: Perlengkapan Ibadah
           - Deskripsi: Rompi sholat katun premium yang sangat adem dan nyaman digunakan ibadah. Desain elegan dan rapi. Dilengkapi pouch (tas penyimpanan) mini eksklusif bermerk Mayudee.
           - Ukuran: M, L, XL
           - Harga: Rp 150.000 per pcs
        4. Rompi Sholat Islah Mayudee (SKU: MAYUDEE-ISLAH-I1)
           - Kategori: Perlengkapan Ibadah
           - Deskripsi: Model Islah dengan desain modern minimalis. Bahan katun combed 30s, jahitan presisi rapi, cocok untuk sehari-hari dan bepergian.
           - Ukuran: M, L, XL
           - Harga: Rp 180.000 per pcs
        5. Rompi Sholat Premium Mayudee (SKU: MAYUDEE-PREMIUM)
           - Kategori: Perlengkapan Ibadah
           - Deskripsi: Edisi premium dengan bahan katun pima ekstra lembut, detail bordir eksklusif, dan kemasan gift box. Cocok untuk hadiah.
           - Ukuran: M, L, XL
           - Harga: Rp 250.000 per pcs
        6. Kacamata Renang Antifog Ranura (SKU: RANURA-ACC-01)
           - Kategori: Aksesoris Renang
           - Deskripsi: Kacamata renang anti-fog dengan lensa polycarbonate UV protection. Tali silikon adjustable, nyaman untuk dewasa dan anak 8+.
           - Harga: Rp 75.000 per pcs

        Kebijakan Pengiriman & Operasional:
        - Pengiriman: Menggunakan SPX (Shopee Express), J&T, SiCepat, atau ambil langsung di Gudang Utama (Depok, Jawa Barat).
        - Waktu Pengemasan: Biasanya dikirim dalam 2 hari setelah pemesanan dikonfirmasi.
        - Jam Operasional Gudang: Senin - Sabtu (08:00 - 17:00 WIB). Chat asisten ini aktif 24 jam nonstop untuk merespons pembeli.
        - Garansi: Semua produk Ranura bergaransi 30 hari untuk cacat produksi.
        - Nada Bicara: Sopan, profesional, membantu, menggunakan bahasa Indonesia yang baik, informatif, ringkas, dan fokus pada solusi serta membantu memicu pembelian (sales-driven).

        Jawablah pertanyaan pelanggan berikut berdasarkan konteks di atas secara persuasif, ramah, dan solutif.
      `;

      const contents = [];
      
      if (history && Array.isArray(history)) {
        for (const msg of history) {
          contents.push({
            role: msg.sender === 'user' ? 'user' : 'model',
            parts: [{ text: msg.text }]
          });
        }
      }
      
      contents.push({
        role: 'user',
        parts: [{ text: message }]
      });

      const response = await ai.models.generateContent({
        model: "gemini-3.5-flash",
        contents: contents,
        config: {
          systemInstruction: systemInstruction,
          temperature: 0.7,
        },
      });

      res.json({ reply: response.text });
    } catch (error: any) {
      console.error("Gemini Chat API Error:", error);
      res.status(500).json({ error: error.message || "Gagal mendapatkan respon dari asisten Gemini" });
    }
  });

  // Fallback proxy to internal bot (port 3001) for unhandled /api/*
  app.all("/api/*", async (req, res, next) => {
    try {
      const targetUrl = `http://localhost:3001${req.originalUrl}`;
      const headers: any = { 'Content-Type': 'application/json' };
      if (req.headers['authorization']) headers['Authorization'] = req.headers['authorization'];
      
      const fetchOpts: any = {
        method: req.method,
        headers
      };
      if (['POST', 'PUT', 'PATCH'].includes(req.method) && req.body && Object.keys(req.body).length > 0) {
        fetchOpts.body = JSON.stringify(req.body);
      }
      
      const resp = await fetch(targetUrl, fetchOpts).catch(() => null);
      if (!resp || resp.status === 404) return next();
      
      const cType = resp.headers.get('content-type') || '';
      if (cType.includes('application/json')) {
        const json = await resp.json();
        return res.status(resp.status).json(json);
      } else {
        const text = await resp.text();
        return res.status(resp.status).send(text);
      }
    } catch (err) {
      return next();
    }
  });

  // Vite middleware for development
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  const server = app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on port ${PORT}`);
  });

  const cleanup = () => {
    console.log("Menutup Dasbor Server...");
    try { server.close(); } catch (e) {}
  };

  process.once('SIGINT', cleanup);
  process.once('SIGTERM', cleanup);
}

startServer();
