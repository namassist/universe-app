/**
 * The integration API's request and response schemas.
 *
 * Descriptions and examples are the published contract's words: they are what
 * the OpenAPI document handed to other teams says about each field
 * (`src/openapi-integration.ts`). The success schemas are bare, with no
 * envelope, because the service that reads them is not deployed with us
 * (`.claude/rules/errors-and-responses.md`, "The integration API").
 */

import { t } from "elysia";

import { OptionalEmployeeStatusSchema } from "../../../libs/schemas";

export const DEFAULT_LIMIT = 100;
const MAX_LIMIT = 500;
/** Far past any register this site will hold, and short of an offset that
 *  overflows Postgres' bigint into a 500. */
export const MAX_PAGE = 100_000;

export const IntegrationEmployeeQuerySchema = t.Object({
  page: t.Optional(t.Integer({ minimum: 1, maximum: MAX_PAGE })),
  limit: t.Optional(t.Integer({ minimum: 1, maximum: MAX_LIMIT })),
  status: OptionalEmployeeStatusSchema,
  /** NIK or name, partial. */
  q: t.Optional(t.String({ maxLength: 100 })),
});

export const IntegrationEmployeeParamsSchema = t.Object({
  nik: t.String({ minLength: 1 }),
});

const PhotoSchema = t.Nullable(
  t.Object({
    url: t.String({
      description:
        "Alamat foto di server ini. Pakai token yang sama untuk mengambilnya.",
      examples: ["/v1/integrations/employees/12345678/photo"],
    }),
    version: t.String({
      description:
        "Berubah setiap kali foto diganti. Unduh ulang foto hanya kalau nilai ini berbeda dari yang Anda simpan.",
      examples: ["3f9a1c0b2d4e5f61"],
    }),
  }),
  { description: "Berisi null kalau karyawan belum punya foto." }
);

export const IntegrationEmployeeSchema = t.Object({
  nik: t.String({
    description:
      "Nomor induk karyawan. Tidak ada dua karyawan dengan NIK yang sama.",
    examples: ["12345678"],
  }),
  name: t.String({
    description: "Nama karyawan, sesuai data kepegawaian.",
    examples: ["BUDI SANTOSO"],
  }),
  company: t.String({
    description: "Perusahaan tempat karyawan terdaftar.",
    examples: ["PT UDU"],
  }),
  department: t.String({
    description: "Departemen karyawan.",
    examples: ["MINING OPERATION"],
  }),
  position: t.String({
    description: "Jabatan karyawan.",
    examples: ["OPERATOR HD"],
  }),
  status: t.String({
    description: "Status karyawan: aktif, standby, atau nonaktif.",
    examples: ["aktif"],
  }),
  joinDate: t.Nullable(t.String({ format: "date", examples: ["2019-04-01"] }), {
    description: "Tanggal mulai bekerja. Berisi null kalau belum tercatat.",
  }),
  skills: t.Array(t.String(), {
    description:
      "Kode SIMPER yang dimiliki, yaitu jenis unit yang boleh dioperasikan. Diurutkan sesuai abjad.",
    examples: [["EXC 2600", "OHT 777"]],
  }),
  photo: PhotoSchema,
});

export const IntegrationEmployeePageSchema = t.Object({
  data: t.Array(IntegrationEmployeeSchema),
  page: t.Number({ description: "Nomor halaman ini.", examples: [1] }),
  limit: t.Number({
    description: "Jumlah karyawan per halaman.",
    examples: [100],
  }),
  total: t.Number({
    description:
      "Jumlah seluruh karyawan yang sesuai dengan filter, dari semua halaman.",
    examples: [1342],
  }),
});
