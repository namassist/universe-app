# Handover backend: kelas unit di `seat` `/v1/me/shift`

29 November 2026 · dari tim mobile

Mobile meminta satu field tambahan di objek `seat` pada `GET /v1/me/shift`, yaitu kelas unit yang dipegang operator (`className`). Perubahannya aditif, jadi app versi lama tidak terdampak.

## Latar

Pelat unit di Home dan Unit saya kini menampilkan siluet alat berat sesuai jenis unitnya: rear dump truck, dump truck, excavator, dozer, grader, manhaul, dan water truck. Unit di luar ketujuh jenis itu memakai gambar pengganti.

Saat ini `seat` hanya membawa kode unit (`unit`, misalnya `DT4023`), jadi app operator tidak tahu jenis unitnya. Kelas unit sebenarnya sudah ada di master data. Kelas ini sudah dikirim lewat `GET /v1/fleet-allocation/actual/display` (`fleets[].units[].className`, contoh `REARDUMP100T`), tapi endpoint itu hanya untuk Pengawas. Menebak jenis dari awalan kode unit (RD, DT, EX) terlalu rapuh untuk dijadikan aturan.

## Perubahan yang diminta

Tambahkan `className` ke `shift.seat`, dengan nilai dan arti yang sama seperti `className` di board display.

| Field       | Tipe             | Wajib             | Keterangan                                                                                             |
| ----------- | ---------------- | ----------------- | ------------------------------------------------------------------------------------------------------ |
| `className` | string, nullable | ya (boleh `null`) | Kelas unit dari master data untuk `seat.unit`. Nilainya `null` atau `""` kalau unit tidak punya kelas. |

Potongan OpenAPI untuk `seat.properties`:

```json
"className": {
  "type": "string",
  "nullable": true,
  "description": "The seat unit's class from master data, as on the board display; null when the unit has none.",
  "example": "REARDUMP100T"
}
```

Contoh respons:

```json
{
  "shift": {
    "seat": {
      "unit": "DT4023",
      "className": "REARDUMP100T",
      "area": "PIT 3 SELATAN",
      "bus": "BUS 07",
      "fleet": "EX1203",
      "source": "plan",
      "placedAt": "2026-11-09T05:41:00.000Z"
    }
  }
}
```

Sifatnya opsional, tapi kalau murah akan sangat membantu: `brandName` dan `modelName` (misalnya Komatsu, HD785-7), sama seperti di `/v1/unit-status/` dan board display. Kedua field ini bisa ditampilkan di bawah pelat.

## Yang dibutuhkan dari backend

App memetakan `className` ke 7 jenis gambar. Untuk itu kami butuh **daftar lengkap nilai `className` di master data** beserta jenis alatnya. Contoh format:

| `className`    | Jenis                                                           |
| -------------- | --------------------------------------------------------------- |
| `REARDUMP100T` | Rear dump truck                                                 |
| …              | Dump truck / Excavator / Dozer / Grader / Manhaul / Water truck |

Ada satu alternatif yang perlu diputuskan bersama. Backend bisa mengirim jenis yang sudah dinormalisasi (`unitType`: `rear-dump-truck`, `dump-truck`, `excavator`, `dozer`, `grader`, `manhaul`, `water-truck`) di samping `className`. Dengan cara ini pemetaan hanya ada di satu tempat dan bisa dipakai web juga. Kalau opsi ini dipilih, perlakukan nilainya seperti enum lain di spec, yaitu "an app should expect values added later".

## Perilaku app dan kompatibilitas

- Field baru bersifat aditif. App versi lama mengabaikan key yang tidak dikenal, jadi tidak ada breaking change.
- `className` kosong, `null`, tidak ada, atau tidak dikenal: app menampilkan gambar pengganti "Lainnya".
- `seat: null` (spare atau tidak dialokasikan): tidak ada gambar unit, perilakunya sama seperti sekarang.

## Checklist selesai

- [ ] `className` ada di `shift.seat` pada `GET /v1/me/shift`
- [ ] `docs/openapi.json` diperbarui dengan field tersebut
- [ ] Daftar `className` dan jenisnya dikirim ke tim mobile
- [ ] Keputusan: `className` saja, atau ditambah `unitType`
- [ ] (Opsional) `brandName` dan `modelName` di `seat`
