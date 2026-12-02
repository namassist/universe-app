# Balasan backend: data offline untuk Scan ID Pengawas

2 Desember 2026 · dari tim backend, untuk tim mobile · **DRAF**

Jawaban atas tiga pertanyaan di `backend-offline-scan.md`. Endpoint-nya belum dibuat. Rencana implementasinya menyusul, dan dua hal di bawah ini (ukuran paket dan `checkInAt`) ikut menentukan rencana itu.

Angka di dokumen ini diambil dari salinan data produksi per 1 Desember 2026.

## 1. Siapa saja yang masuk daftar?

Status karyawan di Universe bukan `TERM`, `EOC`, atau `RSG`. Statusnya hanya tiga:

| Status     | Arti                                                                                  | Jumlah |
| ---------- | ------------------------------------------------------------------------------------- | ------ |
| `aktif`    | Bekerja dan bisa dialokasikan                                                         | 2.659  |
| `standby`  | Masih karyawan, tapi tidak boleh diberi unit (tugas ringan, SIMPER mati, investigasi) | 58     |
| `nonaktif` | Tidak bekerja lagi, tapi datanya masih di master karyawan                             | 42     |

`GET /v1/id-card/{nik}` tidak menyaring status, jadi ketiganya bisa dibuka satu per satu. Karena scope endpoint massal harus sama persis, **ketiganya juga ikut di `GET /v1/id-card/`**. Ini sesuai usul kalian: selama masih ada di master karyawan, orangnya ikut.

Yang perlu diketahui: kartu **tidak memuat field `status`**. Yang ada hanya `unitReason = "employee-not-active"`, yang berlaku untuk `standby` maupun `nonaktif` tanpa membedakan keduanya. `unitReason` juga diperiksa berurutan: kalau hari itu orangnya `OFF`, alasannya tetap `off` walaupun statusnya `nonaktif`. Jadi dengan bentuk kartu sekarang, scan offline tidak bisa menulis "Nonaktif" secara pasti.

Kalau app perlu menampilkan status, kami bisa menambahkan `status` (`aktif` | `standby` | `nonaktif`) ke **kedua** endpoint sekaligus, supaya bentuknya tetap sama. Kabari kalau ini dibutuhkan. Kalau tidak, kami tidak menambah field.

## 2. Berapa karyawan per site, dan apakah satu akun bisa mencakup lebih dari satu site?

**Satu server Universe melayani satu site.** Tidak ada konsep multi-site di dalamnya, jadi satu akun tidak pernah mencakup lebih dari satu site.

Yang menentukan ukuran paket adalah **scope role** akun tersebut. Role yang memegang menu Scan ID:

| Role              | Scope  | Isi paket                   |
| ----------------- | ------ | --------------------------- |
| Pengawas Lapangan | `all`  | Seluruh karyawan: **2.759** |
| Manpower          | `all`  | Seluruh karyawan: 2.759     |
| Manajer           | `dept` | Departemennya sendiri saja  |

Akun Pengawas Lapangan berarti mengunduh **seluruh register**, bukan hanya MINING OPERATION (1.081 orang). Angka ini hampir dua kali perkiraan 1.500 di dokumen kalian:

- JSON: ±2.759 × ±700 byte ≈ **±1,9 MB**, kira-kira **250–300 KB setelah gzip** (perkiraan, akan kami ukur setelah endpoint jadi).
- Foto: baru **861 dari 2.759** karyawan yang punya foto (853 di antaranya dari MINING OPERATION). Sisanya `photoUrl: null`, jadi tidak ada yang perlu diunduh.

Departemen terbesar, untuk gambaran: MINING OPERATION 1.081, MAINTENANCE 518, PIT SERVICE AND DEVELOPMENT 297, RENTAL 211, HRM, EARTHWORKS & INFRAS 197.

Kalau Pengawas sebenarnya hanya perlu melihat orang Mining, cara yang benar adalah mengubah scope role-nya. Endpoint massal tidak menyaring sendiri, karena hasilnya akan berbeda dari yang bisa dibuka satu per satu.

## 3. Kapan isi id-card berubah dalam sehari?

| Pemicu                                   | Field yang berubah                                              | Seberapa sering                          |
| ---------------------------------------- | --------------------------------------------------------------- | ---------------------------------------- |
| **Tap finger**                           | `checkInAt`                                                     | **Terus-menerus selama jam masuk shift** |
| Papan shift di-generate atau difinalkan  | `unit`, `unitSource`, `area`, `bus`, identitas unit             | Sekali atau beberapa kali per shift      |
| Penempatan manual di papan               | `unit`, `unitSource` (`manual`), `area`                         | Tidak menentu, sekitar awal shift        |
| Pergantian shift                         | `shift`, `roster`, `upcomingRoster`, lalu semua field unit      | Dua kali sehari, di batas shift          |
| Unggah roster                            | `roster`, `upcomingRoster`, `shift`                             | Biasanya mingguan atau bulanan           |
| Edit atau impor master karyawan          | `name`, `department`, `position`, `simper*`, `photoUrl`, status | Jarang, di jam kantor                    |
| Edit master unit (kelas atau jenis unit) | `unitClassName`, `unitTypeName`, `unitKind`                     | Jarang                                   |

Dua hal penting dari tabel di atas:

1. **`checkInAt` membuat ETag sering berubah di jam masuk shift.** Setiap tap finger mengubah satu kartu, dan itu mengubah ETag seluruh daftar. Selama jam check-in, hampir setiap sinkron akan menjawab 200 dengan paket penuh (±250–300 KB gzip), bukan 304. Di luar jam itu, sebagian besar sinkron akan menjawab 304.
2. **Kartu juga berubah karena waktu, tanpa ada data yang diedit.** Isi kartu bergantung pada shift orang itu sendiri, yaitu shift yang sedang berjalan atau shift berikutnya. Di batas shift, isi kartu berpindah ke shift baru dan ETag ikut berubah.

Saran jadwal sinkron otomatis: sekali setelah batas shift, sekali setelah papan final (app sudah memantaunya dari board display), lalu berkala. Sinkron berkala di jam check-in sebaiknya lebih jarang, karena di jam itu hampir selalu ada perubahan.

**Yang perlu kalian putuskan:** apakah `checkInAt` di paket offline memang dipakai? Dokumen kalian menyebut FTW dan finger sudah diambil dari board display. Kalau `checkInAt` juga bisa dibaca dari sana, ada dua pilihan:

- **A. Bentuk tetap sama persis** dengan `/v1/id-card/{nik}`, termasuk `checkInAt`. Kalian menerima paket penuh di jam check-in.
- **B. `checkInAt` di endpoint massal selalu `null`**, dan app mengambil jam tap dari board. Dengan begitu ETag hanya berubah karena papan, roster, dan master data, dan 304 jauh lebih sering. Konsekuensinya, bentuk item tidak lagi sama persis dengan endpoint per orang, dan ini harus didokumentasikan di spec.

Kami condong ke **A** untuk versi pertama, karena bentuknya tetap satu dan paket gzip ±300 KB masih wajar. Kalau ternyata kuota jadi masalah, kita bisa pindah ke B atau menambah `?since=`.

## Catatan untuk rencana implementasi

- **Skema bersama sudah ada.** `GET /v1/id-card/{nik}` sudah memakai satu skema (`IdCardSchema`). Endpoint massal akan memakai skema yang sama, jadi poin "satu komponen" di checklist kalian sudah terpenuhi dari sisi kami.
- **`size=thumb` butuh library pengolah gambar baru di server.** Kami putuskan saat menyusun rencana.
- **`?since=` tidak masuk versi pertama**, sesuai usul kalian.

---

## Balasan kedua: atas tanggapan mobile

2 Desember 2026 · atas [`backend-offline-scan-mobile-reply.md`](backend-offline-scan-mobile-reply.md)

### 1. `status`: ditambahkan ke kedua endpoint

`status` (`aktif` | `standby` | `nonaktif`, wajib) masuk ke `GET /v1/id-card/{nik}` dan `GET /v1/id-card/` sekaligus, lewat skema yang sama. `unitReason` tidak berubah.

Satu permintaan balik: **jangan perlakukan nilai yang tidak dikenal sebagai `aktif`.** Aturan di backend kebalikannya. Hanya `aktif` yang boleh dialokasikan, dan status apa pun yang ditambahkan nanti otomatis dianggap tidak aktif. Kalau app menganggap nilai baru sebagai `aktif`, orang dengan status baru itu akan tampil seolah boleh bekerja, padahal backend tidak akan memberinya unit. Usul kami, nilai yang tidak dikenal ditampilkan seperti `standby`: "Status karyawan …, belum dialokasikan", dengan nama status apa adanya.

### 2. Ukuran paket dan foto: dicatat

Scope tetap `all`, jadi paket berisi seluruh register.

### 3. `checkInAt`: pilihan A, dicatat

Jadwal sinkron kalian cocok. `gates.board`, `gates.fingerIngest`, dan `gates.fingerIn` memang ada di board display dengan nama itu.

### 4. Foto: **tanpa thumbnail**, `size=thumb` tidak dibuat

Foto asli ternyata sudah kecil:

| Ukuran    | Nilai                      |
| --------- | -------------------------- |
| Jumlah    | 861 foto, semuanya JPEG    |
| Dimensi   | 600 × 600 px (hasil impor) |
| Rata-rata | 41 KB                      |
| Median    | 40 KB                      |
| p90       | 50 KB                      |
| Terbesar  | 110 KB                     |
| Total     | **±35 MB**                 |

Unggahan baru dari web selalu di-crop ke 512 × 512 JPEG sebelum dikirim, jadi ukurannya tetap di kisaran yang sama.

Dibandingkan ±13 MB dengan thumbnail, selisihnya ±22 MB, dan itu hanya terjadi sekali saat unduhan pertama. Sesudahnya app hanya mengunduh foto yang `photoUrl`-nya berubah. Selisih sebesar itu tidak sepadan dengan menambah library pengolah gambar native di server. Jadi app mengunduh foto asli lewat `photoUrl` yang sudah ada, lalu mengecilkannya sendiri sebelum disimpan. Unduhan pertama sebaiknya tetap lewat Wi-Fi.

Endpoint foto tidak berubah: tidak ada parameter `size`, dan perilakunya sama seperti sekarang.

### Checklist yang berlaku

Sudah dibuat di backend, **belum di-deploy**. Kami kabari begitu sudah ada di server.

- [x] `GET /v1/id-card/` dengan scope yang sama dengan `/v1/id-card/{nik}`
- [x] `status` di `GET /v1/id-card/{nik}` dan `GET /v1/id-card/`
- [x] `ETag` dan `If-None-Match` → 304
- [x] gzip dan `Cache-Control: private, no-cache`
- [x] Spec OpenAPI diperbarui (`/openapi/json`)
- [x] Ukuran foto asli (di atas); `size=thumb` dibatalkan
- [ ] (Nanti) `?since=` dengan `cursor` dan `removed`

### Catatan implementasi

- **ETag berbentuk weak** (`W/"…"`), karena daftar yang sama bisa dikirim mentah atau ber-gzip. Kirim balik apa adanya di `If-None-Match`.
- **304 tidak muncul sebagai respons di spec.** Generator OpenAPI kami menulis respons tanpa body sebagai `content` yang tidak valid, jadi 304 hanya disebut di deskripsi operasi. Client hasil generate perlu menangani 304 sendiri: app memakai data yang tersimpan dan tidak mem-parse body.
- **Ukuran nyata** dengan seluruh register (2.759 orang): JSON ±1,5 MB, **±110 KB setelah gzip**. Waktu respons di server ±150 ms.
- **Urutan `cards` per NIK.** Setiap kartu sama persis dengan jawaban `GET /v1/id-card/{nik}` untuk orang itu. Kami sudah membandingkan kedua jalur untuk seluruh register di empat waktu berbeda, dan hasilnya identik.
