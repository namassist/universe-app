# Handover backend: data offline untuk Scan ID Pengawas

2 Desember 2026 · dari tim mobile

Mobile meminta satu endpoint baru, yaitu id-card massal, dan satu parameter tambahan untuk foto id-card. Keduanya aditif, jadi app versi lama dan web tidak terdampak. Rencana lengkap di sisi app ada di [`offline-scan.md`](offline-scan.md).

## Latar

Pengawas memakai Scan ID di pit untuk mengecek operator: siapa orangnya, SIMPER-nya masih berlaku atau tidak, unit dan area yang ia pegang, serta status FTW dan finger. Di pit sering **tidak ada sinyal sepanjang shift**. Satu shift berisi sekitar **300 sampai 500 orang**.

Saat ini app hanya bisa mengenali orang lewat `GET /v1/id-card/{nik}`, satu per satu, dan itu harus online. Tanpa sinyal, app hanya punya papan terakhir dari `/v1/fleet-allocation/actual/display`. Papan tidak memuat foto, SIMPER, departemen, posisi, maupun roster ke depan. Papan juga tidak memuat orang yang sedang libur, cuti, atau standby.

Solusinya, app mengunduh **paket offline** selagi ada sinyal (di kantor atau lewat Wi-Fi site), lalu membaca dari HP saat sinyal hilang. Memanggil `/v1/id-card/{nik}` untuk ratusan orang terlalu berat, jadi kami butuh versi massal.

## Ringkasan

| #   | Permintaan                                                                       | Prioritas |
| --- | -------------------------------------------------------------------------------- | --------- |
| 1   | `GET /v1/id-card/`: id-card semua karyawan dalam scope, dengan ETag/304 dan gzip | Tinggi    |
| 2   | `GET /v1/id-card/{nik}/photo?size=thumb`: foto kecil                             | Sedang    |
| 3   | `?since=` untuk delta (hanya yang berubah)                                       | Opsional  |

Yang **tidak** dibutuhkan:

- Endpoint tulis atau pencatatan scan. Scan ID hanya membaca.
- FTW dan finger di id-card massal. App mengambilnya dari board display yang juga disimpan offline.

---

## 1. `GET /v1/id-card/`

Mengembalikan id-card **semua karyawan yang bisa dibuka akun ini lewat `/v1/id-card/{nik}`**. Scope, permission, dan aturan role-nya sama persis. Daftar ini mencakup orang yang hari ini libur, cuti, standby, atau tidak dialokasikan, bukan hanya yang masuk shift. Scan ID online menampilkan kartu "Libur, masuk lagi Kamis" atau "TANPA UNIT" untuk mereka, dan versi offline harus bisa melakukan hal yang sama.

### Parameter

Tidak ada parameter wajib. Lihat bagian 3 untuk `since` yang opsional.

### Respons 200

| Field         | Tipe              | Wajib | Keterangan                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| ------------- | ----------------- | ----- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `generatedAt` | string            | ya    | ISO instant saat jawaban dibuat. App menampilkannya sebagai "Data per 05:41".                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `cards`       | array of `IdCard` | ya    | Setiap item **berbentuk sama persis dengan respons 200 `GET /v1/id-card/{nik}`**: semua field, nullability, enum (`shift`, `roster`, `unitSource`, `unitReason`, `unitKind`), `photoUrl`, dan `upcomingRoster`. Field yang bergantung pada shift (`shift`, `unit`, `area`, `bus`, `checkInAt`, `unitSource`, `unitReason`, `unitClassName`, `unitTypeName`, `unitKind`) mengikuti aturan yang sama dengan endpoint per orang, yaitu shift orang itu sendiri: shift yang sedang berjalan kalau ia masuk roster, kalau tidak shift berikutnya. |

Sebaiknya skema item di OpenAPI dijadikan satu komponen bersama (misalnya `IdCard`), dipakai oleh kedua endpoint. Dengan begitu bentuknya tidak bisa berbeda.

Contoh:

```json
{
  "generatedAt": "2026-12-02T21:41:00.000Z",
  "cards": [
    {
      "nik": "506264337",
      "name": "Budi Santoso",
      "photoFile": "506264337.jpg",
      "photoUrl": "/v1/id-card/506264337/photo?v=506264337.jpg",
      "department": "MINING OPERATION",
      "position": "Operator OHT",
      "simper": ["OHT 100T", "DT 40T"],
      "simperNo": "SMP-2024-00871",
      "simperTypeName": "SIMPER Permanen",
      "simperExp": "2027-03-31",
      "shift": "day",
      "roster": "D",
      "unit": "DT4023",
      "unitSource": "board",
      "unitReason": null,
      "unitClassName": "DUMPTRUCK100T",
      "unitTypeName": "DUMP TRUCK",
      "unitKind": "dump-truck",
      "area": "PIT 3 SELATAN",
      "bus": "BUS 07",
      "checkInAt": "05:12:40",
      "upcomingRoster": [
        { "date": "2026-12-04", "code": "D" },
        { "date": "2026-12-05", "code": "OFF" }
      ]
    },
    {
      "nik": "502241830",
      "name": "Rahmat Hidayat",
      "photoFile": null,
      "photoUrl": null,
      "department": "MINING OPERATION",
      "position": "Operator Excavator",
      "simper": ["EX 200T"],
      "simperNo": "SMP-2023-00412",
      "simperTypeName": "SIMPER Permanen",
      "simperExp": "2026-12-20",
      "shift": "night",
      "roster": "OFF",
      "unit": null,
      "unitSource": null,
      "unitReason": "off",
      "unitClassName": null,
      "unitTypeName": null,
      "unitKind": null,
      "area": null,
      "bus": null,
      "checkInAt": null,
      "upcomingRoster": [{ "date": "2026-12-04", "code": "N" }]
    }
  ]
}
```

Urutan `cards` bebas. App mengindeksnya per NIK.

### Cache dan ukuran

- **`ETag` wajib, dengan `If-None-Match` dijawab `304 Not Modified` tanpa body.** App sinkron saat tab dibuka (paling cepat sekali per 10 menit), setelah papan final, dan berkala di latar belakang. Sebagian besar sinkron tidak menemukan perubahan, jadi 304 menghemat kuota pengawas. ETag boleh berupa hash dari body yang sudah dirender. Yang penting nilainya berubah setiap kali isi `cards` berubah.
- **gzip** (`Content-Encoding: gzip`). Perkiraan untuk sekitar 1.500 karyawan × ±700 byte adalah ±1 MB JSON, sekitar 150 KB setelah gzip.
- `Cache-Control: private, no-cache`. Ini data pribadi: proxy tidak boleh menyimpannya, dan app selalu memvalidasi ulang dengan ETag.
- Target waktu respons di bawah 2 detik untuk satu site.

### Error

Sama seperti `/v1/id-card/{nik}`, kecuali 404 yang tidak berlaku:

| Status | Code                                    | Perilaku app                                                                 |
| ------ | --------------------------------------- | ---------------------------------------------------------------------------- |
| 401    | `unauthenticated`                       | Keluar akun, seperti endpoint lain                                           |
| 403    | `forbidden`, `password_change_required` | Paket offline tidak dibuat; data offline yang ada dihapus                    |
| 422    | `validation_failed`                     | Hanya untuk `since` yang tidak valid (bagian 3); app mengulang tanpa `since` |
| 500    | `internal_error`                        | Data offline lama tetap dipakai; dicoba lagi pada sinkron berikutnya         |

Scope tanpa karyawan menjawab `200` dengan `cards: []`, bukan 404.

### Potongan OpenAPI

```json
"/v1/id-card/": {
  "get": {
    "tags": ["employees"],
    "summary": "Every ID card this account may look up, for scanning without signal",
    "responses": {
      "200": {
        "description": "OK. Each card has the shape of GET /v1/id-card/{nik}. Send If-None-Match with the last ETag; an unchanged list answers 304 with no body.",
        "headers": { "ETag": { "schema": { "type": "string" } } },
        "content": {
          "application/json": {
            "schema": {
              "type": "object",
              "required": ["generatedAt", "cards"],
              "properties": {
                "generatedAt": { "type": "string", "example": "2026-12-02T21:41:00.000Z" },
                "cards": { "type": "array", "items": { "$ref": "#/components/schemas/IdCard" } }
              }
            }
          }
        }
      },
      "304": { "description": "Not modified since the ETag sent in If-None-Match." },
      "401": { "description": "Codes: `unauthenticated`." },
      "403": { "description": "Codes: `forbidden`, `password_change_required`." },
      "500": { "description": "Codes: `internal_error`." }
    }
  }
}
```

---

## 2. Foto kecil: `GET /v1/id-card/{nik}/photo?size=thumb`

App mengunduh foto sekitar 500 orang (yang masuk shift ini dan shift berikutnya) supaya hasil scan offline tetap menampilkan wajah. Foto ukuran penuh terlalu besar untuk diunduh sebanyak itu lewat kuota pribadi.

| Parameter | Nilai   | Keterangan                                                                                                                                                                      |
| --------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `size`    | `thumb` | JPEG dengan sisi terpanjang sekitar 240 px, kualitas sekitar 75, sekitar 10–20 KB. Tanpa `size`, perilakunya sama seperti sekarang. Nilai lain dijawab 422 `validation_failed`. |

Kotak foto di hasil scan paling besar 96 dp, jadi 240 px sudah tajam di layar 3x.

Aturan lain tetap seperti endpoint foto sekarang: header `Authorization: Bearer` yang sama, 404 `photo_not_found` kalau tidak ada foto, dan scope yang sama dengan id-card. App menggabungkan `size=thumb` dengan `photoUrl` yang sudah memuat versi (`?v=…`), lalu menyimpan foto per URL. Jadi foto hanya diunduh ulang kalau `photoUrl` berubah. Kalau thumbnail di-generate saat diminta, sebaiknya hasilnya di-cache di server karena dalam satu sinkron ada ratusan permintaan.

---

## 3. Opsional: delta dengan `?since=`

Ini tidak wajib untuk versi pertama. ETag/304 dan gzip sudah cukup untuk ukuran saat ini. Kalau mudah dibuat:

- Respons 200 ditambah `cursor` (string opaque).
- `GET /v1/id-card/?since=<cursor>` hanya mengembalikan kartu yang berubah sejak cursor itu, ditambah `removed: [nik]` untuk orang yang keluar dari scope.
- Cursor yang tidak valid atau kedaluwarsa dijawab 422 `validation_failed`, lalu app mengunduh penuh.

"Berubah" termasuk perubahan roster, alokasi unit, `checkInAt`, SIMPER, foto, dan data karyawan.

---

## Keamanan dan privasi

Di sisi app:

- Paket disimpan terenkripsi (Android Keystore, iOS Data Protection), tidak ikut dicadangkan, dan tidak pindah ke HP baru.
- Dipisah per akun dan role, dihapus saat logout, ganti akun, atau ganti role, dan kedaluwarsa setelah 36 jam.

Di sisi backend:

- **Scope harus sama persis dengan `/v1/id-card/{nik}`.** Endpoint massal tidak boleh membuka orang yang tidak bisa dibuka satu per satu.
- Tidak ada field baru di luar yang sudah dikirim id-card per orang.
- Kalau diperlukan audit, cukup catat satu baris per permintaan (akun, waktu, jumlah kartu).

## Pertanyaan untuk backend

1. **Siapa saja yang masuk daftar?** Apakah karyawan berstatus `TERM`, `EOC`, atau `RSG` ikut? Usul kami: ikut selama masih ada di master karyawan. Dengan begitu scan offline bisa menyebut statusnya, bukan menampilkan "tidak dikenal".
2. **Kira-kira berapa karyawan per site**, dan apakah satu akun Pengawas bisa mencakup lebih dari satu site? Ini menentukan ukuran paket.
3. **Kapan isi id-card berubah dalam sehari?** Misalnya saat papan di-generate, saat ada tap finger, atau saat roster diunggah. Ini menentukan jadwal sinkron otomatis di app.

## Checklist selesai

- [ ] `GET /v1/id-card/` dengan scope yang sama dengan `/v1/id-card/{nik}`
- [ ] Skema item dijadikan satu komponen dengan `/v1/id-card/{nik}`
- [ ] `ETag` dan `If-None-Match` → 304
- [ ] gzip dan `Cache-Control: private, no-cache`
- [ ] `?size=thumb` di `/v1/id-card/{nik}/photo`
- [ ] Spec OpenAPI diperbarui (`/openapi/json`)
- [ ] Jawaban untuk tiga pertanyaan di atas
- [ ] (Opsional) `?since=` dengan `cursor` dan `removed`
