## Plan: On-Demand Ride (Realtime via Supabase)

### Konteks

- `rides` table sudah ada (status enum `pending|accepted|arriving|in_progress|completed|cancelled|rejected`), RLS sudah benar (rider INSERT, driver claim, rider read own).
- Hook `useActiveRide`, `useLiveDriverPosition`, `findNearestOnlineDriver` sudah tersedia.
- `RideHome.tsx` saat ini **murni mock** — animasi dummy, tidak `INSERT` ke Supabase, tidak menunggu driver beneran. Yang perlu kita lakukan: **rebuild flow biar real-time end-to-end**.

### Mapping Status → Stage

```text
idle        → user cari pickup/dest
searching   → status='pending' (insert ride, tunggu driver)
accepted    → status='accepted' atau 'arriving' (driver menjemput)
ongoing     → status='in_progress' (jalan ke tujuan)
completed   → status='completed'
cancelled   → user/driver batal
```

### Arsitektur File

```text
src/modules/ride/
  pages/RideHome.tsx                ← REWRITE: 6 stage UI + Supabase integration
  hooks/useNearbyDrivers.ts (NEW)   ← realtime list driver online dengan posisi
  hooks/useRideFlow.ts (NEW)        ← state machine: createRide, cancel, listen
  data/ride.ts                      ← extend: tipe RideStage, helper status→stage
  index.ts                          ← wrap /ride dengan requireAuth (login wajib)
```

### 1. Hook `useRideFlow` (NEW)

Inti state machine ride untuk **rider side**:

```ts
function useRideFlow(userId: string | null) {
  const [rideId, setRideId] = useState<string | null>(null);
  const { ride } = useActiveRide(rideId);   // realtime row

  const createRide = async (payload: { pickup, dest, rideType, fare, distance }) => {
    const { data } = await supabase.from('rides').insert({
      rider_id: userId,
      status: 'pending',
      pickup_lat, pickup_lng, pickup_name,
      dest_lat, dest_lng, dest_name,
      ride_type, fare, distance_km,
    }).select('id').single();
    setRideId(data.id);
  };

  const cancelRide = async () => {
    if (!rideId) return;
    await supabase.from('rides').update({ status: 'cancelled' }).eq('id', rideId);
    setRideId(null);
  };

  // derive stage dari ride.status
  const stage: RideStage = !ride ? 'idle' 
    : ride.status === 'pending' ? 'searching'
    : ride.status === 'accepted' || ride.status === 'arriving' ? 'accepted'
    : ride.status === 'in_progress' ? 'ongoing'
    : ride.status === 'completed' ? 'completed'
    : 'idle';

  return { ride, stage, createRide, cancelRide, reset: () => setRideId(null) };
}
```

- Saat rider mount halaman: cek apakah ada ride aktif (status pending/accepted/in_progress) milik user → resume otomatis.
- Saat status berubah ke `completed` atau `cancelled` → keep `rideId` sampai user click "Pesan lagi" (reset).

### 2. Hook `useNearbyDrivers` (NEW)

- Initial fetch: `drivers WHERE is_online=true AND current_lat IS NOT NULL`.
- Realtime subscribe ke `postgres_changes` UPDATE pada `drivers` (filter is_online).
- Filter di client berdasarkan radius (≤5km dari pickup).
- Return array `{id, lat, lng}` untuk render marker mobil di map.

### 3. RideHome.tsx — Rewrite

**Layout**: full-screen map (Leaflet/OSM) + bottom sheet yang berubah berdasarkan `stage`.

#### Stage `idle` (Map + Search)

- Marker user current location (gunakan `navigator.geolocation` saat mount, fallback DEFAULT_LOCATION).
- Marker mobil hijau untuk setiap nearby driver (dari `useNearbyDrivers`) — re-render saat driver bergerak.
- Bottom sheet: 2 button input "Jemput di" & "Tujuan" → buka sheet POI picker (sudah ada, list `POIS`).
- Saat keduanya terisi → tampilkan polyline pickup→dest, fit bounds, lanjut ke ride selection.

#### Stage `idle` lanjutan (Ride Selection)

- Pilih `RIDE_OPTIONS` (Bike / Car / Car XL) dengan estimasi harga = `basePrice + pricePerKm * distance`.
- Tombol "Pesan {RideName}" → panggil `createRide()` → status awal `pending` → masuk stage `searching`.

#### Stage `searching` (Driver Searching)

- Spinner + teks "Mencari driver terdekat…".
- Tombol Batalkan → `cancelRide()`.
- **Tidak perlu** auto-assign di client — driver yang ACCEPT lewat halaman driver akan UPDATE `rides` row, dan `useActiveRide` realtime akan langsung pindahkan ke stage `accepted`.
- Tampilkan badge LIVE jumlah driver di sekitar (dari nearby drivers) supaya UX ada konteks.

#### Stage `accepted` (Driver Coming)

- Map: marker pickup, marker dest, marker driver realtime (pakai `useLiveDriverPosition(ride.driver_id)`).
- Polyline driver→pickup (dashed orange).
- Bottom card: foto + nama driver + plat + rating (fetch sekali dari `drivers` + `profiles` join), badge LIVE 🟢, tombol Phone/Chat (placeholder).
- Tombol Batalkan tetap ada selama belum `in_progress`.

#### Stage `ongoing` (In Trip)

- Polyline pickup→dest tetap, marker driver realtime bergerak menuju dest.
- Bottom card: ETA estimasi (dari distance & speed asumsi 40km/h), info driver, harga.
- Tidak ada Batalkan; user tunggu driver complete trip.

#### Stage `completed`

- Card success: ✓ Perjalanan selesai, total fare, tombol Beri Rating (placeholder), tombol "Pesan Lagi" → `reset()` → kembali ke `idle`.

### 4. Geolocation User

- `navigator.geolocation.getCurrentPosition` saat mount; kalau allow → set sebagai default pickup (label "Lokasi saya"). Kalau reject → fallback `DEFAULT_LOCATION`.
- Tambah POI virtual "📍 Lokasi Anda" di list picker bagian atas.

### 5. Auth & Route

- `/ride` butuh login (rider_id NOT NULL untuk insert + RLS). Update `src/modules/ride/index.ts`:

```ts
{ path: "/ride", element: lazyEl(...), requireAuth: true }
```

- Kalau belum login → registry redirect ke `/auth?from=/ride`.

### 6. Hapus / Cleanup

- Stage `finding` lama (mock animasi setTimeout 2.2s) **dihapus**, diganti realtime listener.
- Animasi mock interval driver bergerak **dihapus** — pakai posisi realtime dari `useLiveDriverPosition`. (Fallback animasi tidak diperlukan karena di production driver app yang update posisi.)

### 7. Types & Helpers

**Edit `src/modules/ride/data/ride.ts**` — tambah:

```ts
export type RideStage = 'idle' | 'searching' | 'accepted' | 'ongoing' | 'completed';
export const stageFromStatus = (s?: RideStatus): RideStage => { ... };
export const estimateEtaMin = (km: number, kmh = 40) => Math.max(1, Math.round(km / kmh * 60));
```

### 8. RLS / DB

**Tidak perlu migration** — tabel `rides`, `drivers`, `driver_locations`, RLS sudah benar. Realtime publication untuk `rides` & `drivers` perlu dipastikan aktif. Cek di kode: kalau hook `useActiveRide` & `useIncomingRides` sudah dipakai, biasanya sudah aktif. Kalau belum, tambah migration kecil:

```sql
ALTER PUBLICATION supabase_realtime ADD TABLE public.rides;
ALTER PUBLICATION supabase_realtime ADD TABLE public.drivers;
ALTER TABLE public.rides REPLICA IDENTITY FULL;
ALTER TABLE public.drivers REPLICA IDENTITY FULL;
```

(Akan ditambahkan defensif dengan `IF NOT EXISTS`-style guard.)

### 9. File Summary

**EDIT**

- `src/modules/ride/pages/RideHome.tsx` — rewrite total
- `src/modules/ride/data/ride.ts` — tambah `RideStage`, helpers
- `src/modules/ride/index.ts` — `requireAuth: true`

**NEW**

- `src/modules/ride/hooks/useRideFlow.ts`
- `src/modules/ride/hooks/useNearbyDrivers.ts`
- 1 migration SQL (defensif, enable realtime publication)

### 10. Tidak Termasuk

- Routing OSRM untuk polyline jalan beneran (pakai garis lurus pickup↔dest dulu).
- Chat/call beneran (button placeholder).
- Rating submit ke DB (UI saja, bisa fitur lanjutan).
- Surge pricing, promo code, payment gateway (sudah ada di shuttle, bisa direuse di iterasi berikutnya).

### Hasil

- Rider buka `/ride` → pilih jemput & tujuan → pilih kendaraan → INSERT row `rides` (status `pending`).
- Driver app (sudah ada di `/driver`) listen `useIncomingRides`, accept → UPDATE `rides.status='accepted'`.
- Rider page langsung pindah stage tanpa polling, marker driver bergerak realtime dari kolom `drivers.current_lat/lng` (di-update oleh driver app via `useDriverLocation`).
- Status `in_progress` & `completed` di-trigger oleh driver app → rider page sinkron.
- Full state machine: `idle → searching → accepted → ongoing → completed` dengan resume support kalau user refresh.