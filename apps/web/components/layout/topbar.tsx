"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import {
  Bell,
  ChevronDown,
  ChevronRight,
  Globe,
  LogOut,
  Menu,
  Moon,
  Settings,
  Sun,
  User,
} from "lucide-react";

import { isReportKind } from "@universe/contracts";

import { isMenuSlug } from "@/lib/access";
import { api, errorMessage } from "@/lib/api";
import {
  menuLabel,
  reportLabel,
  useI18n,
  type Dict,
  type Lang,
} from "@/lib/i18n";
import { NAV } from "@/lib/nav";
import { notifText, notifTime, notifToneDot } from "@/lib/notifications-data";
import { sessionKey } from "@/lib/queries/session";
import { useNavigation } from "@/lib/use-navigation";
import { cn } from "@/lib/utils";
import { useNotifs } from "@/components/providers/notifications";
import { useRole } from "@/components/providers/role-context";
import {
  useTheme,
  type ThemePref,
} from "@/components/providers/theme-provider";
import { Avatar, initialsOf } from "@/components/ui/avatar";
import {
  DropMenu,
  DropMenuHeading,
  DropMenuItem,
  DropMenuLink,
  DropMenuRadio,
  DropMenuWrap,
} from "@/components/ui/drop-menu";
import { useToast } from "@/components/ui/toast";

import { useShell } from "./shell-context";

const hbtnClass =
  "relative inline-flex h-9 min-w-9 cursor-pointer items-center justify-center gap-1.5 rounded-control border border-(--glass-1-border) bg-(--fill-subtle) px-2 text-xs font-bold text-(--text-secondary) hover:border-[rgba(0,212,255,.4)] hover:bg-[rgba(0,212,255,.14)] hover:text-(--text-primary) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--color-primary) [&_svg]:size-4";

function groupLabelOf(slug: string): keyof Dict | null {
  for (const e of NAV) {
    if (e.kind === "group" && e.children.some((c) => c.slug === slug))
      return e.label;
  }
  return null;
}

export function Topbar() {
  const pathname = usePathname();
  const navigate = useNavigation();
  const { t, lang, setLang } = useI18n();
  const { pref, resolved, setTheme } = useTheme();
  const { principal, roleLabel, access } = useRole();
  const { setSideOpen } = useShell();
  const { pushToast } = useToast();
  const queryClient = useQueryClient();
  const {
    canSee: canSeeNotifs,
    notifs,
    unread,
    markRead,
    markAllRead,
  } = useNotifs();
  const [openDrop, setOpenDrop] = React.useState<string | null>(null);

  /* Identity comes from the session, not from a table of sample accounts.
     An account is credentialed by email or NIK, so whichever it carries is
     what the menu shows. */
  const account = {
    name: principal.name,
    identifier:
      principal.kind === "user"
        ? (principal.email ?? principal.nik ?? "—")
        : principal.id,
  };
  const userShort = account.name.trim().split(/\s+/).slice(0, 2).join(" ");
  /* Offered only when there is something to switch to. */
  const roles = principal.kind === "user" ? principal.roles : [];
  const [switching, setSwitching] = React.useState(false);
  /* The state above disables the radios only from the next render; this
     stops a second click landing before then. */
  const switchingRef = React.useRef(false);

  async function switchRole(roleId: string) {
    if (
      principal.kind !== "user" ||
      roleId === principal.roleId ||
      switchingRef.current
    ) {
      close();
      return;
    }
    switchingRef.current = true;
    setSwitching(true);
    const { error } = await api.v1.auth["switch-role"].post({ roleId });
    if (error) {
      switchingRef.current = false;
      setSwitching(false);
      close();
      pushToast(
        "error",
        t.shSwitchFailed,
        errorMessage(error, t.shSwitchFailed)
      );
      return;
    }
    // A full load, not a client navigation: every cached query was fetched
    // under the previous role's grants and scope, and the shell itself is
    // rendered from the session on the server. Reloading drops all of it at
    // once, so nothing the old role could see survives into the new one.
    window.location.assign("/dashboard");
  }

  async function signOut() {
    close();
    await api.v1.auth.logout.post();
    // Drop the cached session before navigating, or the login page briefly
    // renders against the identity that just ended.
    await queryClient.invalidateQueries({ queryKey: sessionKey });
    pushToast("info", t.logout, account.identifier);
    navigate.replace("/login");
  }

  const toggle = (key: string) => setOpenDrop((v) => (v === key ? null : key));
  const close = () => setOpenDrop(null);

  /* breadcrumb: parent grup (bila ada) + halaman aktif */
  /* Routes are no longer role-prefixed: the menu slug is the first segment. */
  const slug = pathname.split("/")[1];
  let cur = slug && isMenuSlug(slug) ? menuLabel(t, slug) : "";
  const sub = pathname.split("/")[2];
  if (slug === "employees" && sub === "new") cur = t.efTitleAdd;
  else if (slug === "employees" && sub === "photos") cur = t.photoReviewTitle;
  else if (slug === "employees" && sub) cur = t.navEmployees;
  else if (slug === "roster-data" && sub === "upload") cur = t.navR1;
  else if (slug === "roster-data" && sub === "detail") cur = t.rdDetailTitle;
  else if (slug === "roster-correction" && sub === "new") cur = t.shRcNew;
  else if (slug === "fleet-allocation" && sub === "detail") cur = t.cmActual;
  else if (slug === "users" && sub === "import") cur = t.umImpTitle;
  else if (slug === "profile") cur = t.profile;
  else if (slug === "notifications") cur = t.notifTitle;
  const group = slug ? groupLabelOf(slug) : null;
  /* A report is a page under Laporan: the menu is its parent, the report the
     page. */
  const report = slug === "report" && sub && isReportKind(sub) ? sub : null;
  const parent = report ? cur : group ? t[group] : null;
  if (report) cur = reportLabel(t, report);

  return (
    <header className="sticky top-6 z-40 flex h-16 flex-none items-center gap-4 rounded-panel px-6 glass-panel max-xl:top-4">
      <button
        onClick={() => setSideOpen(true)}
        aria-label={t.shOpenNav}
        className={cn(hbtnClass, "hidden max-xl:inline-flex")}
      >
        <Menu />
      </button>
      {/* The breadcrumb gives way to the buttons (DESIGN.md, Navigation):
          left out below `sm`, truncated above it. `shrink-[9999]` makes the
          group name absorb nearly all of the shortfall before the page name
          loses any width. */}
      <nav
        aria-label={t.shBreadcrumb}
        className="flex min-w-0 items-center gap-2 text-sm max-sm:hidden"
      >
        {parent ? (
          <>
            <span
              title={parent}
              className="min-w-0 shrink-[9999] truncate text-(--text-tertiary)"
            >
              {parent}
            </span>
            <ChevronRight className="size-3.5 flex-none text-(--text-disabled)" />
          </>
        ) : null}
        <span title={cur} className="min-w-0 truncate font-semibold">
          {cur}
        </span>
      </nav>

      {/* Never shrinks: without this the row splits a shortfall between the
          breadcrumb and these buttons, and the account name wraps. */}
      <div className="ml-auto flex shrink-0 items-center gap-2">
        {/* bahasa */}
        <DropMenuWrap open={openDrop === "lang"} onClose={close}>
          <button
            onClick={() => toggle("lang")}
            aria-expanded={openDrop === "lang"}
            aria-haspopup="menu"
            aria-label={t.shLang}
            className={hbtnClass}
          >
            <Globe />
            <span>{lang.toUpperCase()}</span>
          </button>
          <DropMenu open={openDrop === "lang"} className="w-[190px]">
            {(
              [
                ["id", "Bahasa Indonesia"],
                ["en", "English"],
              ] as [Lang, string][]
            ).map(([code, label]) => (
              <DropMenuRadio
                key={code}
                checked={lang === code}
                onClick={() => {
                  setLang(code);
                  close();
                }}
              >
                {label}
              </DropMenuRadio>
            ))}
          </DropMenu>
        </DropMenuWrap>

        {/* tema */}
        <DropMenuWrap open={openDrop === "theme"} onClose={close}>
          <button
            onClick={() => toggle("theme")}
            aria-expanded={openDrop === "theme"}
            aria-haspopup="menu"
            aria-label={t.shTheme}
            className={hbtnClass}
          >
            {resolved === "dark" ? <Moon /> : <Sun />}
          </button>
          <DropMenu open={openDrop === "theme"} className="w-[190px]">
            {(
              [
                ["system", t.themeSystem],
                ["light", t.themeLight],
                ["dark", t.themeDark],
              ] as [ThemePref, string][]
            ).map(([value, label]) => (
              <DropMenuRadio
                key={value}
                checked={pref === value}
                onClick={() => {
                  setTheme(value);
                  close();
                }}
              >
                {label}
              </DropMenuRadio>
            ))}
          </DropMenu>
        </DropMenuWrap>

        {/* notifikasi — hidden outright without the grant. A bell that is
            always empty because the reader may not see anything reads as
            "nothing is happening", which is the wrong thing to imply. */}
        {canSeeNotifs ? (
          <DropMenuWrap open={openDrop === "notif"} onClose={close}>
            <button
              onClick={() => toggle("notif")}
              aria-expanded={openDrop === "notif"}
              aria-haspopup="menu"
              aria-label={t.notifTitle}
              className={hbtnClass}
            >
              <Bell />
              {unread > 0 ? (
                <span className="absolute top-[5px] right-[5px] grid h-[15px] min-w-[15px] place-items-center rounded-lg bg-(--color-danger) px-1 text-[9px] font-bold text-white shadow-[0_0_0_2px_var(--scrim)]">
                  {unread}
                </span>
              ) : null}
            </button>
            <DropMenu open={openDrop === "notif"} className="w-[340px]">
              <div className="flex items-center justify-between pr-2">
                <DropMenuHeading>{t.notifTitle}</DropMenuHeading>
                {unread > 0 ? (
                  <span className="rounded-chip border border-[rgba(0,212,255,.4)] bg-[rgba(0,212,255,.12)] px-2 py-0.5 text-[11px] font-semibold text-primary-bright">
                    {unread} {t.ntfFUnread.toLowerCase()}
                  </span>
                ) : null}
              </div>
              {notifs.slice(0, 5).map((n) => (
                <button
                  key={n.id}
                  type="button"
                  onClick={() => markRead(n.id)}
                  className="flex w-full cursor-pointer gap-2.5 rounded-lg px-3 py-2 text-left text-[13px] leading-normal hover:bg-(--fill-hover)"
                >
                  <span
                    className={cn(
                      "mt-1.5 size-[7px] flex-none rounded-full",
                      n.read ? "bg-(--text-disabled)" : notifToneDot[n.tone]
                    )}
                  />
                  <span className="min-w-0 flex-1">
                    <span
                      className={cn(
                        "block",
                        n.read
                          ? "text-(--text-secondary)"
                          : "font-semibold text-(--text-primary)"
                      )}
                    >
                      {notifText(n, lang)}
                    </span>
                    <span className="mt-0.5 block text-[11px] text-(--text-tertiary)">
                      {notifTime(n.createdAt, lang)}
                    </span>
                  </span>
                </button>
              ))}
              <div className="mt-1 flex items-center justify-between gap-1 border-t border-(--divider) pt-1.5">
                <button
                  onClick={() => markAllRead()}
                  disabled={unread === 0}
                  className="flex h-9 cursor-pointer items-center rounded-lg px-3 text-[13px] font-medium whitespace-nowrap text-(--text-secondary) hover:bg-(--fill-hover) hover:text-(--text-primary) disabled:cursor-default disabled:text-(--text-disabled)"
                >
                  {t.markRead}
                </button>
                <Link
                  href="/notifications"
                  onClick={close}
                  className="flex h-9 cursor-pointer items-center rounded-lg px-3 text-[13px] font-medium whitespace-nowrap text-(--color-primary-bright) no-underline hover:bg-(--fill-hover) hover:no-underline"
                >
                  {t.ntfViewAll}
                </Link>
              </div>
            </DropMenu>
          </DropMenuWrap>
        ) : null}

        {/* menu user */}
        <DropMenuWrap open={openDrop === "user"} onClose={close}>
          <button
            onClick={() => toggle("user")}
            aria-expanded={openDrop === "user"}
            aria-haspopup="menu"
            className="flex h-11 cursor-pointer items-center gap-3 rounded-full border border-transparent pr-2 pl-1 text-(--text-primary) hover:border-(--glass-1-border) hover:bg-(--fill-hover) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--color-primary)"
          >
            <Avatar>{initialsOf(account.name)}</Avatar>
            <span className="max-md:hidden">
              <b className="block text-left text-[13px] leading-tight font-semibold">
                {userShort}
              </b>
              <span className="text-[11px] text-(--text-tertiary)">
                {roleLabel}
              </span>
            </span>
            <ChevronDown className="size-3.5 text-(--text-tertiary) max-md:hidden" />
          </button>
          <DropMenu open={openDrop === "user"} className="w-56">
            <div className="mb-2 border-b border-(--divider) px-3 pt-2 pb-3">
              <b className="block text-[13px]">{account.name}</b>
              <span className="font-mono text-[11px] text-(--text-tertiary)">
                {account.identifier}
              </span>
            </div>
            {roles.length > 1 && principal.kind === "user" ? (
              <div
                role="group"
                aria-label={t.shSwitchRole}
                aria-busy={switching}
                className="mb-2 border-b border-(--divider) pb-2"
              >
                <DropMenuHeading aria-hidden>{t.shSwitchRole}</DropMenuHeading>
                {roles.map((role) => (
                  <DropMenuRadio
                    key={role.id}
                    checked={role.id === principal.roleId}
                    disabled={switching}
                    onClick={() => switchRole(role.id)}
                  >
                    {role.name}
                  </DropMenuRadio>
                ))}
              </div>
            ) : null}
            <DropMenuLink href="/profile" onClick={close}>
              <User />
              {t.profile}
            </DropMenuLink>
            {access("setting") ? (
              <DropMenuLink href="/setting" onClick={close}>
                <Settings />
                {t.navSettings}
              </DropMenuLink>
            ) : null}
            <DropMenuItem
              className="text-(--color-danger-text) hover:bg-(--badge-danger-fill) hover:text-(--color-danger-text)"
              onClick={signOut}
            >
              <LogOut />
              {t.logout}
            </DropMenuItem>
          </DropMenu>
        </DropMenuWrap>
      </div>
    </header>
  );
}
