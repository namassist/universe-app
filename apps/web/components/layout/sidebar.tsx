"use client";

import * as React from "react";
import Image from "next/image";
import Link, { useLinkStatus } from "next/link";
import { usePathname } from "next/navigation";
import { ChevronLeft, ChevronRight } from "lucide-react";

import { menuLabel, useI18n } from "@/lib/i18n";
import { NAV, type NavEntry } from "@/lib/nav";
import {
  activePath,
  groupOpenFor,
  isClickIgnored,
  isHighlighted,
  PENDING_CEILING_MS,
  pendingExpired,
} from "@/lib/nav-state";
import { openDisplay } from "@/lib/open-display";
import { cn } from "@/lib/utils";
import { useRole } from "@/components/providers/role-context";
import { SearchInput } from "@/components/ui/search-input";

import { useShell } from "./shell-context";

/* Two clicks closer than this are one impatient double click. */
const DOUBLE_CLICK_MS = 400;

const navBtnClass =
  "relative flex h-11 w-full flex-none cursor-pointer items-center gap-3 rounded-control border border-transparent px-3 text-left text-sm font-medium text-(--text-secondary) transition-colors duration-100 hover:bg-(--fill-hover) hover:text-(--text-primary) focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-(--color-primary)";

const activeClass =
  "border-[rgba(0,212,255,.5)] bg-(image:--gradient-nav-active) font-semibold text-(--text-primary) shadow-[0_0_10px_rgba(0,212,255,.4)]";

/*
 * The running line under a menu whose page is on its way. It sits inside the
 * Link because `useLinkStatus` reads the nearest one, and that status is what
 * ends a pending target however the navigation ends: the page committed, the
 * request failed, or a later click overtook it. The sidebar needs no timer or
 * error handling of its own to put the highlight back.
 *
 * Always rendered at a fixed size and toggled by opacity, so showing it never
 * moves the label; the bar sweeps by transform alone, which keeps moving while
 * the main thread is busy rendering the page that is arriving.
 */
function RunningLine({
  href,
  onPending,
}: {
  href: string;
  onPending: (href: string, pending: boolean) => void;
}) {
  const { pending } = useLinkStatus();
  React.useEffect(() => {
    if (!pending) return;
    onPending(href, true);
    return () => onPending(href, false);
  }, [pending, href, onPending]);
  return (
    <span
      aria-hidden
      data-pending={pending || undefined}
      className={cn(
        "pointer-events-none absolute inset-x-3 bottom-[3px] h-0.5 overflow-hidden rounded-full bg-(--fill-subtle) opacity-0 transition-opacity duration-100",
        pending && "opacity-100"
      )}
    >
      <span
        className={cn(
          "block h-full w-2/5 rounded-full bg-(--color-primary-bright)",
          pending && "animate-nav-run"
        )}
      />
    </span>
  );
}

export function Sidebar() {
  const pathname = usePathname();
  const { t } = useI18n();
  const { access } = useRole();
  const { collapsed, setCollapsed, sideOpen, setSideOpen } = useShell();
  const settingEntry = NAV.find(
    (e) => e.kind === "item" && e.slug === "setting"
  );
  /* The tree is twenty-odd menus deep once Master is open, and the group a
     menu lives in is not always the one somebody expects it in. Searching
     asks the only question they actually have — "where is X" — so a match
     inside a collapsed group is shown without their having to open it. */
  const [menuQ, setMenuQ] = React.useState("");
  const menuNeedle = menuQ.trim().toLowerCase();
  const searching = menuNeedle.length > 0;
  const hits = (label: string) => label.toLowerCase().includes(menuNeedle);
  const labelOf = (entry: NavEntry) =>
    entry.kind === "item" ? menuLabel(t, entry.slug) : t[entry.label];
  /* Taking a result ends the search: the tree the next click reads should be
     the whole tree, not the last query's remains. */
  const clearSearch = () => setMenuQ("");

  /* The page a click asked for, from the moment of the click until the page
     commits, fails or is overtaken. The highlight and the open group follow it
     (lib/nav-state) so the sidebar answers before the page does. */
  const [pending, setPending] = React.useState<string | null>(null);
  const reportPending = React.useCallback(
    (href: string, isPending: boolean) => {
      setPending((prev) => (isPending ? href : prev === href ? null : prev));
    },
    []
  );
  /* Next keeps a link's status pending after it falls back to a hard
     navigation, so a load the browser aborted (Esc, Stop) or a page restored
     from the back-forward cache would leave the clicked item lit, and block a
     second click on it, for good. Let go of the target when the browser says
     the page was restored or history moved, and, as the last resort, after
     PENDING_CEILING_MS. Falling back to the page on screen is harmless. */
  const pendingSince = React.useRef(0);
  /* The link's own status stays pending after such a navigation, and it would
     not show the next click on it, so a dropped item gets a fresh Link. */
  const [fresh, setFresh] = React.useState<Record<string, number>>({});
  const linkKey = (slug: string) => `${slug}:${fresh[slug] ?? 0}`;
  React.useEffect(() => {
    if (pending === null) return;
    pendingSince.current = performance.now();
    const slug = pending.slice(1);
    const drop = () => {
      setPending(null);
      setFresh((f) => ({ ...f, [slug]: (f[slug] ?? 0) + 1 }));
    };
    const onPageShow = (e: PageTransitionEvent) => {
      if (e.persisted) drop();
    };
    // Timers are throttled in a hidden tab, so the age is checked again when
    // the tab is shown.
    const onVisible = () => {
      if (
        document.visibilityState === "visible" &&
        pendingExpired(pendingSince.current, performance.now())
      )
        drop();
    };
    const timer = setTimeout(drop, PENDING_CEILING_MS);
    window.addEventListener("pageshow", onPageShow);
    window.addEventListener("popstate", drop);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("pageshow", onPageShow);
      window.removeEventListener("popstate", drop);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [pending]);
  const followed = activePath(pathname, pending);
  /* The last click, kept where the next click event can read it before React
     has rendered the pending state: a double click lands two events in one
     frame. Only that short window counts, so a click whose navigation ended
     without the status ever showing it can never leave an item stuck. */
  const lastClick = React.useRef<{ href: string; at: number } | null>(null);
  /* A second click on the item in flight would start the same navigation over;
     any other item is a new intent and goes through. */
  const clickItem = (href: string) => (e: React.MouseEvent) => {
    const last = lastClick.current;
    const justClicked =
      last && performance.now() - last.at < DOUBLE_CLICK_MS ? last.href : null;
    if (isClickIgnored(pending, href) || isClickIgnored(justClicked, href)) {
      e.preventDefault();
      return;
    }
    lastClick.current = { href, at: performance.now() };
    clearSearch();
  };

  const currentGroup = groupOpenFor(NAV, followed);
  const [openGroup, setOpenGroup] = React.useState<string | null>(currentGroup);

  React.useEffect(() => {
    if (!currentGroup) return;
    const id = setTimeout(() => setOpenGroup(currentGroup), 0);
    return () => clearTimeout(id);
  }, [currentGroup]);

  // close off-canvas on navigation
  React.useEffect(() => {
    setSideOpen(false);
  }, [pathname, setSideOpen]);

  /* One page set serves every role, so a menu is reachable at its own slug and
     permission alone decides whether it is shown. */
  const hrefOf = (slug: string) => `/${slug}`;
  const isActive = (slug: string) => isHighlighted(slug, followed);

  function renderTop(entry: NavEntry) {
    if (entry.kind === "item") {
      if (!access(entry.slug)) return null;
      const label = labelOf(entry);
      if (searching && !hits(label)) return null;
      const Icon = entry.icon;
      return (
        <Link
          key={linkKey(entry.slug)}
          href={hrefOf(entry.slug)}
          onClick={clickItem(hrefOf(entry.slug))}
          className={cn(
            navBtnClass,
            isActive(entry.slug) && activeClass,
            collapsed && "justify-center px-0 max-xl:justify-start max-xl:px-3"
          )}
          title={collapsed ? label : undefined}
        >
          <Icon className="size-4.5 flex-none" strokeWidth={1.8} />
          <span
            className={cn(
              "flex-1 truncate",
              collapsed && "hidden max-xl:block"
            )}
          >
            {label}
          </span>
          <RunningLine href={hrefOf(entry.slug)} onPending={reportPending} />
        </Link>
      );
    }

    const label = labelOf(entry);
    const visible = entry.children.filter((c) => access(c.slug));
    /* A group whose own name matches keeps all of its menus — someone typing
       "master" is asking for the section, not for a menu called Master. */
    const kids =
      searching && !hits(label)
        ? visible.filter((c) => hits(menuLabel(t, c.slug)))
        : visible;
    if (!kids.length) return null;
    /* Only sections a *visible* child opens: one whose every menu this role
       cannot see leaves no orphaned label behind. */
    const headings = kids.filter(
      (c, i) => c.section && c.section !== kids[i - 1]?.section
    ).length;
    const Icon = entry.icon;
    /* While searching the group stands open: its matching menus are the whole
       reason it is still on screen. */
    const expanded = searching || openGroup === entry.key;
    return (
      <React.Fragment key={entry.key}>
        <button
          aria-expanded={expanded}
          onClick={() =>
            setOpenGroup(openGroup === entry.key ? null : entry.key)
          }
          className={cn(
            navBtnClass,
            collapsed && "justify-center px-0 max-xl:justify-start max-xl:px-3"
          )}
          title={collapsed ? label : undefined}
        >
          <Icon className="size-4.5 flex-none" strokeWidth={1.8} />
          <span
            className={cn(
              "flex-1 truncate",
              collapsed && "hidden max-xl:block"
            )}
          >
            {label}
          </span>
          <ChevronRight
            className={cn(
              "size-3.5 flex-none text-(--text-tertiary) transition-transform duration-200",
              expanded && "rotate-90",
              collapsed && "hidden max-xl:block"
            )}
            strokeWidth={2}
          />
        </button>
        <div
          className={cn(
            "flex-none overflow-hidden transition-[max-height] duration-250 ease-in-out",
            expanded ? "py-2 pb-3" : "",
            collapsed && "hidden max-xl:block"
          )}
          /*
           * Computed, not a fixed cap: the box is `overflow-hidden`, so a
           * group taller than its max-height loses its last entries silently —
           * they render in the DOM and are simply never seen. A hardcoded
           * 760px fitted the Master group until it grew past sixteen items.
           * Each child is h-10 (40px) with mt-2 (8px) between, plus the
           * wrapper's py-2/pb-3, plus ~40px for every section heading;
           * overshooting is free, clipping is not.
           */
          style={{
            maxHeight: expanded ? kids.length * 48 + headings * 40 + 24 : 0,
          }}
        >
          {kids.map((c, i) => {
            const heading =
              c.section && c.section !== kids[i - 1]?.section
                ? t[c.section]
                : null;
            const kidClass = cn(
              "relative ml-7.5 flex h-10 w-[calc(100%-30px)] items-center gap-2 rounded-control border border-transparent px-3 text-left text-[13px] text-(--text-secondary) no-underline transition-colors duration-100 hover:bg-(--fill-hover) hover:text-(--text-primary) hover:no-underline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-(--color-primary) [&+a]:mt-2 [&+button]:mt-2"
            );
            /* kiosk screen: button opens a fullscreen new tab, no in-shell route */
            const body = c.displayUrl ? (
              <button
                onClick={() => {
                  clearSearch();
                  openDisplay(c.displayUrl!);
                }}
                className={cn(kidClass, "cursor-pointer")}
              >
                {menuLabel(t, c.slug)}
              </button>
            ) : (
              <Link
                key={linkKey(c.slug)}
                href={hrefOf(c.slug)}
                onClick={clickItem(hrefOf(c.slug))}
                className={cn(kidClass, isActive(c.slug) && activeClass)}
              >
                {menuLabel(t, c.slug)}
                <RunningLine href={hrefOf(c.slug)} onPending={reportPending} />
              </Link>
            );
            return (
              <React.Fragment key={c.slug}>
                {heading ? (
                  /* A label with a rule running to the edge, not floating grey
                     text at the same indent as the menus: at that indent and
                     weight a heading reads as one more (dimmer) row, which is
                     the opposite of what a divider is for. The rule is what
                     makes the break unmistakable at a glance. */
                  <div className="mt-4 mb-2 ml-7.5 flex items-center gap-2.5 pr-3 first:mt-0.5">
                    <span className="text-[10px] font-bold tracking-[0.14em] whitespace-nowrap text-(--text-secondary) uppercase">
                      {heading}
                    </span>
                    <span className="h-px flex-1 bg-(--divider)" />
                  </div>
                ) : null}
                {body}
              </React.Fragment>
            );
          })}
        </div>
      </React.Fragment>
    );
  }

  const topRendered = NAV.filter(
    (e) => !(e.kind === "item" && e.slug === "setting")
  ).map(renderTop);
  /* Rendered up front so the divider above it can be dropped when a search
     leaves nothing behind it. */
  const settingNode =
    settingEntry && access("setting") ? renderTop(settingEntry) : null;

  return (
    <>
      <div
        onClick={() => setSideOpen(false)}
        className={cn(
          "fixed inset-0 z-110 hidden bg-(--scrim) backdrop-blur-[4px]",
          sideOpen && "max-xl:block"
        )}
      />
      <aside
        aria-label={t.shNavMain}
        className={cn(
          "sticky top-6 z-30 flex h-[calc(100vh-48px)] flex-none flex-col self-start rounded-panel px-3 py-5 shadow-[var(--shadow-panel),inset_0_1px_40px_var(--inset-glow)] glass-panel transition-[width] duration-250",
          collapsed ? "w-18 px-2 py-4" : "w-70",
          /* The drawer has to stretch between top-0 and bottom-0, so it is the
             screen's height and the menu list below scrolls. Browsers apply
             align-self to fixed boxes too, and the desktop `self-start` would
             size it to its content instead, pushing the last menus off screen
             (#207): hence `max-xl:self-auto`. */
          "max-xl:fixed max-xl:top-0 max-xl:bottom-0 max-xl:left-0 max-xl:z-120 max-xl:h-auto max-xl:w-[min(300px,84vw)] max-xl:self-auto max-xl:rounded-l-none max-xl:bg-(--overlay-fill) max-xl:px-3 max-xl:py-5 max-xl:shadow-(--shadow-modal) max-xl:transition-transform",
          sideOpen ? "max-xl:translate-x-0" : "max-xl:-translate-x-[105%]"
        )}
      >
        <div
          className={cn(
            "flex items-center gap-3 px-2 pt-1 pb-6",
            collapsed && "justify-center px-0 max-xl:justify-start max-xl:px-2"
          )}
        >
          <Image
            src="/logoV1.svg"
            alt="UNIVERSE"
            width={40}
            height={40}
            className="size-10 flex-none"
          />
          <div className={cn(collapsed && "hidden max-xl:block")}>
            <b className="block text-base">UNIVERSE</b>
            <span className="text-xs text-(--text-tertiary)">
              {t.shTagline}
            </span>
          </div>
          <button
            onClick={() => setCollapsed(true)}
            aria-label={t.shCollapse}
            title={t.shCollapse}
            className={cn(
              "ml-auto grid size-7 flex-none cursor-pointer place-items-center rounded-lg border border-(--glass-1-border) bg-(--fill-subtle) hover:border-[rgba(0,212,255,.4)] hover:bg-[rgba(0,212,255,.14)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--color-primary) max-xl:hidden",
              collapsed && "hidden"
            )}
          >
            <ChevronLeft className="size-3.5 text-(--text-secondary)" />
          </button>
        </div>
        <button
          onClick={() => setCollapsed(false)}
          aria-label={t.shExpand}
          title={t.shExpand}
          className={cn(
            "mx-auto mb-3 grid size-7 flex-none cursor-pointer place-items-center rounded-lg border border-(--glass-1-border) bg-(--fill-subtle) hover:border-[rgba(0,212,255,.4)] hover:bg-[rgba(0,212,255,.14)] max-xl:hidden",
            !collapsed && "hidden"
          )}
        >
          <ChevronRight className="size-3.5 text-(--text-secondary)" />
        </button>
        {/* Above the tree rather than in the header: it acts on what is
            below it, and the header is about the product. Hidden while the
            rail is collapsed — there is no room for a field, and the icons it
            would filter carry no visible label to match. */}
        <div className={cn("mb-2 px-0.5", collapsed && "hidden max-xl:block")}>
          <SearchInput
            className="h-9 w-full"
            inputClassName="text-[13px]"
            placeholder={t.navSearch}
            aria-label={t.navSearch}
            value={menuQ}
            onChange={(e) => setMenuQ(e.target.value)}
            onClear={() => setMenuQ("")}
            clearLabel={t.clearSearch}
          />
        </div>
        <nav className="scrollbar-none flex min-h-0 flex-1 flex-col gap-0.5 overflow-x-hidden overflow-y-auto">
          {searching &&
          topRendered.every((node) => node === null) &&
          !settingNode ? (
            <p className="px-3 py-2 text-[13px] text-(--text-tertiary)">
              {t.navNoMatch}
            </p>
          ) : (
            topRendered
          )}
        </nav>
        {/* Setting selalu terlihat di dasar sidebar — di luar area scroll */}
        {settingNode ? (
          <>
            <div className="mx-2 my-4 border-t border-(--divider)" />
            {settingNode}
          </>
        ) : null}
      </aside>
    </>
  );
}
