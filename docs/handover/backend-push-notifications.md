# Backend untuk push notification: yang perlu dikerjakan app

4 Desember 2026 · dari tim backend, untuk tim mobile

Sisi backend push notification (run 1) sudah selesai di branch
`feat/push-notifications`. Dokumen ini menjelaskan apa yang perlu dikerjakan
app (run 2). Rencana lengkap dan alasan tiap keputusan ada di
`docs/plans/push-notifications.md`. Aturannya ada di `docs/prd.md`, bagian
_Notifications on the phone_.

## Ringkasan

| Item                                  | Status                                              |
| ------------------------------------- | --------------------------------------------------- |
| Tujuh jenis notifikasi baru           | Selesai di backend                                  |
| Push ke iOS                           | Selesai di backend, lewat FCM (bukan APNs langsung) |
| `GET /v1/me/notifications`            | **Berubah:** `shift` sekarang boleh `null`          |
| `POST` / `DELETE /v1/me/push-devices` | Tidak berubah, sekarang dipakai untuk iOS juga      |
| Switch "Notifikasi" di Profil         | Menunggu app: tidak lagi `DUMMY`                    |
| Project Firebase, kunci APNs (`.p8`)  | Menunggu owner                                      |

## Yang harus siap sebelum app bisa menerima push

1. **Application ID dan bundle ID menjadi `io.universehub.app`** (sebelumnya
   `com.example.universe`), dan ini harus diubah **sebelum** app didaftarkan
   di Firebase. Package Kotlin `com.example.universe` boleh tetap. HP yang
   masih memakai build lama harus memasang build baru.
2. **Owner** membuat project Firebase dengan app Android dan app iOS, keduanya
   `io.universehub.app`, lalu meng-upload kunci APNs (`.p8`) dari akun Apple
   Developer ke Firebase.
3. `google-services.json` dan `GoogleService-Info.plist` **tidak masuk git**.
4. Backend baru mengirim push setelah `FCM_SERVICE_ACCOUNT_FILE` di-set di
   server. Sebelum itu semua notifikasi tetap tertulis dan tampil di daftar
   dalam app, hanya push-nya yang tidak terkirim.

## Mendaftarkan HP

```
POST /v1/me/push-devices   { "token": "<token FCM>", "platform": "android" | "ios" }
DELETE /v1/me/push-devices { "token": "<token FCM>" }
```

- **iOS juga mengirim token FCM** (`Messaging.messaging().token`), **bukan**
  token perangkat APNs. Backend hanya bicara dengan FCM, dan FCM yang
  meneruskan ke APNs.
- **Kapan mendaftar:**
  - setelah login dan setelah session dipulihkan;
  - setiap kali token berganti (`onNewToken` di Android, delegate
    `messaging(_:didReceiveRegistrationToken:)` di iOS);
  - **hanya kalau switch Notifikasi menyala**.
- **Kapan menghapus:**
  - **sebelum** logout, karena session masih harus valid untuk memanggil
    `DELETE`;
  - saat switch dimatikan.

  Logout di server juga membuang HP yang didaftarkan oleh session itu, jadi
  `DELETE` yang terlewat tidak berbahaya.

- **Satu switch** di Profil, untuk operator dan Pengawas: menyala berarti
  daftar, mati berarti hapus. Tidak ada pengaturan di server, jadi status
  switch disimpan lokal di HP.
- Maksimal lima HP per akun. Kalau lebih, yang paling lama dibuang. Token yang
  dilaporkan FCM sebagai `UNREGISTERED` dihapus otomatis.
- Push hanya dikirim ke akun yang aktif dan sudah mengganti password awal.

## Isi push

```json
{
  "notification": {
    "title": "Hari ini kamu ditempatkan pada unit RD5001",
    "body": "Shift siang 6 Des · Area PIT 1 · Bus UDBU03"
  },
  "data": {
    "id": "<uuid>",
    "kind": "seat-assigned",
    "date": "2026-12-06",
    "shift": "day",
    "unit": "RD5001"
  }
}
```

- `title` dan `body` sudah berupa kalimat bahasa Indonesia yang disusun
  server. Tampilkan apa adanya.
- Semua nilai di `data` bertipe **string**:
  - `shift` berisi `"day"`, `"night"`, atau `""` untuk notifikasi yang tidak
    terikat shift;
  - `unit` berisi `""` kalau tidak ada unit.
- **Android:** push dikirim ke channel **`notices`**. App wajib membuat
  channel dengan id persis itu, dengan importance tinggi. Prioritas FCM-nya
  `HIGH`, supaya tetap berbunyi saat HP dalam mode doze.
- **iOS:** `apns-priority: 10` dengan `sound: "default"`. Butuh capability
  Push Notifications dan izin `UNUserNotificationCenter`.
- **Saat app di foreground,** sistem tidak menampilkan notifikasi sendiri.
  App harus menampilkannya (`onMessageReceived` di Android,
  `willPresent` di iOS).
- **Android 13 ke atas:** minta izin `POST_NOTIFICATIONS` pada saat yang
  bisa dijelaskan ke pengguna, misalnya ketika switch dinyalakan, jangan
  langsung ketika app pertama dibuka.

## Saat push diketuk

Buka layar berdasarkan `data.kind`, lalu tandai notifikasi itu sudah dibaca
dengan `POST /v1/me/notifications/{data.id}/read`.

| `kind`                                         | Layar             |
| ---------------------------------------------- | ----------------- |
| `seat-assigned`, `seat-removed`                | Beranda           |
| `plan-changed`, `plan-reminder`, `finger-open` | Beranda           |
| `roster-changed`                               | Jadwal            |
| `simper-expiring`                              | Profil            |
| `board-built`, `board-failed`                  | Papan (Pengawas)  |
| tidak dikenal                                  | daftar Notifikasi |

## Daftar notifikasi di app

`GET /v1/me/notifications` mengembalikan
`{ items: [{ id, kind, date, shift, params, availableAt, readAt }], unread }`.

- **Perubahan yang memecah kompatibilitas:** `shift` sekarang bisa `null`
  untuk `plan-changed`, `simper-expiring`, dan `roster-changed`. Untuk
  notifikasi seperti ini, `date` berisi hari notifikasi itu ditulis. DTO di
  app harus menerima `null`.
- `kind` diterima sebagai string mentah, lalu dipetakan ke enum domain yang
  punya `Unknown`. Backend bisa menambah jenis baru, dan app harus tetap
  menampilkan barisnya.
- Kalimat di daftar disusun app dari `kind` dan `params`, seperti web
  menyusunnya. Teks push di bawah boleh dipakai sebagai acuan.

## Jenis notifikasi

Untuk notifikasi `plan-*`, operator menerimanya hanya kalau dia memang
dialokasikan (status `aktif` dan jabatannya ikut alokasi armada).
`finger-open` dikirim ke siapa saja yang di-roster ke shift itu.

| `kind`               | Untuk                                | Kapan                                                                           | `params`                                                                               | Teks push (acuan)                                                                                                                                                   |
| -------------------- | ------------------------------------ | ------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `seat-assigned`      | operator                             | holder saat papan dibuat; spare saat `finger-second`                            | `{ unit, area, bus, fleet }`                                                           | "Hari ini kamu ditempatkan pada unit RD5001" · "Shift siang 6 Des · Area PIT 1 · Bus UDBU03"                                                                        |
| `seat-removed`       | operator                             | papan dibuat ulang, atau unitnya dipindah manual                                | `{ unit, cause: "regenerated" \| "manual" }`                                           | "Penempatan unit kamu berubah"                                                                                                                                      |
| `plan-changed` 🆕    | operator                             | setiap perubahan PLAN (di papan, Reset, Generate), satu per orang per perubahan | `{ assigned: string[], released: string[], source: "board" \| "reset" \| "generate" }` | "Kamu sekarang jadi pegangan unit RD5001" / "Kamu bukan lagi pegangan unit RD5001" · "Rencana pegangan unit diubah oleh admin. Hasil akhirnya lihat di tiket unit…" |
| `plan-reminder` 🆕   | operator                             | 19:00 malam sebelumnya (diatur di menu Timeline), untuk awal shift berikutnya   | `{ role: "holder" \| "spare", unit: string \| null }`                                  | "Besok shift siang, kamu direncanakan jadi pegangan unit RD5001" · "Masih rencana, belum final. Hasil akhirnya lihat di tiket unit…"                                |
| `simper-expiring` 🆕 | operator (bukan `nonaktif`)          | sweep harian 07:00, sekali untuk tiap batas 30/7/3/1 hari                       | `{ expires: "YYYY-MM-DD", days: number }`; `days` adalah sisa hari yang sebenarnya     | "SIMPER kamu habis 7 hari lagi" · "Berlaku sampai 12 Des 2026. Segera urus perpanjangannya."                                                                        |
| `roster-changed` 🆕  | operator                             | koreksi roster atau pembatalannya; hanya hari ini dan hari-hari setelahnya      | `{ changes: [{ date, from: string \| null, to: string \| null }] }`                    | "Roster kamu berubah" · "6 Des: D jadi OFF · 7 Des: jadi N"                                                                                                         |
| `finger-open` 🆕     | operator dan Pengawas yang di-roster | finger pertama dibuka (04:30 / 16:30)                                           | `{}`                                                                                   | "Finger in shift siang sudah dibuka"                                                                                                                                |
| `board-built` 🆕     | Pengawas                             | papan selesai dibuat (`spare-validate`)                                         | `{ crewed, units, spares, uncrewed: string[] }`                                        | "Final validasi shift siang dibuat: 42/45 unit terisi" · "3 kosong: RD1, RD2, RD3"                                                                                  |
| `board-failed` 🆕    | Pengawas                             | papan gagal dibuat                                                              | `{ reason: "no-shift" \| "no-finger-deadline" \| "no-ftw-deadline" \| "unexpected" }`  | "Final validasi shift malam gagal dibuat" · "Batas finger in belum diatur di Timeline. Cek menu Timeline."                                                          |

Catatan:

- **`plan-reminder` belum final.** Unit yang sebenarnya baru ditentukan
  papan saat `spare-validate`. Jangan tampilkan notifikasi ini seperti
  `seat-assigned`.
- **`roster-changed`:** `from: null` berarti hari itu sebelumnya tidak punya
  kode. `to: null` berarti koreksinya dibatalkan dan hari itu kembali tanpa
  kode.
- **Siapa Pengawas** untuk `board-*`: akun yang memegang, sebagai role
  default maupun role tambahan, role yang bisa melihat `fleet-allocation`
  dengan scope `all` (Pengawas Lapangan). Superadmin yang juga memegang role
  Pengawas Lapangan ikut menerima.
- Kalau papan tidak tahu shift-nya (`no-shift`), `board-failed` dikirim
  dengan `shift: null`.

## Kapan bisa dicoba

Field dan jenis notifikasi baru baru muncul di spec
(`GET https://<host-api>/openapi/json`) setelah backend ini di-deploy dan
migrasi `0070` dijalankan. Setelah itu, admin perlu menambahkan dua stage
"Kirim Rencana Unit" (jam 19:00, shift D dan N) di menu Timeline, supaya
`plan-reminder` mulai terkirim. Kami kabari setelah deploy selesai dan satu
push uji berhasil sampai ke HP di staging.

## Checklist app

- [ ] `applicationId` dan bundle ID menjadi `io.universehub.app`
- [ ] Android: `firebase-messaging` dan plugin Google Services lewat version
      catalog, `FirebaseMessagingService` (`onNewToken`, tampilan saat
      foreground), channel `notices`, `POST_NOTIFICATIONS`, cek R8 di build
      release
- [ ] iOS: Firebase lewat Swift Package Manager, capability Push
      Notifications, izin `UNUserNotificationCenter`, token APNs diserahkan
      ke `Messaging`, token FCM dijembatani ke `shared`
- [ ] `shared`: `PushTokens` (`expect`/`actual`) dan `PushRepository`
      (daftar setelah login dan session dipulihkan, daftar ulang saat token
      berganti, hapus **sebelum** logout), dites dengan fake di `commonTest`
- [ ] DTO notifikasi: `shift` nullable, `kind` mentah ke enum dengan
      `Unknown`, satu baris daftar untuk tiap jenis baru
- [ ] Ketuk push: buka layar sesuai `data.kind`, tandai sudah dibaca
- [ ] Switch Notifikasi di Profil (operator dan Pengawas) tidak lagi `DUMMY`
- [ ] Uji di HP Android sungguhan dengan build release, dan di iPhone
      sungguhan (APNs tidak andal di simulator)
