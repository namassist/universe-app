# Backend untuk update app (sideload): yang perlu dikerjakan app

5 Desember 2026 · dari tim backend, untuk tim mobile

App dirilis tanpa Play Store, jadi app sendiri yang memeriksa dan memasang
update. Rilis kini dikelola dari web (**Setting → Versi Android**), tidak lagi
lewat konfigurasi server. Aturan lengkapnya ada di `docs/prd.md`, bagian
_App releases (Setting → Versi Android)_. iOS belum ikut.

## Ringkasan

| Item                               | Status                                                                      |
| ---------------------------------- | --------------------------------------------------------------------------- |
| `GET /v1/mobile/version`           | **Berubah:** `downloadUrl` kini relatif, ada `sha256`, `sizeBytes`, `notes` |
| `GET /v1/mobile/releases/{id}/apk` | **Baru:** unduhan APK tanpa session, bisa dilanjutkan (`Range`)             |
| Env `MOBILE_ANDROID_*`             | **Dihapus:** nilai datang dari rilis yang di-upload admin                   |
| Dialog update, unduh & pasang      | Menunggu app                                                                |

## `GET /v1/mobile/version?platform=android`

Tanpa session, dipanggil setiap app dibuka dan saat kembali ke foreground
(beri jeda, misalnya paling cepat sekali per 30 menit).

```json
{
  "platform": "android",
  "minimumBuild": 12,
  "latestBuild": 14,
  "minimumVersionName": "1.0",
  "latestVersionName": "1.1",
  "downloadUrl": "/v1/mobile/releases/0f6b3c2e-7d4a-4b8e-9a51-2c6d8e1f3a90/apk",
  "sha256": "9f2c4e1a…",
  "sizeBytes": 42100000,
  "notes": "Perbaikan scan offline"
}
```

- **`downloadUrl` relatif**, sama seperti `photoUrl`: gabungkan dengan base URL
  API yang dipakai app.
- Semua field `null` artinya belum ada rilis, dan app tidak mewajibkan apa pun.
- `sha256` dan `sizeBytes` milik APK di `downloadUrl` (versi terbaru).
- `notes` adalah catatan rilis versi terbaru dari admin (boleh `null`, boleh
  beberapa baris). Tampilkan di dialog.

## Perilaku app

Bandingkan `versionCode` app sendiri (`build`):

| Kondisi                                        | Perilaku                                                                      |
| ---------------------------------------------- | ----------------------------------------------------------------------------- |
| `minimumBuild != null && build < minimumBuild` | Layar blokir "Versi ini sudah tidak didukung", hanya tombol **Install**       |
| `latestBuild != null && build < latestBuild`   | Dialog "Versi {latestVersionName} tersedia", **Install** / **Ingatkan nanti** |
| selain itu                                     | Tidak ada apa-apa                                                             |

**Ingatkan nanti** sepenuhnya di app: simpan `latestBuild` yang ditunda beserta
waktunya, lalu jangan tampilkan lagi sampai jedanya lewat (usulan: 24 jam) atau
sampai ada `latestBuild` yang lebih baru. Layar blokir tidak bisa ditunda.

Kalau pengecekan gagal (offline, timeout), jangan blokir. Pakai hasil terakhir
yang tersimpan kalau ada, atau lanjutkan saja.

## Unduh dan pasang di dalam app

1. **Unduh** `downloadUrl` ke cache app. Endpoint menjawab `Range` dengan
   `206`, jadi unduhan yang terputus (sinyal tambang) bisa dilanjutkan dari
   byte terakhir. Tampilkan progres dari `sizeBytes`.
2. **Periksa `sha256`** file yang sudah lengkap. Kalau tidak cocok, hapus dan
   unduh ulang. Jangan pernah memasang file yang tidak cocok.
3. **Periksa tanda tangan** sebelum memanggil installer: sertifikat APK hasil
   unduhan (`PackageManager.getPackageArchiveInfo(…, GET_SIGNING_CERTIFICATES)`)
   harus sama dengan sertifikat app yang terpasang. Server **tidak** memeriksa
   ini. APK debug atau APK dari keystore lain akan ter-upload, lalu gagal
   dipasang di atas app. Tampilkan pesan yang jelas, jangan biarkan installer
   gagal diam-diam.
4. **Pasang** lewat `PackageInstaller` (atau intent `ACTION_VIEW` dengan URI
   dari `FileProvider`). Butuh:
   - izin `android.permission.REQUEST_INSTALL_PACKAGES` di manifest;
   - `FileProvider` untuk folder cache tempat APK disimpan;
   - user mengizinkan "Install unknown apps" untuk UNIVERSE sekali. Cek dengan
     `packageManager.canRequestPackageInstalls()`, dan kalau belum, arahkan ke
     `Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES` lalu kembali ke dialog.

Unduhan rilis yang sudah ditarik admin dijawab `404`. Kalau itu terjadi, ulangi
pengecekan versi karena tawarannya sudah berubah.

## Yang wajib dijaga tim mobile

- **`versionCode` harus naik di setiap rilis.** Server menolak build yang tidak
  lebih besar dari semua rilis sebelumnya, termasuk yang sudah ditarik atau
  dihapus.
- **Keystore rilis tidak boleh hilang atau berganti.** APK dengan kunci lain
  tidak bisa meng-update app yang terpasang, dan setiap user harus uninstall
  dulu (data lokal seperti cache scan offline ikut hilang).
- **Rilis pertama yang di-upload menentukan package** untuk seterusnya. Server
  menolak APK dengan package berbeda. Pastikan rilis pertama sudah memakai
  `io.universehub.app`.
- Upload maksimal 100 MB (batas Cloudflare).
