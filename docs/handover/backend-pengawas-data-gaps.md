# Handover backend: data redesain Pengawas yang belum didukung API

29 November 2026, diperbarui 30 November 2026 · dari tim mobile

Redesain layar Pengawas (Figma: Web · Pengawas) sudah diimplementasikan di app mobile, di branch `feature/web-design-system`. Layar yang tercakup: Home, Papan (Unit) dan Cari Unit, Laporan, Scan ID, Status unit dan Riwayat unit, serta Profil. Sebagian besar data sudah tersedia di API. Untuk enam hal yang belum, app sementara memakai **dummy** atau tidak menampilkan bagian itu. Dokumen ini menjelaskan apa yang dibutuhkan, perilaku app sekarang, dan usulan perubahan API-nya.

Dokumen ini melengkapi [`backend-operator-data-gaps.md`](backend-operator-data-gaps.md). Item yang sama dengan sisi Operator hanya dirujuk, tidak ditulis ulang.

Semua usulan bersifat **aditif**. App versi lama mengabaikan key yang tidak dikenal, jadi tidak ada breaking change.

## Ringkasan

| #   | Kebutuhan                                | Layar                                                               | Perilaku app sekarang                                 | Prioritas |
| --- | ---------------------------------------- | ------------------------------------------------------------------- | ----------------------------------------------------- | --------- |
| 1   | Jenis alat untuk setiap kelas unit       | Home, Papan, Cari Unit, Laporan, Scan ID, Status unit (siluet unit) | Ditebak dari nama kelas, atau dari awalan kode unit   | Tinggi    |
| 2   | Jam finger pertama dibuka                | Home, kartu "Hari ini"                                              | Baris jam tidak ditampilkan                           | Tinggi    |
| 3   | Jam penempatan manual                    | Papan, badge "Manual 05:41"                                         | Badge "Manual" tanpa jam                              | Sedang    |
| 4   | Kategori FTW di baris papan              | Scan ID, kartu Kesiapan                                             | Baris kategori ("Dapat Bekerja") tidak ditampilkan    | Sedang    |
| 5   | Roster beberapa hari ke depan di id-card | Scan ID, hasil orang yang libur/cuti                                | Deretan "Besok / Lusa / Masuk lagi" tidak ditampilkan | Rendah    |
| 6   | Nama jenis unit di Status unit           | Status unit, Riwayat unit                                           | Hanya merek dan model ("Komatsu HD465-7")             | Rendah    |

Item Operator yang juga berlaku untuk Pengawas:

- Jam finger pertama dibuka (Operator item 2) sama dengan item 2 di bawah.
- Foto diri (Operator item 4): header Profil Pengawas juga memakai placeholder.
- Kebijakan privasi, syarat, dan bantuan (Operator item 5): grup Aplikasi di Profil Pengawas memakai dialog dummy yang sama.
- Preferensi notifikasi (Operator item 6): switch Notifikasi Pengawas ("Pemberitahuan papan dan unit") juga hanya lokal.
- Nama versi terbaru (Operator item 3): baris "Cek pembaruan" Pengawas memakai data yang sama.

Data yang **sudah** didukung dan dipakai apa adanya:

- Papan, hitungan Home, kesiapan operator, timeline, Cari Unit: `GET /v1/fleet-allocation/actual/display`
- Breakdown dan Status unit: `GET /v1/unit-status/` dan `/v1/unit-status/{code}/history`
- Laporan, termasuk filter posisi (`positions`) dan baris "NIK · posisi" (`rows[].position`): `GET /v1/reports/{kind}`
- Scan ID (identitas, SIMPER, shift, roster hari ini, finger pertama, foto): `GET /v1/id-card/{nik}` dan `/photo`
- Profil: `GET /v1/me/profile` dan `GET /v1/mobile/version`

---

## 1. Jenis alat untuk setiap kelas unit

Desain menggambar siluet unit (rear dump, dump truck, excavator, dozer, grader, water truck, manhaul) di hampir semua layar Pengawas. Contohnya grafik "Unit kosong per kelas" di Home, baris papan, baris Laporan ENO/FV, pelat Scan ID, dan baris Status unit.

Board display sudah mengirim `units[].className` (contoh `REARDUMP100T`, `DIGGER2000`). Namun tidak ada data yang menyatakan **jenis alat** untuk setiap kelas. `/v1/unit-status/` dan `/v1/id-card/{nik}` bahkan tidak mengirim kelasnya.

**Dummy sekarang** (`core/ui/component/UnitSilhouette.kt`):

- `unitKindFromClass()` menebak dari kata di nama kelas: `REARDUMP` → rear dump, `DIGGER`/`EXCAVATOR`/`LOADER` → excavator, `WATER` → water truck, `GRADER` → grader, `DOZER` → dozer, `BUS`/`MANHAUL` → manhaul, `DUMP` → dump truck.
- Jika unit tidak ada di papan, `unitKindFromCode()` menebak dari awalan kode unit (tabel di dokumen Operator item 1).

**Usulan** (pilih salah satu):

1. Tambahkan field `unitKind` di master kelas unit, lalu kirim bersama `className` di setiap tempat yang mengirim unit:

| Field      | Tipe             | Keterangan                                                                                                                                                                               |
| ---------- | ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `unitKind` | string, nullable | `rear-dump`, `dump-truck`, `excavator`, `dozer`, `grader`, `water-truck`, `manhaul`, `other`. Nilai baru boleh ditambah; app menggambar siluet "Lainnya" untuk nilai yang tidak dikenal. |

Tempatnya: `fleets[].units[]` di board display, item `/v1/unit-status/`, `GET /v1/id-card/{nik}` (untuk `unit`), dan `seat` di `/v1/me/shift` (lihat [`handover-backend-seat-unit-class.md`](handover-backend-seat-unit-class.md)).

2. Atau sediakan daftar kelas yang bisa di-cache app:

```json
GET /v1/unit-classes
[
  { "name": "REARDUMP100T", "unitKind": "rear-dump", "label": "Rigid dump" },
  { "name": "DIGGER2000", "unitKind": "excavator", "label": "Excavator" }
]
```

Opsi 2 sekaligus menjawab item 6 (`label`). Dengan opsi ini, `/v1/unit-status/` dan id-card cukup ditambah `className`.

## 2. Jam finger pertama dibuka (`gates.fingerIngest`)

Kartu "Hari ini" di Home Pengawas akan menulis "Shift D (siang) berjalan · Finger pertama mulai 04:30 · 14 unit di papan". Jamnya sama dengan Operator item 2, yaitu tahap `finger-ingest`. `gates` di board display juga belum memuatnya.

**Sekarang:** kartu hanya menulis "14 unit di papan". Dummy jam mulai kerja sudah dihapus.

**Usulan:** sama dengan Operator item 2. `gates` board display diisi oleh `shiftGateTimes()` yang sama, jadi menambahkan `fingerIngest` di sana sudah cukup untuk kedua endpoint. App hanya menampilkan jam ini di kartu "Hari ini", tidak di rail "Timeline shift".

## 3. Jam penempatan manual (`GET /v1/fleet-allocation/actual/display`)

Di Papan, kursi yang diisi manual oleh admin diberi badge **"Manual 05:41"** di desain. Baris unit board display memang mengirim `source: "manual"`, tetapi tidak ada jam penempatannya.

**Perilaku app sekarang:** badge "Manual" tanpa jam.

**Usulan:**

| Field                       | Tipe             | Keterangan                                                                                                                                                      |
| --------------------------- | ---------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `fleets[].units[].placedAt` | string, nullable | Jam penempatan, site-local `"HH:MM"` (sama dengan format `gates`) atau ISO instant. Diisi untuk `source: manual` (dan boleh juga `spare`); `null` untuk `plan`. |

`/v1/me/shift` sudah punya `seat.placedAt`, jadi formatnya bisa disamakan.

## 4. Kategori FTW di baris papan

Kartu Kesiapan di hasil Scan ID menampilkan badge FTW **dan** kategori savera di bawahnya, misalnya "FTW lolos · Dapat Bekerja". Baris unit board display hanya mengirim status `ftw` (`pass`, `late`, ...). Kategori dan jam unggahnya tidak ada.

**Perilaku app sekarang:** kartu FTW menampilkan badge dan "Batas unggah 05:22" saja; baris kategori tidak ditampilkan.

**Usulan** (di `fleets[].units[]` board display, dan opsional di `GET /v1/id-card/{nik}`):

| Field         | Tipe             | Keterangan                                                                         |
| ------------- | ---------------- | ---------------------------------------------------------------------------------- |
| `ftwCategory` | string, nullable | Kategori tidur dari savera, misalnya `"Dapat Bekerja"`. `null` kalau belum unggah. |
| `ftwSentAt`   | string, nullable | Jam unggah, site-local `"HH:MM"`. Untuk teks "Unggah 05:15".                       |

## 5. Roster beberapa hari ke depan (`GET /v1/id-card/{nik}`)

Saat yang di-scan sedang libur atau cuti, desain menampilkan kartu roster ("OFF", "Tidak dijadwalkan hari ini") dengan tiga hari berikutnya: "Besok Shift D", "Lusa Shift D", "Ganti shift Shift N". id-card hanya mengirim `roster` hari ini.

**Perilaku app sekarang:** kartu roster hari ini dan catatan "Tidak ada di papan shift ini, jadi tidak ada unit, FTW, dan finger untuk dicek." Deretan hari berikutnya tidak ditampilkan. Data jadwal sengaja tidak dikarang karena Pengawas bisa salah mengambil keputusan.

**Usulan:**

```json
"upcomingRoster": [
  { "date": "2026-10-24", "code": "D" },
  { "date": "2026-10-25", "code": "D" },
  { "date": "2026-10-26", "code": "N" }
]
```

Isinya tiga hari setelah hari ini, dengan kode roster mentah seperti `roster`. Array kosong kalau roster belum keluar. App sendiri yang menentukan label "Besok", "Masuk lagi", atau "Ganti shift".

## 6. Nama jenis unit di Status unit (`GET /v1/unit-status/`)

Desain baris Status unit menulis "**Dump truck** HD 465", dan Riwayat unit menulis "Komatsu HD 785 · **Rigid dump**" dengan "Kelas REARDUMP100T". `/v1/unit-status/` hanya mengirim `brandName` dan `modelName`.

**Perilaku app sekarang:** baris menampilkan "Komatsu HD465-7". Kelas di Riwayat unit hanya muncul kalau unit ada di papan yang sedang berjalan (diambil dari `className` board display).

**Usulan:** tambahkan `className` di item `/v1/unit-status/`. Labelnya ("Rigid dump") bisa diambil dari daftar kelas di item 1, opsi 2. Kalau tidak memakai daftar kelas, tambahkan `unitTypeName` (string, nullable).

---

## Checklist

- [ ] (1) Jenis alat per kelas: `unitKind` di semua unit, atau `GET /v1/unit-classes`
- [ ] (2) `gates.fingerIngest` di board display dan `/v1/me/shift` (satu perubahan di `shiftGateTimes()`)
- [ ] (3) `placedAt` untuk baris manual di board display
- [ ] (4) `ftwCategory` (dan `ftwSentAt`) di baris board display
- [ ] (5) `upcomingRoster` di `GET /v1/id-card/{nik}`
- [ ] (6) `className` (dan label jenis) di `/v1/unit-status/`
- [ ] Item Operator yang juga dipakai Pengawas: foto diri, dokumen dan bantuan, notifikasi, nama versi
- [ ] `docs/openapi.json` diperbarui untuk setiap field baru

Setelah tiap item tersedia, tim mobile akan mengganti dummy-nya. Lokasi dummy di kode bisa dicari dengan kata `DUMMY`.
