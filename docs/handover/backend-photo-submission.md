# Foto profil dari aplikasi (untuk tim mobile)

Karyawan sekarang bisa mengirim foto profilnya sendiri. Foto itu **belum resmi**:
admin memeriksanya dulu terhadap SOP (misalnya memakai seragam). Foto lama tetap
dipakai di profil, kartu ID, dan dinding sampai foto baru disetujui.

Semua perubahan bersifat tambahan; build lama mengabaikan field baru.

## Kirim foto

`POST /v1/me/photo`, multipart dengan satu field `file`. Sesi seperti biasa
(`Authorization: Bearer`), tanpa menu. NIK selalu dari sesi.

- Tipe `image/*`; ekstensi `.jpg`, `.jpeg`, `.png`, atau `.webp`; maksimal 5 MB;
  isi file harus benar-benar JPEG, PNG, atau WebP (dicek dari byte awalnya).
  Kompres atau crop di aplikasi seperti foto admin (600 px JPEG cukup).
- 200: `{ "photoSubmission": { "status": "pending", "rejectReason": null, "submittedAt": "<ISO>" } }`
- 422 `unsupported_media_type` / `file_too_large`, 404 `no_employee`,
  409 `photo_submission_busy` (dua kiriman bersamaan, coba lagi).
- Mengirim lagi saat masih menunggu **mengganti** kiriman sebelumnya.

## Status di profil

`GET /v1/me/profile` mendapat `photoSubmission`:

| Nilai                                       | Artinya                                               |
| ------------------------------------------- | ----------------------------------------------------- |
| `null`                                      | tidak ada yang menunggu atau ditolak                  |
| `{ status: "pending", ... }`                | menunggu verifikasi admin; `photoUrl` masih foto lama |
| `{ status: "rejected", rejectReason, ... }` | ditolak; tampilkan alasannya dan ajak kirim ulang     |

`photoUrl` tetap foto resmi dan hanya berubah setelah disetujui. Kalau admin
mengunggah foto langsung untuk karyawan itu, kiriman yang menunggu dan penolakan
lama dihapus, jadi `photoSubmission` kembali `null`.

`GET /v1/me/photo/submission` mengirim `image/*` foto yang sedang menunggu
(milik sendiri), 404 kalau tidak ada. Untuk pratinjau "menunggu verifikasi".

## Notifikasi

Dua kind baru di `GET /v1/me/notifications` dan push, keduanya `shift: null`:

- `photo-approved`, `params: {}`
- `photo-rejected`, `params: { reason }`

Teks push sudah disusun server. List di aplikasi menyusun kalimatnya sendiri dari
kind dan `reason`.
