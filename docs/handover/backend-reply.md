# Balasan backend: data redesain Operator dan Pengawas

30 November 2026 · dari tim backend, untuk tim mobile

Jawaban atas `backend-operator-data-gaps.md`, `backend-pengawas-data-gaps.md`, dan `backend-seat-unit-class.md`. Semua perubahan aditif.

## Cara mengambil spec

Tidak ada `docs/openapi.json` di repo backend. Spec dibuat otomatis dari schema route dan disajikan langsung oleh API: `GET https://<host-api>/openapi/json` (halaman interaktifnya di `/openapi`). Ambil ulang dari sana lalu generate ulang client.

Field baru **baru muncul di spec setelah backend ini di-deploy dan migrasi `0067` dijalankan** di server tujuan. Sebelum itu, spec di server lama belum memuatnya. Kami kabari begitu deploy selesai.

## Ringkasan

| Item                                        | Status                            | Di mana                                            |
| ------------------------------------------- | --------------------------------- | -------------------------------------------------- |
| Operator 1 / Pengawas 1 dan 6: jenis unit   | Selesai                           | `unitKind`, `typeName`, `className` (lihat bawah)  |
| Operator 2 / Pengawas 2: jam finger pertama | Selesai                           | `gates.fingerIngest`                               |
| Operator 3: nama versi                      | Selesai                           | `/v1/mobile/version`                               |
| Operator 4: foto diri                       | Selesai                           | `GET /v1/me/photo`, `photoUrl` di `/v1/me/profile` |
| Operator 5: privasi, syarat, bantuan        | **Ditunda**                       | Tetap dialog dummy                                 |
| Operator 6: notifikasi                      | **Ditunda**                       | Tetap switch lokal                                 |
| Pengawas 3: jam penempatan manual           | Selesai                           | `fleets[].units[].placedAt`                        |
| Pengawas 4: kategori FTW                    | Selesai (board), belum di id-card | `ftwCategory`, `ftwSentAt`                         |
| Pengawas 5: roster ke depan                 | Selesai                           | `upcomingRoster` di id-card                        |

## Jenis unit

Jenis alat diambil dari **jenis unit** (`unit_types`), bukan dari kelas atau kode unit. Admin memilih jenis alat untuk tiap jenis unit di menu **Master → Jenis Unit**, tanpa deploy. Karena itu app **hanya boleh membaca `unitKind`**, jangan menebak dari `className` atau awalan kode.

`unitKind` bernilai salah satu dari: `rear-dump-truck`, `dump-truck`, `excavator`, `dozer`, `grader`, `manhaul`, `water-truck`, `other`. Nilai baru bisa ditambah nanti, dan app harus menggambar "Lainnya" untuk nilai yang tidak dikenal. Memakai nama dari dokumen seat (`rear-dump-truck`, bukan `rear-dump` seperti di dokumen Pengawas).

Isi awal (data produksi saat ini):

| `typeName`                        | `unitKind`        | Kelas (`className`) di dalamnya                                     |
| --------------------------------- | ----------------- | ------------------------------------------------------------------- |
| REAR DUMP TRUCK                   | `rear-dump-truck` | REARDUMP100T, REARDUMP60T                                           |
| DUMP TRUCK                        | `dump-truck`      | DUMPTRUCK100T, DUMPTRUCK60T, DUMPTRUCK40T, DUMPTRUCK30T             |
| EXCAVATOR                         | `excavator`       | BIGDIGGER, MEDIUMDIGGER, SMALLDIGGER, WHEELDIGGER                   |
| DOZER                             | `dozer`           | BULLDOZER20T, BULLDOZER38T, BULLDOZER60T                            |
| GRADER                            | `grader`          | GRADER14FT, GRADER16FT                                              |
| MANHAUL TRUCK                     | `manhaul`         | MANHAUL 42 SEATS, MANHAUL 45 SEATS                                  |
| WATER TRUCK                       | `water-truck`     | WATER TRUCK 16 KL, WATER TRUCK 50KL, WATERTRUCK20KL, WATERTRUCK50KL |
| BUS, CENTRAL, STANDBY, MINI TRUCK | `other`           | BUS 28 SEATS, CENTRAL, STANDBY                                      |

`BUS` sengaja `other`, bukan `manhaul`. Tebakan `unitKindFromCode()` dan `unitKindFromClass()` bisa dibuang.

Field yang ditambahkan:

| Endpoint                                                       | Field baru                                                                                                                     |
| -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `GET /v1/me/shift` → `shift.seat`                              | `className`, `typeName`, `unitKind`, `brandName`, `modelName` (semuanya nullable; `null` kalau unit tidak dikenal master data) |
| `GET /v1/fleet-allocation/actual/display` → `fleets[].units[]` | `typeName`, `unitKind` (`null` dan `""` di kartu spare, karena isinya orang)                                                   |
| `GET /v1/unit-status/`                                         | `className`, `typeName`, `unitKind`                                                                                            |
| `GET /v1/id-card/{nik}`                                        | `unitClassName`, `unitTypeName`, `unitKind` (`null` kalau `unit` adalah `SPARE` atau kosong)                                   |

Label seperti "Rigid dump" untuk Status unit (Pengawas 6) bisa memakai `typeName` ("REAR DUMP TRUCK"). Tidak ada endpoint `GET /v1/unit-classes`.

## Jam finger pertama

`gates.fingerIngest` (`"HH:MM"`, nullable) ada di `/v1/me/shift` dan di `gates` board display, dari tahap timeline `finger-ingest` (seed: D 04:30, N 16:30). Kalau tahapnya tidak aktif, nilainya `null`. Tidak ada tahap "mulai kerja" baru.

## Nama versi

`/v1/mobile/version` kini juga mengirim `latestVersionName` dan `minimumVersionName` (nullable). **Produksi belum mengisi apa pun**: `MOBILE_ANDROID_MIN_BUILD`, `_LATEST_BUILD`, `_DOWNLOAD_URL`, `_MIN_VERSION_NAME`, dan `_LATEST_VERSION_NAME` harus diisi lewat konfigurasi server supaya gerbang versi dan banner update bekerja.

## Foto diri

`GET /v1/me/profile` mengirim `photoUrl` (`/v1/me/photo?v=<file>`, `null` kalau belum ada foto). `GET /v1/me/photo` mengirim `image/*` milik pengguna yang login. Parameter `nik` diabaikan. 404 kalau belum ada foto atau file-nya hilang.

## Board display

- `placedAt`: **ISO instant**, sama dengan `seat.placedAt` di `/v1/me/shift`, bukan `"HH:MM"`. Hanya terisi untuk `source: "manual"`, dan `null` di line-up sementara. App yang mengubahnya jadi jam setempat.
- `ftwCategory`: kategori tidur hasil hitungan Universe (contoh `"Dapat Bekerja"`), bukan kata dari savera. `ftwSentAt`: jam unggah `"HH:MM"`. Keduanya `null` kalau belum unggah, atau kalau timeline belum bisa menilai (wall tanpa badge).
- `ftwCategory` dan `ftwSentAt` **belum** ada di `GET /v1/id-card/{nik}` (opsional di dokumen Pengawas). Kabari kalau dibutuhkan.

## Roster ke depan

`GET /v1/id-card/{nik}` mengirim `upcomingRoster`: tiga hari setelah tanggal shift kartu (lihat di bawah) sebagai `{ "date": "YYYY-MM-DD", "code": "D" }`, dengan kode mentah seperti `roster`. Hari yang tidak dinyatakan roster **tidak dimasukkan**, jadi array bisa berisi kurang dari tiga item, atau kosong.

## Shift di hasil scan (perbaikan 2026-11-30)

`GET /v1/id-card/{nik}` sekarang menjawab tentang **shift milik orang yang di-scan**, sama dengan `/v1/me/shift` miliknya. Kalau dia di-roster ke shift yang sedang berjalan, shift itu yang dipakai. Kalau tidak, dipakai shift berikutnya jika dia di-roster ke situ. Sebelumnya scan selalu memakai shift yang sedang berjalan di site. Akibatnya operator roster N yang di-scan sore hari terbaca "Shift D", SPARE, dan ride spare shift D.

- `shift`, `roster`, `checkInAt`, `unit`, `area`, dan `bus` semuanya mengikuti shift tersebut. `upcomingRoster` adalah tiga hari setelah tanggal shift itu.
- Orang yang tidak di-roster ke shift itu (`OFF`, `TRV`, `CR`, cuti, dan sebagainya) mendapat `unit: null`, bukan SPARE dan bukan unit PLAN-nya. Pengecualiannya adalah kursi yang benar-benar diberikan board, misalnya penempatan manual untuk orang yang dipanggil masuk. Kursi itu tetap tampil, sama seperti di Home-nya.
- Field baru `unitSource` (nullable): `"board"` berarti sudah diputuskan board, termasuk SPARE. `"manual"` berarti ditempatkan admin di board. `"plan"` berarti board belum dibuat, unit masih dari PLAN dan belum final. Nilainya `null` tepat ketika `unit` null. Untuk `"plan"`, tampilkan "Rencana, belum final" seperti di Home, jangan "Final Validasi".

## Alasan tidak dialokasikan (perbaikan 2026-12-01)

Dua masalah ditemukan di lapangan pada 1 Des:

- **Orang OFF terbaca "Masuk Shift D"** di Home kalau dia standby atau posisinya tidak dialokasi. Sekarang `/v1/me/shift` mengecek roster lebih dulu: siapa pun yang tidak masuk shift itu mendapat `status: "off"`. App tidak perlu diubah untuk perbaikan ini.
- **Alasan `not-allocated` tidak dikirim**, sehingga app menulis "Posisimu tidak termasuk alokasi unit" ke semua Operator DT yang standby. Sekarang `reason` diisi bersama `status: "not-allocated"`:
  - `employee-not-active`: status karyawan standby atau nonaktif. Usulan teks: "Status karyawan standby, belum dialokasikan".
  - `position-not-allocated`: posisinya tidak termasuk alokasi unit. Teks yang sekarang tetap dipakai.
  - Kalau keduanya berlaku, yang dikirim `employee-not-active`.

Penting untuk build app lama: `reason` sekarang bisa berisi dua nilai baru, padahal dulu untuk `not-allocated` selalu `null`. Pastikan parser enum di app tidak crash saat menemui nilai yang belum dikenal, dan memperlakukannya seperti `null`.

`GET /v1/id-card/{nik}` mendapat field baru `unitReason` (nullable). Field ini diisi tepat ketika `unit` null, dengan nilai `off`, `employee-not-active` atau `position-not-allocated` dan urutan yang sama seperti Home. Tampilkan teksnya di hasil scan saat tidak ada unit. Kasus `off` sudah ditangani app dari `roster`, jadi yang baru adalah dua alasan lainnya.

## Ditunda

- Privasi, syarat & ketentuan, dan kontak bantuan: tetap dialog dummy sampai URL dan kontaknya ada.
- Preferensi notifikasi: tidak ada perubahan API. Saran backend: switch cukup mendaftarkan atau menghapus device lewat `POST/DELETE /v1/me/push-devices`.
