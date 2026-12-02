## Tanggapan atas balasan backend

2 Desember 2026 · dari tim mobile, atas [`backend-offline-scan-reply.md`](backend-offline-scan-reply.md)

### 1. Field `status`: **ya, tolong ditambahkan ke kedua endpoint**

| Field    | Tipe   | Wajib | Keterangan                                                                                                              |
| -------- | ------ | ----- | ----------------------------------------------------------------------------------------------------------------------- |
| `status` | string | ya    | `aktif`, `standby`, `nonaktif`. Status karyawan di master. App menganggap nilai yang tidak dikenal sama dengan `aktif`. |

Alasannya bukan hanya untuk mode offline. App sekarang juga salah menampilkan orang yang sudah keluar:

- `unitReason = "employee-not-active"` selalu ditampilkan sebagai "Status karyawan standby, belum dialokasikan". Orang `nonaktif` yang di-scan jadi terbaca seolah masih karyawan standby.
- Kalau hari itu orangnya `OFF`, `unitReason` menjadi `off`. App lalu menampilkan kartu libur dengan "Masuk lagi …" untuk orang yang sudah tidak bekerja.

Di lapangan, pengawas justru paling perlu tahu kalau ada orang `nonaktif` di area tambang. Dengan `status`, app akan menampilkan "Nonaktif, tidak bekerja lagi" dengan warna gagal, sebelum aturan roster atau unit lain. `standby` tetap memakai kalimat yang sekarang. `unitReason` tidak perlu diubah.

### 2. Ukuran paket: **2.759 orang dan scope `all` tidak masalah**

Paket ±250–300 KB gzip masih wajar. Scope role tidak perlu diubah untuk keperluan ini. Pengawas juga mengecek orang dari departemen lain yang berada di area tambang (MAINTENANCE, PIT SERVICE), jadi seluruh register justru berguna.

Untuk foto, app mengunduh **semua kartu yang punya `photoUrl`** (861 orang sekarang), bukan hanya yang masuk shift. Aturannya lebih sederhana, dan orang yang libur tetap dikenali dari wajahnya. Dengan thumbnail ±15 KB, totalnya ±13 MB sekali, lalu hanya yang berubah.

### 3. `checkInAt`: **setuju pilihan A**

Bentuk item tetap sama persis dengan `/v1/id-card/{nik}`, termasuk `checkInAt`. App memang memakainya: untuk orang yang tidak ada di papan, jam finger di hasil scan diambil dari kartu, bukan dari papan.

App akan menyesuaikan jadwal sinkron otomatis dengan tabel kalian:

- Sekali setelah batas shift.
- Sekali setelah papan final (`gates.board`).
- Berkala paling cepat sekali per 10 menit, dan **paling cepat sekali per 30 menit di jam check-in** (dari `gates.fingerIngest` sampai `gates.fingerIn` di board display).
- Sinkron manual dari Profil tidak dibatasi.

Kalau kuota ternyata jadi masalah di lapangan, kita bahas `?since=` atau pilihan B.

### 4. `size=thumb`

Kalau library pengolah gambar di server menjadi kendala, ada dua alternatif. Mohon kabari pilihan kalian:

1. **Thumbnail dibuat saat foto diunggah atau diimpor**, disimpan di samping foto asli. Biayanya hanya sekali per foto, bukan per permintaan.
2. **Tanpa thumbnail**: app mengunduh foto asli lalu mengecilkannya sendiri sebelum disimpan. Untuk menilai opsi ini, **kami perlu tahu rata-rata dan ukuran terbesar foto asli** sekarang. Kalau rata-ratanya sekitar 200 KB, 861 foto berarti ±170 MB untuk unduhan pertama. Itu hanya layak lewat Wi-Fi.

### Checklist tambahan

- [ ] `status` di `GET /v1/id-card/{nik}` dan `GET /v1/id-card/`
- [ ] Rata-rata dan ukuran terbesar foto asli, atau keputusan cara membuat `size=thumb`
