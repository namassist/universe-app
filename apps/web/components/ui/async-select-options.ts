/* Logika murni di balik AsyncSelect: apa yang tampil di daftar, kapan kotak
   cari layak muncul, dan label kontrol saat tertutup. Dipisah dari komponen
   supaya bisa diuji tanpa browser (async-select-options.test.ts). */

export type AsyncOption<T = unknown> = {
  value: string;
  label: string;
  sub?: string;
  /** baris kedua di bawah label — hanya AsyncSuggest yang menampilkannya */
  detail?: string;
  /** penanda kecil di kanan (badge warning) — hanya AsyncSuggest */
  tag?: string;
  row?: T;
};

/** Pengganti `<optgroup>`: sekelompok opsi di bawah satu judul. */
export type AsyncOptionGroup<T = unknown> = {
  label: string;
  options: AsyncOption<T>[];
};

/** Satu baris daftar yang sudah dirata: judul grup atau opsi yang bisa dipilih. */
export type AsyncOptionRow<T = unknown> =
  | { kind: "heading"; label: string }
  | { kind: "option"; option: AsyncOption<T> };

/** Baris "—" untuk pilihan opsional yang boleh dikosongkan lagi — yang dulu
    `<option value="">—</option>` di <select> native. */
export const EMPTY_OPTION: AsyncOption<never> = { value: "", label: "—" };

/* Sampai sebanyak ini opsi, daftar terbaca sekilas — kotak cari hanya
   menambah satu klik. Lebih dari itu, orang mulai menggulir mencari. */
export const SEARCH_MIN_OPTIONS = 7;

const normalize = (q: string): string => q.trim().toLowerCase();

const matches = (option: AsyncOption<unknown>, needle: string): boolean =>
  option.label.toLowerCase().includes(needle) ||
  Boolean(option.sub?.toLowerCase().includes(needle));

/** Opsi yang label atau sub-nya memuat kata cari (tanpa beda huruf besar). */
export function filterOptions<T>(
  options: AsyncOption<T>[],
  q: string
): AsyncOption<T>[] {
  const needle = normalize(q);
  if (!needle) return options;
  return options.filter((o) => matches(o, needle));
}

/** Apakah kotak cari ditampilkan. `searchable` yang eksplisit selalu menang;
    opsi dari server selalu dicari; selain itu tergantung panjang daftar. */
export function showsSearch({
  count,
  remote = false,
  searchable,
}: {
  count: number;
  remote?: boolean;
  searchable?: boolean;
}): boolean {
  if (searchable !== undefined) return searchable;
  if (remote) return true;
  return count > SEARCH_MIN_OPTIONS;
}

/** Grup dirata jadi baris judul + opsi, tersaring kata cari. Kata cari yang
    menyebut nama grup mempertahankan seluruh grup; grup yang kosong hilang. */
export function groupRows<T>(
  groups: AsyncOptionGroup<T>[],
  q: string
): AsyncOptionRow<T>[] {
  const needle = normalize(q);
  return groups.flatMap((g) => {
    const keep =
      !needle || g.label.toLowerCase().includes(needle)
        ? g.options
        : g.options.filter((o) => matches(o, needle));
    if (!keep.length) return [];
    return [
      { kind: "heading" as const, label: g.label },
      ...keep.map((option) => ({ kind: "option" as const, option })),
    ];
  });
}

/** Daftar lokal yang ditampilkan: opsi lepas lebih dulu (mis. "Tanpa …"),
    lalu tiap grup di bawah judulnya — keduanya tersaring kata cari. */
export function localRows<T>(
  options: AsyncOption<T>[] | undefined,
  groups: AsyncOptionGroup<T>[] | undefined,
  q: string
): AsyncOptionRow<T>[] {
  return [
    ...filterOptions(options ?? [], q).map((option) => ({
      kind: "option" as const,
      option,
    })),
    ...groupRows(groups ?? [], q),
  ];
}

/** Label nilai terpilih — termasuk nilai kosong, agar "Semua …" tetap
    terbaca "Semua …" alih-alih placeholder. */
export function labelFor<T>(
  options: AsyncOption<T>[],
  value: string
): string | undefined {
  return options.find((o) => o.value === value)?.label;
}

/** Teks kontrol tertutup. `valueLabel` kosong dianggap tidak ada — pemanggil
    yang belum punya pilihan sering mengirim "" — supaya placeholder tampil. */
export function controlLabel<T>(
  options: AsyncOption<T>[],
  value: string,
  valueLabel: string | undefined
): string | undefined {
  return valueLabel || labelFor(options, value);
}

/* Geometri panel yang dirender lewat portal (posisi `fixed`, dalam px). */
export const POP_GAP = 6;
export const POP_MIN_W = 220;
/** label panjang boleh memperlebar panel sampai sini (seperti <select>
    native yang selebar opsi terpanjangnya) */
export const POP_MAX_W = 400;
/** jarak minimum panel dari tepi viewport */
export const POP_EDGE = 8;
/** tinggi terbesar panel: kotak cari + daftar max-h-56 + padding */
export const POP_MAX_H = 300;
/** tinggi terkecil panel di layar yang sangat pendek — sekitar dua baris */
export const POP_MIN_H = 80;

export type PopPlace = {
  /** salah satu dari `left`/`right` — panel tumbuh menjauhi sisi itu */
  left?: number;
  right?: number;
  /** selebar kontrol, minimal POP_MIN_W */
  minWidth: number;
  /** batas lebar saat label panjang memperlebar panel */
  maxWidth: number;
  top?: number;
  bottom?: number;
  /** panel menyusut ke ruang yang ada; daftarnya yang menggulir */
  maxHeight: number;
};

/** Letak panel terhadap kontrolnya. Lebarnya mengikuti isi (CSS
    `max-content`) di antara `minWidth` (selebar kontrol) dan `maxWidth`, jadi
    label panjang tidak terpotong. Panel menggantung dari sisi kiri kontrol,
    atau dari sisi kanannya bila kontrol terlalu dekat tepi kanan untuk
    tumbuh ke kanan. Ke bawah, atau ke atas bila ruang bawah tak cukup dan
    ruang atas lebih lega; bila keduanya sempit, panel menyusut. */
export function placePopover(
  anchor: {
    top: number;
    bottom: number;
    left: number;
    right: number;
    width: number;
  },
  vw: number,
  vh: number
): PopPlace {
  const minWidth = Math.min(
    Math.max(anchor.width, POP_MIN_W),
    vw - 2 * POP_EDGE
  );
  const fromRight = anchor.left + POP_MAX_W > vw - POP_EDGE;
  const side = fromRight
    ? { right: Math.max(POP_EDGE, vw - anchor.right) }
    : {
        left: Math.max(
          POP_EDGE,
          Math.min(anchor.left, vw - minWidth - POP_EDGE)
        ),
      };
  const offset = fromRight ? side.right! : side.left!;
  const maxWidth = Math.max(
    minWidth,
    Math.min(POP_MAX_W, vw - offset - POP_EDGE)
  );

  const below = vh - anchor.bottom;
  const above = anchor.top;
  const up = below < POP_MAX_H && above > below;
  const room = (up ? above : below) - POP_GAP - POP_EDGE;
  const maxHeight = Math.max(POP_MIN_H, Math.min(POP_MAX_H, room));
  const vertical = up
    ? { bottom: vh - anchor.top + POP_GAP }
    : { top: anchor.bottom + POP_GAP };
  return { ...side, minWidth, maxWidth, ...vertical, maxHeight };
}
