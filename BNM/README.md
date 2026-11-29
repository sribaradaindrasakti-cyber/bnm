# BNM — Barada Network Maps

Aplikasi GIS FTTH & Integrasi OLT (Hioso Web / HSGQ Telnet CLI) siap deploy ke **GitHub + Vercel + Supabase**.

## 1. Setup Database Supabase
1. Buat project baru di [Supabase](https://supabase.com).
2. Buka **SQL Editor -> New Query**, salin isi file `supabase/schema.sql`, lalu klik **Run**.
3. Buka **Project Settings -> API**, catat:
   - `Project URL` (`SUPABASE_URL`)
   - `service_role` secret key (`SUPABASE_SERVICE_ROLE_KEY`)

## 2. Push ke GitHub
1. Buat repository baru di GitHub.
2. Upload/push seluruh isi folder `BNM` (`.env` otomatis diabaikan oleh `.gitignore`).

## 3. Deploy ke Vercel
1. Import repository GitHub tersebut di [Vercel](https://vercel.com).
2. Pada bagian **Environment Variables**, tambahkan:
   - `SUPABASE_URL`
   - `SUPABASE_SERVICE_ROLE_KEY`
3. Klik **Deploy**.

## 4. Menjalankan di Lokal
Jalankan `START_ISP_MAPS.bat` (membuka `http://localhost:3005`).
