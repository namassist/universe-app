"use client";

import * as React from "react";
import { createPortal } from "react-dom";
import { ChevronDown, Search } from "lucide-react";

import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";

import {
  controlLabel,
  EMPTY_OPTION,
  localRows,
  placePopover,
  showsSearch,
  type AsyncOption,
  type AsyncOptionGroup,
  type AsyncOptionRow,
  type PopPlace,
} from "./async-select-options";
import { Badge } from "./badge";
import { Spinner } from "./button";
import { ctrlClass } from "./input";

export type { AsyncOption, AsyncOptionGroup };

/* Permukaan panel dropdown — sama untuk AsyncSelect dan AsyncSuggest.
   `--overlay-fill` nyaris opaque; blur menghapus sisa teks di belakangnya
   (tombol dialog, isi kartu) yang tetap terbaca samar lewat panel. */
const popSurface =
  "rounded-icon border border-(--glass-2-border) bg-(--overlay-fill) p-2 shadow-(--shadow-modal) backdrop-blur-xl";

/* AsyncSuggest: panel menempel di bawah input-nya. */
const popClass = cn(
  "absolute top-[calc(100%+6px)] left-0 z-80 w-full min-w-55",
  popSurface
);

function measure(el: HTMLElement | null): PopPlace | null {
  if (!el) return null;
  return placePopover(
    el.getBoundingClientRect(),
    window.innerWidth,
    window.innerHeight
  );
}

/* Combobox pengganti <select> native — satu kontrol untuk semua pilihan.
   - `load`: opsi diambil dari server saat dibuka/diketik (ADR 0051 fase B),
     bukan dari store global. Nilai tersimpan yang tak lagi ada di sumber
     tetap tampil sebagai teks kontrol (`valueLabel`).
   - `options` / `groups`: daftarnya sudah ada di halaman — disaring di tempat
     (substring label/sub, juga nama grup), tanpa debounce dan tanpa request.
   Kotak cari hanya muncul bila daftarnya cukup panjang untuk dicari
   (`showsSearch`); `searchable` memaksanya.

   Panel dirender ke <body> lewat portal dengan posisi `fixed`: di dalam
   Drawer (`overflow-y-auto`), tabel, atau `glass-panel` (yang membuat
   `fixed` terkurung) panel `absolute` terpotong atau tertimbun. */
function AsyncSelect<T = unknown>({
  id,
  value,
  valueLabel,
  onChange,
  load,
  options,
  groups,
  searchable,
  placeholder = "—",
  searchPlaceholder,
  emptyText,
  clearLabel,
  disabled,
  ariaLabel,
  wrapperClassName,
  className,
}: {
  id?: string;
  value: string;
  /** label kontrol untuk nilai terpilih; default = label opsinya, lalu value */
  valueLabel?: string;
  onChange: (opt: AsyncOption<T> | null) => void;
  /** pengambil opsi dari server; identitas boleh berubah tiap render */
  load?: (search: string) => Promise<AsyncOption<T>[]>;
  /** opsi lokal — dipakai bila `load` tidak diisi */
  options?: AsyncOption<T>[];
  /** opsi lokal berkelompok (pengganti <optgroup>), tampil di bawah `options` */
  groups?: AsyncOptionGroup<T>[];
  /** paksa kotak cari tampil/sembunyi; default menurut panjang daftar */
  searchable?: boolean;
  placeholder?: string;
  searchPlaceholder?: string;
  emptyText?: string;
  /** bila diisi, baris teratas mengosongkan pilihan (onChange(null)) */
  clearLabel?: string;
  disabled?: boolean;
  ariaLabel?: string;
  wrapperClassName?: string;
  className?: string;
}) {
  const { t } = useI18n();
  const listId = React.useId();
  const [open, setOpen] = React.useState(false);
  const [place, setPlace] = React.useState<PopPlace | null>(null);
  const [q, setQ] = React.useState("");
  const [opts, setOpts] = React.useState<AsyncOption<T>[]>([]);
  const [loading, setLoading] = React.useState(false);
  const [hi, setHi] = React.useState(0);
  const wrapRef = React.useRef<HTMLDivElement>(null);
  const triggerRef = React.useRef<HTMLButtonElement>(null);
  const popRef = React.useRef<HTMLDivElement>(null);
  const inputRef = React.useRef<HTMLInputElement>(null);
  const listRef = React.useRef<HTMLUListElement>(null);
  const seqRef = React.useRef(0);
  /* identitas load boleh berubah tiap render — simpan yang terbaru di ref
     agar effect fetch cukup bergantung pada (open, q) */
  const loadRef = React.useRef(load);
  React.useEffect(() => {
    loadRef.current = load;
  }, [load]);

  const remote = Boolean(load);
  const all: AsyncOption<T>[] = [
    ...(options ?? []),
    ...(groups ?? []).flatMap((g) => g.options),
  ];
  const search = showsSearch({ count: all.length, remote, searchable });

  /* klik di luar kontrol dan panel menutup (Escape ditangani di onKey) */
  React.useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      const target = e.target as Node;
      if (wrapRef.current?.contains(target)) return;
      if (popRef.current?.contains(target)) return;
      setOpen(false);
    };
    document.addEventListener("click", onDoc);
    return () => document.removeEventListener("click", onDoc);
  }, [open]);

  /* panel `fixed` mengikuti kontrolnya saat halaman/induknya digulir atau
     jendela diubah ukurannya (capture: gulir di kontainer mana pun — kecuali
     daftar di dalam panel itu sendiri, yang tidak menggeser kontrolnya) */
  React.useEffect(() => {
    if (!open) return;
    const follow = (e: Event) => {
      if (e.target instanceof Node && popRef.current?.contains(e.target))
        return;
      setPlace(measure(triggerRef.current));
    };
    window.addEventListener("scroll", follow, true);
    window.addEventListener("resize", follow);
    return () => {
      window.removeEventListener("scroll", follow, true);
      window.removeEventListener("resize", follow);
    };
  }, [open]);

  /* fetch server: langsung saat dibuka, di-debounce saat mengetik; seq
     menjaga balasan lambat tidak menimpa hasil ketikan terbaru;
     setLoading di dalam timeout (pola halaman list ADR 0036) */
  React.useEffect(() => {
    if (!open || !loadRef.current) return;
    const seq = ++seqRef.current;
    const timer = setTimeout(
      () => {
        setLoading(true);
        loadRef.current!(q.trim())
          .then((r) => {
            if (seqRef.current !== seq) return;
            setOpts(r);
            setHi(0);
            setLoading(false);
          })
          .catch(() => {
            if (seqRef.current !== seq) return;
            setOpts([]);
            setLoading(false);
          });
      },
      q ? 250 : 0
    );
    return () => clearTimeout(timer);
  }, [open, q]);

  /* fokus pindah ke kotak cari, atau ke daftar bila kotak cari disembunyikan */
  React.useEffect(() => {
    if (!open) return;
    if (search) inputRef.current?.focus();
    else listRef.current?.focus();
  }, [open, search]);

  /* lokal: disaring saat render, bukan disalin ke state lewat effect */
  const rows: AsyncOptionRow<T>[] = remote
    ? opts.map((option) => ({ kind: "option", option }))
    : localRows(options, groups, q);
  const picks = rows.flatMap((r) => (r.kind === "option" ? [r.option] : []));
  const pickIndex = new Map(picks.map((o, i) => [o, i]));
  /* `hi` bisa melewati ujung bila daftarnya menyusut saat panel terbuka */
  const cur = Math.min(hi, picks.length - 1);
  const optId = (i: number) => `${listId}-${i}`;

  /* baris yang disorot ikut terlihat saat dipindah dengan panah */
  React.useEffect(() => {
    if (!open) return;
    document
      .getElementById(`${listId}-${hi}`)
      ?.scrollIntoView({ block: "nearest" });
  }, [open, hi, listId]);

  const label = controlLabel(all, value, valueLabel);

  /* `seed`: huruf yang diketik di kontrol tertutup jadi awal kata cari */
  function openUp(seed = "") {
    setQ(seed);
    setOpts([]);
    setHi(
      seed
        ? 0
        : Math.max(
            0,
            all.findIndex((o) => o.value === value)
          )
    );
    setPlace(measure(triggerRef.current));
    setOpen(true);
  }
  function close(refocus: boolean) {
    setOpen(false);
    /* fetch yang masih jalan dibuang (seq), jadi loading tak akan dimatikan */
    seqRef.current++;
    setLoading(false);
    if (refocus) triggerRef.current?.focus();
  }
  function pick(opt: AsyncOption<T> | null) {
    onChange(opt);
    close(true);
  }
  /* tanpa kotak cari: huruf melompat ke opsi pertama yang diawali huruf itu */
  function jumpTo(key: string) {
    const k = key.toLowerCase();
    const i = picks.findIndex((o) => o.label.toLowerCase().startsWith(k));
    if (i >= 0) setHi(i);
  }
  function onKey(e: React.KeyboardEvent) {
    if (e.key === "Escape") {
      /* Dialog/Drawer di belakangnya juga mendengar Escape di document —
         yang ini hanya menutup panel */
      e.stopPropagation();
      e.nativeEvent.stopImmediatePropagation();
      close(true);
    } else if (e.key === "Tab") {
      /* fokus kembali ke kontrol lalu Tab bawaan browser melanjutkan dari
         sana — satu Tab, seperti <select> native */
      close(true);
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      setHi((i) => Math.min(i + 1, picks.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setHi((i) => Math.max(i - 1, 0));
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (picks[cur]) pick(picks[cur]);
    } else if (!search && isPrintable(e)) {
      jumpTo(e.key);
    }
  }
  function onTriggerKey(e: React.KeyboardEvent) {
    if (open) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      openUp();
    } else if (search && isPrintable(e) && e.key !== " ") {
      e.preventDefault();
      openUp(e.key);
    }
  }

  const activeId = open && picks[cur] ? optId(cur) : undefined;

  return (
    <div ref={wrapRef} className={cn("relative w-full", wrapperClassName)}>
      {/* data-slot="select" agar styling error Field ikut berlaku */}
      <button
        ref={triggerRef}
        type="button"
        id={id}
        data-slot="select"
        disabled={disabled}
        role="combobox"
        aria-label={ariaLabel}
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-haspopup="listbox"
        onClick={() => (open ? close(false) : openUp())}
        onKeyDown={onTriggerKey}
        className={cn(
          ctrlClass,
          "flex cursor-pointer items-center justify-between gap-2 text-left",
          className
        )}
      >
        <span
          className={cn(
            "truncate",
            !label && !value && "text-(--text-tertiary)"
          )}
        >
          {label ?? (value || placeholder)}
        </span>
        <ChevronDown className="size-[15px] flex-none text-(--text-secondary)" />
      </button>
      {open && place
        ? createPortal(
            <div
              ref={popRef}
              className={cn("fixed z-150 flex flex-col", popSurface)}
              style={{
                left: place.left,
                right: place.right,
                width: "max-content",
                minWidth: place.minWidth,
                maxWidth: place.maxWidth,
                top: place.top,
                bottom: place.bottom,
                maxHeight: place.maxHeight,
              }}
            >
              {search ? (
                <div className="mb-1.5 flex h-9 flex-none items-center gap-2 rounded-control border border-(--border-input) bg-(--fill-input) px-2.5">
                  <Search className="size-[14px] flex-none text-(--text-tertiary)" />
                  <input
                    ref={inputRef}
                    value={q}
                    onChange={(e) => {
                      setQ(e.target.value);
                      if (!remote) setHi(0);
                    }}
                    onKeyDown={onKey}
                    placeholder={searchPlaceholder ?? t.uiSearch}
                    role="searchbox"
                    aria-controls={listId}
                    aria-activedescendant={activeId}
                    aria-autocomplete="list"
                    className="min-w-0 flex-1 border-none bg-transparent text-sm tracking-(--tracking-brand) text-(--text-primary) outline-none placeholder:text-(--text-tertiary)"
                  />
                  {loading ? <Spinner /> : null}
                </div>
              ) : null}
              <ul
                ref={listRef}
                id={listId}
                role="listbox"
                aria-label={ariaLabel}
                tabIndex={search ? undefined : -1}
                aria-activedescendant={search ? undefined : activeId}
                onKeyDown={search ? undefined : onKey}
                className="flex max-h-56 min-h-0 flex-1 list-none flex-col overflow-y-auto p-0 outline-none"
              >
                {clearLabel ? (
                  <li>
                    <button
                      type="button"
                      role="option"
                      aria-selected={!value}
                      tabIndex={-1}
                      onClick={() => pick(null)}
                      className="flex h-9 w-full cursor-pointer items-center rounded-lg px-3 text-left text-[13px] font-medium tracking-(--tracking-brand) text-(--text-tertiary) hover:bg-(--fill-hover) hover:text-(--text-primary)"
                    >
                      {clearLabel}
                    </button>
                  </li>
                ) : null}
                {rows.map((r, row) => {
                  if (r.kind === "heading")
                    return (
                      <li
                        key={`h:${row}:${r.label}`}
                        role="presentation"
                        className="px-3 pt-2 pb-1 text-xs font-semibold tracking-[.05em] text-(--text-tertiary) uppercase"
                      >
                        {r.label}
                      </li>
                    );
                  const o = r.option;
                  const i = pickIndex.get(o) ?? -1;
                  return (
                    <li key={`o:${row}:${o.value}`} role="presentation">
                      <button
                        type="button"
                        id={optId(i)}
                        role="option"
                        aria-selected={o.value === value}
                        tabIndex={-1}
                        onMouseEnter={() => setHi(i)}
                        onClick={() => pick(o)}
                        className={cn(
                          "flex h-9 w-full cursor-pointer items-center gap-2 rounded-lg px-3 text-left text-[13px] font-medium tracking-(--tracking-brand)",
                          i === cur
                            ? "bg-(--fill-hover) text-(--text-primary)"
                            : "text-(--text-secondary)",
                          o.value === value && "text-(--color-primary-bright)"
                        )}
                      >
                        <span className="truncate">{o.label}</span>
                        {o.sub ? (
                          <span className="ml-auto flex-none font-mono text-xs text-(--text-tertiary)">
                            {o.sub}
                          </span>
                        ) : null}
                      </button>
                    </li>
                  );
                })}
                {!loading && !picks.length ? (
                  <li className="px-3 py-2 text-[13px] text-(--text-tertiary)">
                    {emptyText ?? t.uiNoResults}
                  </li>
                ) : null}
              </ul>
            </div>,
            document.body
          )
        : null}
    </div>
  );
}

/** Tombol karakter biasa (bukan pintasan dengan Ctrl/Alt/Meta). */
function isPrintable(e: React.KeyboardEvent): boolean {
  return e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey;
}

/* Input teks bebas yang menawarkan saran dari server saat diketik (ketik
   minimal `minChars` karakter). ↑ ↓ menyorot, Enter atau klik mengambil, Esc
   menutup tanpa menutup dialog di belakangnya. Nilainya tetap bebas: saran
   hanya jalan pintas, mengetik sampai habis tetap sah. Daftar kosong tidak
   ditampilkan sama sekali — tidak ada "tidak ditemukan" yang mengganggu
   orang yang memang sedang mengetik nilai baru. */
function AsyncSuggest<T = unknown>({
  id,
  value,
  onChange,
  load,
  onPick,
  minChars = 2,
  type = "text",
  placeholder,
  ariaLabel,
  wrapperClassName,
  className,
}: {
  id?: string;
  value: string;
  onChange: (value: string) => void;
  /** pengambil saran dari server; identitas boleh berubah tiap render */
  load: (search: string) => Promise<AsyncOption<T>[]>;
  onPick: (opt: AsyncOption<T>) => void;
  minChars?: number;
  type?: "text" | "email";
  placeholder?: string;
  ariaLabel?: string;
  wrapperClassName?: string;
  className?: string;
}) {
  const listId = React.useId();
  const [open, setOpen] = React.useState(false);
  const [opts, setOpts] = React.useState<AsyncOption<T>[]>([]);
  const [loading, setLoading] = React.useState(false);
  const [hi, setHi] = React.useState(-1);
  const wrapRef = React.useRef<HTMLDivElement>(null);
  const seqRef = React.useRef(0);
  const loadRef = React.useRef(load);
  React.useEffect(() => {
    loadRef.current = load;
  }, [load]);

  const q = value.trim();
  const active = open && q.length >= minChars;

  React.useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node))
        setOpen(false);
    };
    document.addEventListener("click", onDoc);
    return () => document.removeEventListener("click", onDoc);
  }, [open]);

  /* di-debounce; seq menjaga balasan lambat tidak menimpa ketikan terbaru */
  React.useEffect(() => {
    if (!active) return;
    const seq = ++seqRef.current;
    const timer = setTimeout(() => {
      setLoading(true);
      loadRef
        .current(q)
        .then((r) => {
          if (seqRef.current !== seq) return;
          setOpts(r);
          setHi(-1);
          setLoading(false);
        })
        .catch(() => {
          if (seqRef.current !== seq) return;
          setOpts([]);
          setLoading(false);
        });
    }, 250);
    return () => clearTimeout(timer);
  }, [active, q]);

  const shown = active ? opts : [];
  const expanded = shown.length > 0;

  function pick(opt: AsyncOption<T>) {
    onPick(opt);
    setOpen(false);
  }
  function onKey(e: React.KeyboardEvent) {
    if (e.key === "Tab") return setOpen(false);
    if (!expanded) return;
    if (e.key === "Escape") {
      e.stopPropagation();
      setOpen(false);
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      setHi((i) => Math.min(i + 1, shown.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setHi((i) => Math.max(i - 1, 0));
    } else if (e.key === "Enter" && shown[hi]) {
      // hanya saat ada yang disorot — Enter biasa tetap mengirim form
      e.preventDefault();
      pick(shown[hi]);
    }
  }

  return (
    <div ref={wrapRef} className={cn("relative w-full", wrapperClassName)}>
      <input
        id={id}
        data-slot="input"
        type={type}
        role="combobox"
        autoComplete="off"
        aria-label={ariaLabel}
        aria-autocomplete="list"
        aria-expanded={expanded}
        aria-controls={listId}
        aria-activedescendant={
          expanded && hi >= 0 ? `${listId}-${hi}` : undefined
        }
        placeholder={placeholder}
        value={value}
        onFocus={() => setOpen(true)}
        onChange={(e) => {
          onChange(e.target.value);
          setOpen(true);
        }}
        onKeyDown={onKey}
        className={cn(ctrlClass, loading && "pr-10", className)}
      />
      {loading && active ? (
        <span className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2">
          <Spinner />
        </span>
      ) : null}
      <ul
        id={listId}
        role="listbox"
        className={cn(
          popClass,
          "flex max-h-64 list-none flex-col overflow-y-auto",
          !expanded && "hidden"
        )}
      >
        {shown.map((o, i) => (
          <li
            key={o.value}
            id={`${listId}-${i}`}
            role="option"
            aria-selected={i === hi}
            onMouseEnter={() => setHi(i)}
            // mousedown, bukan click: fokus tetap di input sampai terpilih
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => pick(o)}
            className={cn(
              "flex cursor-pointer items-center gap-3 rounded-lg px-3 py-2 text-left tracking-(--tracking-brand)",
              i === hi
                ? "bg-(--fill-hover) text-(--text-primary)"
                : "text-(--text-secondary)"
            )}
          >
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="truncate text-[13px] font-medium">
                {o.label}
              </span>
              {o.detail ? (
                <span className="truncate text-xs text-(--text-tertiary)">
                  {o.detail}
                </span>
              ) : null}
            </span>
            {o.tag ? <Badge variant="warning">{o.tag}</Badge> : null}
            {o.sub ? (
              <span className="flex-none font-mono text-xs text-(--text-tertiary)">
                {o.sub}
              </span>
            ) : null}
          </li>
        ))}
      </ul>
    </div>
  );
}

export { AsyncSelect, AsyncSuggest, EMPTY_OPTION };
