# Handover backend: data redesain Operator yang belum didukung API

29 November 2026, diperbarui 30 November 2026 · dari tim mobile

Redesain layar Operator (Figma: Web · Operator, plus frame "Cek versi" di Web · Shared) sudah diimplementasikan di app mobile, di branch `feature/web-design-system`. Sebagian besar data sudah tersedia di API. Ada enam hal yang belum. Untuk itu app sementara memakai **dummy** atau tidak menampilkan bagian itu. Dokumen ini menjelaskan apa yang dibutuhkan, dummy yang dipakai sekarang, dan usulan perubahan API-nya.

Semua usulan bersifat **aditif**. App versi lama mengabaikan key yang tidak dikenal, jadi tidak ada breaking change.

## Ringkasan

| #   | Kebutuhan                                   | Layar                             | Perilaku app sekarang               | Prioritas |
| --- | ------------------------------------------- | --------------------------------- | ----------------------------------- | --------- |
| 1   | Kelas unit di `seat`                        | Home, Unit saya (siluet di pelat) | Ditebak dari awalan kode unit       | Tinggi    |
| 2   | Jam finger pertama dibuka                   | Home, kartu "Hari ini"            | Baris jam tidak ditampilkan         | Tinggi    |
| 3   | Nama versi terbaru                          | Home (banner update), Profil      | Teks "Versi baru" tanpa nomor       | Sedang    |
| 4   | Foto diri operator                          | Profil, header                    | Ikon placeholder                    | Sedang    |
| 5   | Link kebijakan privasi, syarat, dan bantuan | Profil, grup Aplikasi             | Dialog "Dokumen ini belum tersedia" | Sedang    |
| 6   | Preferensi notifikasi                       | Profil, switch Notifikasi         | Switch lokal, tidak disimpan        | Rendah    |

Data yang **sudah** didukung dan dipakai apa adanya:

- Kesiapan FTW dan finger, timeline, dan pelat: `GET /v1/me/shift`
- Statistik "Oktober ini" (FTW lolos, finger tepat waktu, unit terbanyak): dihitung dari `/v1/me/seats`, `/v1/me/fit-to-work`, dan `/v1/me/attendance`
- "Minggu ini" dan Jadwal: `/v1/roster/`
- Gerbang versi dan banner update: `minimumBuild`, `latestBuild`, dan `downloadUrl` di `/v1/mobile/version`

---

## 1. Kelas unit di `seat` (`GET /v1/me/shift`)

Sudah dirinci di [`handover-backend-seat-unit-class.md`](handover-backend-seat-unit-class.md). Isinya: tambahkan `seat.className`, dengan nilai yang sama seperti `className` di board display, lalu kirim daftar `className` beserta jenis alatnya.

**Dummy sekarang:** `unitKindFromCode()` (`core/ui/component/UnitSilhouette.kt`) menebak jenis unit dari huruf awal kode unit:

| Awalan      | Jenis           |
| ----------- | --------------- |
| RD, HD, OHT | Rear dump truck |
| DT, ADT     | Dump truck      |
| EX, PC      | Excavator       |
| DZ, BD, D   | Dozer           |
| GR, MG      | Grader          |
| WT          | Water truck     |
| MH, BUS, MB | Manhaul         |

Awalan lain memakai gambar pengganti "Lainnya". Tebakan ini rapuh, jadi akan dibuang begitu `className` tersedia.

## 2. Jam finger pertama dibuka (`gates.fingerIngest`)

Kartu "Hari ini" di Home akan menulis **"Masuk Shift D (siang) · Finger pertama mulai 04:30"**. Jam ini adalah tahap timeline `finger-ingest` ("Ambil Data Finger"; di seed D 04:30, N 16:30), yaitu saat finger pertama dibuka.

`gates` di `/v1/me/shift` belum memuat tahap ini. `shiftGateTimes()` (`stage-time.ts`) sengaja melewatkan `ftw-ingest` dan `finger-ingest`. `GET /v1/timeline/runs` memang memuatnya, tapi butuh izin menu `timeline` yang tidak dimiliki operator. `gates.shiftStart` juga bukan jam yang dimaksud: itu tahap "Awal shift" (contoh `04:00`).

**Sekarang:** baris "Finger pertama mulai" tidak ditampilkan. Kartu hanya menulis "Masuk Shift D (siang)". Dummy jam mulai kerja (D 06:00, N 18:00) sudah dihapus.

**Usulan:** tambahkan `fingerIngest` ke `shiftGateTimes()` dan `ShiftGatesSchema`. Fungsi itu mengisi `gates` untuk `/v1/me/shift` dan board display sekaligus, jadi satu perubahan juga menjawab Pengawas item 2.

| Field                | Tipe                       | Keterangan                                                                                           |
| -------------------- | -------------------------- | ---------------------------------------------------------------------------------------------------- |
| `gates.fingerIngest` | string `"HH:MM"`, nullable | Tahap `finger-ingest`: saat finger pertama dibuka. `null` kalau timeline tidak punya tahap aktifnya. |

```json
"fingerIngest": {
  "type": "string",
  "nullable": true,
  "description": "Site-local time of the finger-ingest stage, when the first finger opens, \"HH:MM\"; null when the timeline has no active such stage.",
  "example": "04:30"
}
```

**Perilaku app:** app sudah membaca `gates.fingerIngest`. Begitu field ini dikirim, barisnya muncul tanpa perlu rilis baru. `null` atau field tidak ada berarti baris disembunyikan.

## 3. Nama versi terbaru (`GET /v1/mobile/version`)

Desain menulis "**Versi 1.1** tersedia" dan "**Unduh versi 1.1**". API hanya mengirim `latestBuild` (angka build), bukan nama versinya.

**Dummy sekarang:** "Versi baru tersedia" dan "Unduh versi baru", tanpa nomor.

**Usulan:** tambahkan dua field berikut.

| Field                | Tipe                        | Keterangan                                                                     |
| -------------------- | --------------------------- | ------------------------------------------------------------------------------ |
| `latestVersionName`  | string, nullable            | Nama versi untuk `latestBuild`, misalnya `"1.1"`.                              |
| `minimumVersionName` | string, nullable (opsional) | Nama versi untuk `minimumBuild`, untuk layar "Versi ini sudah tidak didukung". |

```json
{
  "platform": "android",
  "minimumBuild": 12,
  "latestBuild": 14,
  "latestVersionName": "1.1",
  "downloadUrl": "https://universehub.io/download/universe.apk"
}
```

**Catatan operasional:** saat ini produksi mengirim `minimumBuild`, `latestBuild`, dan `downloadUrl` semuanya `null` (dicek 29 November 2026). Gerbang versi dan banner update baru bekerja setelah nilainya diisi, dan `downloadUrl` wajib ada supaya tombol "Unduh versi baru" muncul.

## 4. Foto diri operator

Header Profil punya slot foto. `GET /v1/me/profile` tidak mengirim foto. `GET /v1/id-card/{nik}/photo` memang ada, tapi butuh menu `scan-id` (Pengawas), sehingga operator tidak bisa memuat fotonya sendiri.

**Dummy sekarang:** ikon orang sebagai placeholder.

**Usulan:**

| Perubahan                                             | Keterangan                                                                                                |
| ----------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| `photoUrl` di `GET /v1/me/profile` (string, nullable) | Path relatif seperti `photoUrl` pada id-card, misalnya `/v1/me/photo?v=…`; `null` kalau belum ada foto.   |
| `GET /v1/me/photo`                                    | Foto milik pengguna yang sedang login (scope self), `image/*`. Bentuknya sama seperti route foto id-card. |

**Perilaku app:** foto dimuat setelah layar tampil. Selama memuat, jika `null`, atau jika gagal, placeholder tetap dipakai. Pola ini sama seperti foto di Scan ID.

## 5. Kebijakan privasi, syarat & ketentuan, dan bantuan

Grup "Aplikasi" di Profil punya baris Tentang aplikasi, Kebijakan privasi, Syarat & ketentuan, dan Bantuan. Isi untuk dua dokumen dan kontak bantuan belum ada.

**Dummy sekarang:**

- Kebijakan privasi dan Syarat & ketentuan membuka dialog "Dokumen ini belum tersedia di aplikasi. Minta salinannya ke admin departemen."
- Bantuan membuka dialog berisi kalimat yang sudah ada ("Kalau datamu keliru, hubungi admin departemen.").
- Tentang aplikasi menampilkan versi dan build dari app sendiri, jadi tidak butuh API.

**Usulan:** endpoint publik (tanpa sesi), atau perluasan dari `/v1/mobile/version`:

```json
{
  "privacyUrl": "https://universehub.io/privacy",
  "termsUrl": "https://universehub.io/terms",
  "helpText": "Kalau datamu keliru, hubungi admin departemen.",
  "helpContact": {
    "label": "Admin departemen",
    "phone": "+62…",
    "whatsapp": "+62…"
  }
}
```

Semua field nullable. Kalau `null`, app tetap menampilkan dialog dummy di atas. Jika lebih mudah, dokumen bisa berupa halaman web statis di domain yang sama, sehingga cukup dua URL saja.

## 6. Preferensi notifikasi

Profil punya switch **Notifikasi** ("Pemberitahuan shift dan papan"). API sudah punya `POST/DELETE /v1/me/push-devices`, tapi app belum memakai push (FCM/APNs belum dipasang). Sebagian besar pekerjaan ini ada di sisi app.

**Dummy sekarang:** switch hanya disimpan di memori layar dan tidak berdampak apa pun.

**Pertanyaan untuk backend:** apakah switch ini cukup berarti mendaftarkan atau menghapus device lewat `push-devices`, atau perlu preferensi per akun yang tersimpan di server (misalnya `GET/PUT /v1/me/notification-settings` dengan `{ "shift": true, "board": true }`)? Kalau tidak ada kebutuhan per akun, item ini tidak memerlukan perubahan API.

---

## Checklist

- [ ] (1) `seat.className` di `/v1/me/shift`, beserta daftar kelas (lihat dokumen terpisah)
- [ ] (2) `gates.fingerIngest` di `/v1/me/shift`
- [ ] (3) `latestVersionName` (dan opsional `minimumVersionName`) di `/v1/mobile/version`; isi `minimumBuild`, `latestBuild`, dan `downloadUrl` di produksi
- [ ] (4) `photoUrl` di `/v1/me/profile` dan `GET /v1/me/photo`
- [ ] (5) URL kebijakan privasi, syarat, dan kontak bantuan
- [ ] (6) Keputusan soal preferensi notifikasi
- [ ] `docs/openapi.json` diperbarui untuk setiap field baru

Setelah tiap item tersedia, tim mobile akan mengganti dummy-nya. Lokasi dummy di kode bisa dicari dengan kata `DUMMY`.
