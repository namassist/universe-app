/**
 * The OpenAPI document for the integration API — the one handed to other
 * services' teams (owner, 2026-10-09).
 *
 * Built from an app that mounts the public integration routes (the `employees`
 * module) and nothing else, rather than by filtering `/openapi/json`: the full
 * document describes every internal route, and a filter that misses one leaks
 * it. What is not mounted cannot appear. The routes' own schemas are the
 * source; this adds what the generator cannot see — the image body and 304 of
 * the photo route, the `Retry-After` of a 429, the servers — and the result is
 * committed to `docs/` (`bun run openapi:integration`), with a test that fails
 * when the two drift apart.
 */

import { openapi } from "@elysiajs/openapi";
import { Elysia } from "elysia";
import { API_VERSION } from "@universe/contracts";

import { as30, sortedResponses } from "./libs/openapi-30";
import { withExamples } from "./libs/openapi-examples";
import { documentResponses, INDONESIAN } from "./libs/openapi-responses";
import { IntegrationEmployeesModule } from "./modules/integration/employees/index";

/** Repo-relative, where the generated document is committed. */
export const INTEGRATION_SPEC_PATH =
  "docs/openapi/integration-api.openapi.json";

const DESCRIPTION = [
  "API ini dipakai layanan lain di jaringan site untuk membaca data karyawan",
  "Universe: NIK, nama, perusahaan, departemen, posisi, status, tanggal masuk,",
  "kode SIMPER, dan foto. Semua endpoint hanya untuk membaca.",
  "",
  "**Token.** Setiap permintaan wajib membawa header",
  "`Authorization: Bearer <token>`. Token dibuat oleh admin Universe di menu",
  "Integrasi API dan hanya ditampilkan sekali, jadi simpan baik-baik. Token",
  "berlaku dari tanggal mulai sampai tanggal akhir yang ditentukan admin",
  "(waktu site, WITA).",
  "",
  "**Batas pemakaian.** Satu token boleh mengirim 120 permintaan per menit.",
  "Kalau lebih, server membalas 429. Tunggu sesuai header `Retry-After`,",
  "lalu coba lagi.",
  "",
  "**Error.** Isi balasan error selalu punya `status` (sama dengan status HTTP),",
  "`success` (selalu `false`), `code`, dan `message`. Lihat bagian respons tiap",
  "endpoint untuk arti setiap `code`. Balasan error berisi `data: null`, kecuali",
  "422, yang berisi `errors`. Parameter yang tidak sesuai aturan dibalas 422",
  "`validation_failed`, dengan `errors` yang menyebut setiap parameter yang",
  "salah. Kesalahan di server dibalas 500 `internal_error`; coba lagi nanti.",
  "Balasan sukses tidak berubah: data karyawan dikirim apa adanya.",
].join("\n");

type Json = Record<string, unknown>;
type Operation = {
  parameters?: Json[];
  responses: Record<string, Json>;
};

/**
 * Per parameter: the words a reader needs, and — for the two integers — the
 * plain schema. Elysia publishes a coerced query integer as a string-or-integer
 * `anyOf` with a `default: 0` it never applies; a client generator would take
 * that at its word.
 */
const PARAMETERS: Record<string, Json> = {
  page: {
    description: "Halaman yang diminta. Halaman pertama adalah 1.",
    schema: { type: "integer", minimum: 1, maximum: 100_000, default: 1 },
  },
  limit: {
    description: "Jumlah karyawan per halaman, paling banyak 500.",
    schema: { type: "integer", minimum: 1, maximum: 500, default: 100 },
  },
  status: {
    description:
      "Tampilkan karyawan dengan status ini saja. Kalau tidak diisi, semua status ikut tampil.",
  },
  q: {
    description:
      "Cari dengan sebagian NIK atau nama. Huruf besar dan kecil dianggap sama, dan tanda `%` atau `_` dibaca apa adanya.",
  },
  nik: { description: "NIK karyawan yang dicari.", example: "12345678" },
};

const OPERATIONS: Record<
  string,
  { summary: string; description?: string; ok: string }
> = {
  "/v1/integrations/employees": {
    summary: "Ambil daftar karyawan",
    description:
      "Data dikirim per halaman dan diurutkan berdasarkan NIK. Untuk mengambil semuanya, lanjutkan ke halaman berikutnya sampai jumlah data yang terkumpul sama dengan `total`.",
    ok: "Daftar karyawan di halaman yang diminta.",
  },
  "/v1/integrations/employees/{nik}": {
    summary: "Ambil data satu karyawan",
    ok: "Data karyawan dengan NIK tersebut.",
  },
  "/v1/integrations/employees/{nik}/photo": {
    summary: "Ambil foto karyawan",
    description:
      "Simpan nilai `photo.version` dari data karyawan. Saat meminta foto lagi, kirim nilai itu di header `If-None-Match`. Kalau fotonya belum diganti, server membalas 304 tanpa mengirim ulang gambarnya.",
    ok: "File foto karyawan.",
  },
};

/** What a generated operation is missing, added in place. */
function complete(path: string, operation: Operation & Json): void {
  const words = OPERATIONS[path];
  if (words) {
    operation.summary = words.summary;
    if (words.description) operation.description = words.description;
    operation.responses["200"] = {
      ...operation.responses["200"],
      description: words.ok,
    };
  }
  operation.parameters = (operation.parameters ?? []).map((parameter) => {
    const extra = PARAMETERS[String(parameter.name)];
    return extra ? { ...parameter, ...extra } : parameter;
  });

  operation.responses["401"] = {
    ...operation.responses["401"],
    description:
      "Token tidak bisa dipakai. `unauthenticated`: token tidak dikirim, salah, atau sudah dicabut. `token_expired`: tanggal akhirnya sudah lewat. `token_not_yet_valid`: tanggal mulainya belum tiba.",
  };
  operation.responses["403"] = {
    ...operation.responses["403"],
    description:
      "Token valid tetapi tidak boleh dipakai di sini. `forbidden`: token tidak punya akses ke data ini. `ip_not_allowed`: permintaan datang dari IP yang tidak terdaftar untuk token ini.",
  };
  operation.responses["429"] = {
    ...operation.responses["429"],
    description: "Batas 120 permintaan per menit sudah terlewati.",
    headers: {
      "Retry-After": {
        description: "Berapa detik lagi boleh mencoba kembali.",
        schema: { type: "integer" },
      },
    },
  };

  if (!path.endsWith("/photo")) return;
  const image = { schema: { type: "string", format: "binary" } };
  operation.parameters = [
    ...(operation.parameters ?? []),
    {
      name: "If-None-Match",
      in: "header",
      required: false,
      description:
        "Isi dengan `photo.version` yang Anda simpan, diapit tanda kutip. Kalau fotonya belum berubah, server membalas 304 tanpa mengirim gambar.",
      schema: { type: "string", example: '"3f9a1c0b2d4e5f61"' },
    },
  ];
  operation.responses["200"] = {
    description: "File foto karyawan.",
    headers: {
      ETag: {
        description:
          "Versi foto ini, sama dengan `photo.version` di data karyawan.",
        schema: { type: "string" },
      },
    },
    content: {
      "image/jpeg": image,
      "image/png": image,
      "image/webp": image,
    },
  };
  operation.responses["304"] = {
    description: "Foto belum berubah sejak versi yang Anda kirim.",
  };
  operation.responses["404"] = {
    ...operation.responses["404"],
    description: "NIK tidak ditemukan, atau karyawan ini belum punya foto.",
  };
}

/** Every field of a JSON success with a real value (`libs/openapi-examples.ts`). */
function withSuccessExamples(
  responses: Record<string, Json>
): Record<string, Json> {
  return Object.fromEntries(
    Object.entries(responses).map(([status, response]) => {
      const content = response.content as Record<string, Json> | undefined;
      const media = content?.["application/json"];
      if (!status.startsWith("2") || !media) return [status, response];
      return [
        status,
        {
          ...response,
          content: {
            ...content,
            "application/json": {
              ...media,
              schema: withExamples(media.schema),
            },
          },
        },
      ];
    })
  );
}

export async function buildIntegrationSpec(): Promise<Json> {
  const app = new Elysia()
    .use(
      openapi({
        documentation: {
          info: {
            title: "Universe Integration API",
            version: "1.0.0",
            description: DESCRIPTION,
          },
          servers: [
            { url: "http://192.168.151.23:8081", description: "Site" },
            { url: "http://localhost:3001", description: "Local" },
          ],
          tags: [
            {
              name: "integrations",
              description: "Data dan foto karyawan",
            },
          ],
          components: {
            securitySchemes: {
              integrationToken: {
                type: "http",
                scheme: "bearer",
                description: "Token dari menu Integrasi API di Universe",
              },
            },
          },
        },
      })
    )
    .use(
      new Elysia({ prefix: `/${API_VERSION}` }).use(IntegrationEmployeesModule)
    );

  const response = await app.handle(
    new Request("http://localhost/openapi/json")
  );
  const spec = (await response.json()) as Json & {
    paths: Record<string, Record<string, Operation>>;
  };

  const paths = Object.fromEntries(
    Object.entries(spec.paths).map(([path, methods]) => [
      path,
      Object.fromEntries(
        Object.entries(methods).map(([method, operation]) => {
          complete(path, operation);
          /* After `complete`, whose own words stand; this fills the rest. */
          const documented = documentResponses(
            as30(operation) as Operation & Json,
            INDONESIAN,
            path.includes("{nik}") ? { "404": ["not_found"] } : {}
          );
          return [
            method,
            {
              ...documented,
              responses: sortedResponses(
                withSuccessExamples(documented.responses)
              ),
            },
          ];
        })
      ),
    ])
  );
  return { ...spec, paths };
}
