

## Plan: Tier-Based Vehicle Access (Service Tier × Vehicle Mapping)

### Hasil Analisis Sistem Sekarang

**Service** (`services` table) — kelas layanan: `reguler`, `semi-executive`, `executive`. Multiplier mengalikan harga.
**Vehicle** (`vehicle_types` table) — `hiace`, `suv`, `minicar`. Setiap vehicle punya `tier_prices` JSON `{reguler: 120000, semi-executive: 160000, executive: 220000}`.
**Seat Editor** (`seat_layouts` table) — denah kursi per kombinasi `vehicle × tier`.

**Kelemahan:**
1. Di `ShuttleVehicle.tsx` (line 26), **semua** vehicle aktif ditampilkan di **semua** service tier — tidak ada filter. SUV muncul di Reguler walau seharusnya hanya Executive.
2. `tierPrices` adalah satu-satunya petunjuk tier mana yang valid, tapi tidak dipakai untuk filter — semua vehicle dianggap support semua tier.
3. Tidak ada enforcement backend: client bisa request `vehicle=suv&service=reguler` walau admin mau itu dilarang. Booking akan tetap berhasil karena RLS hanya cek schema, bukan business rule.
4. `AdminVehicles` dan `AdminServices` tidak punya UI untuk define "vehicle X tersedia di tier Y/Z".
5. Tidak ada audit trail siapa pernah lihat/booking kombinasi apa.

### Solusi
Bikin **mapping table eksplisit `vehicle_tier_access`** yang admin kelola. Filter di kedua sisi: backend (validation trigger) + frontend (UI hide).

### 1. Database Migration

**Tabel baru `vehicle_tier_access`** (mapping vehicle × service tier yang diizinkan):
```text
vehicle_id  text       (FK logical ke vehicle_types.id)
tier        text       (service tier: reguler|semi-executive|executive)
enabled     boolean    default true
created_at  timestamptz
PRIMARY KEY (vehicle_id, tier)
```
- RLS: public SELECT, admin INSERT/UPDATE/DELETE.
- Seed: untuk semua existing vehicle×tier yang sudah punya `tier_prices` → enabled=true (preserve perilaku sekarang).

**Tabel baru `vehicle_access_logs`** (audit trail):
```text
id          uuid
user_id     uuid       (nullable, anon allowed)
vehicle_id  text
tier        text
action      text       ('view_list' | 'view_detail' | 'attempt_book' | 'denied')
allowed     boolean
reason      text       (nullable, e.g. "tier_not_enabled")
created_at  timestamptz
```
- RLS: admin SELECT semua, user SELECT own (`user_id = auth.uid()`), authenticated INSERT own row.
- Cleanup: cron job via `pg_cron`-style function `purge_vehicle_access_logs()` yang hapus row >90 hari. Akan dipanggil dari edge function harian — atau cukup view yang menyaring jika cron tidak praktis.

**Backend validation trigger** `validate_shuttle_booking_tier_access` di tabel `shuttle_bookings`:
- Sebelum INSERT, cek `EXISTS (SELECT 1 FROM vehicle_tier_access WHERE vehicle_id=NEW.vehicle_id AND tier=NEW.service_tier AND enabled=true)`.
- Kalau false → `RAISE EXCEPTION 'vehicle_tier_not_allowed'` + insert row ke `vehicle_access_logs` dengan action='denied'.

### 2. Repository & Cache Layer

**Edit `src/modules/shuttle/data/cloudStore.ts`**:
- Tambah `tierAccess: Record<string, Set<tier>>` di cache (vehicleId → set of allowed tiers).
- Hydrate dari `vehicle_tier_access` di boot.
- Realtime subscribe untuk auto-refresh saat admin ubah mapping.

**Edit `src/modules/shuttle/data/repository.ts`**:
- `getAllowedTiersForVehicle(vehicleId): ServiceTier[]`
- `getAllowedVehiclesForTier(tier): VehicleType[]`
- `isVehicleAllowedInTier(vehicleId, tier): boolean`
- `saveVehicleTierAccess(matrix: Record<vehicleId, Record<tier, boolean>>): SaveResult` (admin only)
- `logVehicleAccess(userId | null, vehicleId, tier, action, allowed, reason?)` — fire-and-forget insert.

### 3. Frontend Filter (UI)

**`ShuttleService.tsx`** — saat hitung `cheapestForTier`, filter vehicle pakai `getAllowedVehiclesForTier(s.tier)`. Service tier yang tidak punya vehicle aktif sama sekali di-skip / disabled dengan badge "Tidak tersedia".

**`ShuttleVehicle.tsx`** — list vehicle pakai `getAllowedVehiclesForTier(service.tier)`. Saat list di-render, panggil `logVehicleAccess(user, v.id, tier, 'view_list', true)` (debounced sekali per session combo). Kalau hasil kosong → empty state "Belum ada kendaraan tersedia untuk kelas ini" dengan CTA balik ke service.

**`ShuttleBooking.tsx`** — saat mount, double-check `isVehicleAllowedInTier(vehicle, service)`. Kalau false → log `denied`, redirect ke `/shuttle/service` + toast "Kombinasi tidak tersedia". Backstop kalau user bypass URL.

### 4. Admin Panel: Tier × Vehicle Matrix

**Page baru `src/modules/admin/pages/AdminTierAccess.tsx`** + route `/admin/shuttle/tier-access`:
- Matrix grid: row=Vehicle, column=Service Tier, cell=Switch on/off.
- Perubahan dibatch save lewat `saveVehicleTierAccess()`.
- Sidebar entry di group "Setup Layanan" order 35 (antara Vehicles dan Seat Editor).
- Badge tooltip menjelaskan: "Kalau OFF, vehicle ini tidak muncul saat customer pilih tier tsb dan booking akan ditolak server."

**Cross-link**: Di `AdminVehicles` & `AdminServices`, tambah tombol "Atur akses tier" yang deeplink ke `/admin/shuttle/tier-access?vehicle=<id>` atau `?tier=<tier>` (tabel auto-highlight row/col).

**Page baru `src/modules/admin/pages/AdminAccessLogs.tsx`** + route `/admin/shuttle/access-logs`:
- Filter: tanggal range, vehicle, tier, action, allowed/denied, user (search).
- Table dengan paging 50/page. Default tampilkan 7 hari terakhir.
- Tombol "Purge >90 hari" (manual trigger fungsi RPC).
- Sidebar entry di group "Operasional" order 50.

### 5. Security By Design

- **Defense in depth**: filter UI (UX) + RLS read access + validation trigger di INSERT booking (backend hard gate). Bahkan kalau client di-bypass via Postman, trigger akan reject.
- **Logging**: audit log mencatat semua akses (granted & denied), user_id `auth.uid()` kalau login, anonymous null kalau guest.
- **Scalable**: tier dan vehicle baru tinggal insert row di `vehicle_tier_access` — tidak perlu ubah code. Tambah service tier baru di `services` table → admin tinggal centang di matrix.
- **No hardcoded mapping** di code; semua dari DB.

### 6. Apa yang tidak dimasukkan (sesuai jawaban)
- Tidak bikin customer membership tier (Basic/Premium/Enterprise).
- Tidak ada test suite (skip dulu).
- Tidak ada subscription/payment untuk upgrade tier.

### File Summary

**NEW**
- `supabase/migrations/<ts>_vehicle_tier_access.sql` — 2 tabel baru, RLS, trigger booking, seed dari tier_prices, fungsi purge.
- `src/modules/admin/pages/AdminTierAccess.tsx` — matrix editor.
- `src/modules/admin/pages/AdminAccessLogs.tsx` — log viewer.
- `src/modules/shuttle/data/tierAccess.ts` — helper module untuk getAllowed/log/save.

**EDIT**
- `src/modules/shuttle/data/cloudStore.ts` — hydrate + realtime tierAccess.
- `src/modules/shuttle/data/repository.ts` — re-export helpers.
- `src/modules/shuttle/pages/ShuttleService.tsx` — filter vehicle per tier untuk hitung "mulai dari".
- `src/modules/shuttle/pages/ShuttleVehicle.tsx` — filter list + log view.
- `src/modules/shuttle/pages/ShuttleBooking.tsx` — guard + log + redirect.
- `src/modules/shuttle/index.ts` — daftar 2 admin route baru.
- `src/modules/admin/pages/AdminVehicles.tsx` — tombol cross-link ke tier-access.
- `src/modules/admin/pages/AdminServices.tsx` — tombol cross-link.
- `src/integrations/supabase/types.ts` — auto-regenerated by Cloud after migration.

### Hasil
- Admin centang vehicle mana boleh di tier mana di `/admin/shuttle/tier-access`. Ubah langsung kerasa di UI customer (realtime).
- Customer hanya lihat vehicle yang diizinkan saat pilih kelas. Kalau bypass URL → trigger DB tolak dengan `vehicle_tier_not_allowed`.
- Setiap akses tercatat di `vehicle_access_logs`. Admin bisa pantau di `/admin/shuttle/access-logs`, purge >90 hari.
- Semua deklaratif: tambah tier/vehicle baru = isi mapping, tidak sentuh code.

### User Guide singkat (akan ditulis sebagai komentar di file admin baru)
1. Buka **Admin → Tier Access**.
2. Aktifkan toggle untuk kombinasi vehicle × tier yang diizinkan.
3. Save. Perubahan langsung sinkron ke semua customer yang lagi browsing.
4. Cek **Admin → Access Logs** untuk audit siapa coba akses apa.

