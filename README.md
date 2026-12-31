# Alma Care API (NestJS + PostgreSQL + Redis + Google Drive)

Backend resmi untuk aplikasi Flutter **Alma Care**, menggantikan Google Sheets dengan **PostgreSQL** dan **Redis** sambil tetap menyimpan seluruh foto di **Google Drive** (*zero disk storage* di server).

## Fitur Utama
- **Multi-Login Aman:** 1 akun bisa login di beberapa HP sekaligus (default maks 5 sesi aktif), data sinkron via `user_id` dari JWT.
- **Keamanan Auth:** PIN di-hash **Argon2id**, JWT access token pendek (15m), **refresh token rotation** dengan reuse detection, progressive account lockout.
- **Reset PIN via OTP WhatsApp:** Menggunakan service `reminder-bot` (`POST /send-message` + `X-API-KEY`), tidak pernah mengirim PIN permanen.
- **Anti-Race Condition:** Transaksi PostgreSQL, unique constraint komposit, optimistic locking (`version`), dan Redis distributed lock (Lua release).
- **Idempotency:** Mendukung header `Idempotency-Key` pada endpoint mutasi untuk mencegah double data saat retry jaringan.
- **Redis Caching:** Master data cache global + **versioned per-user cache** (`INCR` setelah write commit) dengan proteksi *cache stampede*.
- **Google Drive API v3 (OAuth2 Refresh Token):** Foto diunggah *in-memory* (maks 5 MB, cek magic bytes), tetap **private**, dan di-stream langsung ke client via JWT atau short-lived signed URL.
- **Docker:** Mengikuti pola `admin-pos` (multi-stage `node:22-alpine`, non-root, memory cap, Traefik HTTPS `alma-api.mahardikaws.net`).

## Menjalankan dengan Docker

1. Salin `.env.example` ke `.env` dan isi seluruh nilai wajib (`POSTGRES_PASSWORD`, `REDIS_PASSWORD`, `JWT_ACCESS_SECRET`, `MEDIA_SIGNING_SECRET`, serta kredensial Google Drive OAuth2).
2. Jalankan migrasi & seed master data:
   ```bash
   docker compose up -d db redis
   docker compose --profile tools run --rm migrate
   docker compose --profile tools run --rm migrate pnpm prisma:seed
   ```
3. Jalankan API:
   ```bash
   docker compose up -d api
   ```
4. Cek kesiapan:
   - Health: `GET /api/v1/health/ready`
   - Swagger (dev / jika `SWAGGER_ENABLED=true`): `/api/docs`

## Koneksi ke `reminder-bot` (OTP Reset PIN)
Tambahkan env di server `reminder-bot`:
```bash
export WA_BOT_HOST=0.0.0.0   # atau 127.0.0.1 jika satu host
export WA_BOT_PORT=8788
export WA_BOT_API_KEY="samakan-dengan-WA_BOT_API_KEY-di-alma-care-api"
node index.js
```
Lalu di `.env` `alma-care-api`, set:
```env
OTP_SENDER_MODE=whatsapp
WA_BOT_URL=http://host.docker.internal:8788
WA_BOT_API_KEY=samakan-dengan-WA_BOT_API_KEY
```
