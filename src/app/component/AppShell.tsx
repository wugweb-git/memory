"use client";

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { ArrowLeft, Command, Menu, LogOut, LogIn, Settings, ShieldCheck, Eye } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import {
  APP_BRAND,
  NAV_GROUPS,
  MOBILE_DOCK_ITEMS,
  SIDEBAR_STATS,
  findNavItem,
  isNavActive,
} from '@/config/ui-content';
import { IDENTITY_CONFIG } from '@/config/identity';
import { toSessionView } from '@/lib/auth/session-view';
import { UI_API } from '@/lib/api/endpoints';
import { applyDensity } from '@/lib/persona/density-client';

type AppShellProps = {
  children: React.ReactNode;
  /** Extra bottom padding when a page renders its own fixed dock (e.g. /ask) */
  bottomDock?: boolean;
};

const ACTION_SLOT_ID = 'shell-action-slot';
/** Root metadata default title (src/app/layout.tsx); routes that keep it get a per-route title. */
const APP_DEFAULT_DOC_TITLE = 'Identity Prism | Neural OS';

/** Puts one contextual action (a button, a short menu) in the topbar, right of the page title.
 *  Render it anywhere inside a page that is wrapped by AppShell. Keep it to one primary action. */
export function TopbarAction({ children }: { children: React.ReactNode }) {
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  useEffect(() => {
    setSlot(document.getElementById(ACTION_SLOT_ID));
  }, []);
  return slot ? createPortal(children, slot) : null;
}

/** One bottom-navigation destination, Material 3 navigation bar: 24px icon in a 64x32 indicator
 *  pill, 12px label, whole 80px-tall cell is the target. Active = tonal pill + bold label +
 *  heavier icon stroke + aria-current (never colour alone). Pressed/hover show a state layer. */
function DockItem({
  href,
  label,
  icon: Icon,
  active,
  current,
  srNote,
}: {
  href: string;
  label: string;
  icon: LucideIcon;
  active: boolean;
  /** aria-current when it differs from the visual active state (More). */
  current?: boolean;
  srNote?: string;
}) {
  return (
    <li className="flex-1">
      <Link
        href={href}
        aria-current={(current ?? active) ? 'page' : undefined}
        className="group flex h-full w-full flex-col items-center justify-center gap-1 rounded-control text-text-primary"
      >
        <span
          className={`flex h-8 w-16 items-center justify-center rounded-pill transition-colors duration-fast ease-standard group-hover:bg-text-primary/5 group-active:bg-text-primary/10 ${
            active ? 'bg-accent/25 group-hover:bg-accent/25' : ''
          }`}
        >
          <Icon size={24} aria-hidden="true" strokeWidth={active ? 2.5 : 2} />
        </span>
        <span className={`text-xs leading-none ${active ? 'font-bold' : 'font-medium text-text-secondary'}`}>
          {label}
          {srNote ? <span className="sr-only">{srNote}</span> : null}
        </span>
      </Link>
    </li>
  );
}

/** Single source of truth for app chrome: route-aware sidebar (desktop),
 *  top bar (page title + one action slot + account menu), and bottom tab bar (mobile). */
export function AppShell({ children, bottomDock = false }: AppShellProps) {
  const pathname = usePathname() || '/';
  const mainRef = useRef<HTMLElement | null>(null);
  const firstRoute = useRef(true);
  const [accountOpen, setAccountOpen] = useState(false);
  const accountRef = useRef<HTMLDivElement | null>(null);
  const accountBtnRef = useRef<HTMLButtonElement | null>(null);

  // On route change: close the account menu and move focus to <main> so keyboard and
  // screen-reader users land on the new page, not the old link.
  useEffect(() => {
    if (firstRoute.current) {
      firstRoute.current = false;
      return;
    }
    setAccountOpen(false);
    mainRef.current?.focus({ preventScroll: true });
  }, [pathname]);

  // Account menu: closes on Escape (focus returns to its button) and on a tap outside it.
  useEffect(() => {
    if (!accountOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setAccountOpen(false);
        accountBtnRef.current?.focus();
      }
    };
    const onPointer = (e: PointerEvent) => {
      if (accountRef.current && !accountRef.current.contains(e.target as Node)) setAccountOpen(false);
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', onPointer);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('pointerdown', onPointer);
    };
  }, [accountOpen]);

  // Saved UI density (R12): the layout applies the remembered value before paint;
  // this syncs it with the owner's saved profile once per tab session.
  useEffect(() => {
    try {
      if (sessionStorage.getItem('ip.density.synced')) return;
    } catch {
      /* no sessionStorage: sync every load */
    }
    fetch('/api/persona/adaptive-ui', { credentials: 'include' })
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        if (!j || typeof j.uiDensity !== 'string') return;
        applyDensity(j.uiDensity);
        try {
          sessionStorage.setItem('ip.density.synced', '1');
        } catch {
          /* ignore */
        }
      })
      .catch(() => {});
  }, []);

  // Runtime module flags (toggled from /system). Until they load, the static
  // config-filtered nav renders as-is — no flash of hidden modules re-appearing.
  const [flags, setFlags] = useState<Record<string, boolean> | null>(null);
  useEffect(() => {
    fetch(UI_API.systemFeatures)
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => j?.features && setFlags(j.features))
      .catch(() => {});
  }, []);
  const featureOn = (key?: string) => !key || flags === null || flags[key] !== false;

  // Session state for the topbar account entry.
  const [session, setSession] = useState<{ email: string; role: string } | null>(null);
  const [signingOut, setSigningOut] = useState(false);
  const [sessionChecked, setSessionChecked] = useState(false);
  useEffect(() => {
    fetch(UI_API.authMe, { credentials: 'include' })
      .then((r) => (r.ok ? r.json() : null))
      .then(setSession)
      .catch(() => setSession(null))
      .finally(() => setSessionChecked(true));
  }, []);
  const view = toSessionView(sessionChecked, session);
  const signOut = async () => {
    setSigningOut(true);
    try {
      await fetch(UI_API.authLogout, { method: 'POST', credentials: 'include' });
    } catch {
      /* fall through to login either way */
    }
    window.location.assign('/login');
  };
  // Keep the query string too. Read from window in an effect so the shell stays statically renderable.
  const [search, setSearch] = useState('');
  useEffect(() => {
    setSearch(window.location.search);
  }, [pathname]);
  const loginHref = `/login?next=${encodeURIComponent(pathname + search)}`;
  const navGroups = NAV_GROUPS
    .map((g) => ({ ...g, items: g.items.filter((i) => featureOn(i.feature)) }))
    .filter((g) => g.items.length > 0);
  const dockItems = MOBILE_DOCK_ITEMS.filter((i) => featureOn(i.feature));
  // "More" reads as current on the More screen and when the page lives only there.
  const moreActive = pathname === '/more' || !dockItems.some((i) => isNavActive(pathname, i.href));
  const pageTitle = pathname === '/more' ? 'More' : findNavItem(pathname)?.label ?? APP_BRAND.name;

  // Sub-pages (two or more path segments) get a back arrow on phones, like a native app.
  const segments = pathname.split('/').filter(Boolean);
  // Pages that live only under More (Cognitive, Persona, System...) go back to More.
  const parentHref =
    segments.length >= 2
      ? `/${segments.slice(0, -1).join('/')}`
      : segments.length === 1 && pathname !== '/more' && pathname !== '/console' && moreActive
        ? '/more'
        : null;
  const parentLabel = parentHref ? (parentHref === '/more' ? 'More' : (findNavItem(parentHref)?.label ?? 'previous page')) : null;

  // Document title: routes without their own layout metadata would all read "Identity Prism | Neural OS".
  // On client navigation Next applies the default metadata title AFTER this effect, so also watch <title>.
  useEffect(() => {
    const apply = () => {
      if (document.title.startsWith(APP_DEFAULT_DOC_TITLE)) document.title = `${pageTitle} | Identity Prism`;
    };
    apply();
    const el = document.querySelector('title');
    if (!el) return;
    const mo = new MutationObserver(apply);
    mo.observe(el, { childList: true, characterData: true, subtree: true });
    return () => mo.disconnect();
  }, [pathname, pageTitle]);

  // Top bar title: while the page's own h1 (PageHeader, data-page-title) is on screen the bar title
  // is hidden on phones so the same words do not appear twice; it fades in once the h1 scrolls away.
  const [titleShown, setTitleShown] = useState(true);
  useEffect(() => {
    const main = mainRef.current;
    if (!main || typeof IntersectionObserver === 'undefined') return;
    let current: Element | null = null;
    // rootMargin offsets the 56px bar so "visible" means visible below it.
    const io = new IntersectionObserver(([entry]) => setTitleShown(!entry.isIntersecting), {
      rootMargin: '-56px 0px 0px 0px',
    });
    const attach = () => {
      const h1 = main.querySelector('h1[data-page-title]');
      if (h1 === current) return;
      if (current) io.unobserve(current);
      current = h1;
      if (h1) io.observe(h1);
      else setTitleShown(true);
    };
    attach();
    // Pages render their header after data loads; re-check when the DOM under <main> changes.
    const mo = new MutationObserver(attach);
    mo.observe(main, { childList: true, subtree: true });
    return () => {
      io.disconnect();
      mo.disconnect();
    };
  }, [pathname]);

  // Plain render helpers (not components) so state changes never remount the sidebar and drop focus.
  const NavList = ({ onNavigate, label, hints }: { onNavigate?: () => void; label: string; hints?: boolean }) => (
    <nav aria-label={label} className="flex-1 overflow-y-auto py-4 px-3 custom-scrollbar">
      {navGroups.map((group) => {
        const headingId = `${label.replace(/\s+/g, '-').toLowerCase()}-${group.group.toLowerCase()}`;
        return (
          <div key={group.group} role="group" aria-labelledby={headingId} className="mb-6">
            <p
              id={headingId}
              className="text-2xs font-semibold text-text-tertiary uppercase tracking-widest px-3 mb-2"
            >
              {group.group}
            </p>
            {group.items.map(({ href, label: itemLabel, icon: Icon, hint }) => {
              const active = isNavActive(pathname, href);
              return (
                <Link
                  key={href}
                  href={href}
                  onClick={onNavigate}
                  aria-current={active ? 'page' : undefined}
                  className={`w-full flex items-center gap-3 px-3 min-h-11 rounded-control text-sm transition-colors duration-fast ease-standard mb-0.5 ${
                    active
                      ? 'bg-accent-high text-bg-primary font-semibold'
                      : 'text-text-secondary font-medium hover:bg-secondary hover:text-text-primary'
                  }`}
                >
                  <Icon size={24} aria-hidden="true" className="shrink-0" strokeWidth={active ? 2.5 : 2} />
                  <span className="flex-1 min-w-0 text-left">
                    <span className="block leading-snug">{itemLabel}</span>
                    {hints && hint ? (
                      <span className={`block text-2xs leading-snug font-normal ${active ? 'text-bg-secondary' : 'text-text-tertiary'}`}>
                        {hint}
                      </span>
                    ) : null}
                  </span>
                </Link>
              );
            })}
          </div>
        );
      })}
    </nav>
  );

  const SidebarInner = ({ onNavigate, navLabel, hints }: { onNavigate?: () => void; navLabel: string; hints?: boolean }) => (
    <>
      <div className="h-14 flex items-center gap-3 px-5 border-b border-border-secondary shrink-0">
        <div className="w-7 h-7 rounded-control bg-text-primary flex items-center justify-center">
          <Command size={14} aria-hidden="true" className="text-bg-primary" />
        </div>
        <div>
          <span className="text-sm font-bold text-text-primary tracking-tight">{APP_BRAND.name}</span>
          <div className="flex items-center gap-1 mt-0.5" role="status">
            <div className="w-1.5 h-1.5 rounded-full bg-success motion-safe:animate-pulse" aria-hidden="true" />
            <span className="text-2xs font-semibold text-text-tertiary uppercase tracking-widest">{APP_BRAND.statusLabel}</span>
          </div>
        </div>
      </div>

      {NavList({ onNavigate, label: navLabel, hints })}

      <div className="px-4 py-3 border-t border-border-secondary space-y-2">
        {SIDEBAR_STATS.map((s) => (
          <div key={s.label} className="flex items-center gap-2">
            <span aria-hidden="true" className={`w-1.5 h-1.5 rounded-full ${s.colorClass === 'text-accent' ? 'bg-accent' : 'bg-success'}`} />
            <span className="text-2xs text-text-tertiary flex-1 font-mono">{s.label}</span>
            <span className="text-2xs font-bold text-text-secondary font-mono">{s.value}</span>
          </div>
        ))}
      </div>

      <div className="px-3 py-3 border-t border-border-secondary space-y-1">
        {view.state === 'loading' && (
          <div className="flex items-center gap-3 p-2 min-h-11" role="status" aria-busy="true" aria-label="Checking session">
            <div aria-hidden="true" className="w-8 h-8 rounded-pill bg-secondary motion-safe:animate-pulse" />
            <div className="flex-1 space-y-1.5">
              <div className="h-2.5 w-24 rounded-xs bg-secondary motion-safe:animate-pulse" />
              <div className="h-2 w-14 rounded-xs bg-secondary motion-safe:animate-pulse" />
            </div>
          </div>
        )}
        {view.state === 'signed-in' && (
          <>
            <div className="flex items-center gap-3 p-2 min-h-11">
              <span className="w-8 h-8 shrink-0 rounded-pill bg-text-primary text-bg-primary text-xs font-bold flex items-center justify-center">
                {view.initial}
              </span>
              <div className="flex-1 min-w-0">
                <p className="text-xs font-bold text-text-primary truncate">{view.email}</p>
                <p className="text-2xs text-text-tertiary truncate">{view.role}</p>
              </div>
            </div>
            <button
              type="button"
              onClick={signOut}
              disabled={signingOut}
              className="w-full flex items-center gap-3 px-3 min-h-11 rounded-control text-sm font-medium text-text-secondary hover:bg-secondary hover:text-text-primary transition-colors duration-fast ease-standard disabled:opacity-60"
            >
              <LogOut size={16} aria-hidden="true" />
              <span>{signingOut ? 'Signing out…' : 'Sign out'}</span>
            </button>
          </>
        )}
        {view.state === 'signed-out' && (
          <Link
            href={loginHref}
            onClick={onNavigate}
            className="w-full flex items-center gap-3 px-3 min-h-11 rounded-control text-sm font-medium text-text-primary hover:bg-secondary transition-colors duration-fast ease-standard"
          >
            <LogIn size={16} aria-hidden="true" />
            <span>Sign in</span>
          </Link>
        )}
      </div>
    </>
  );

  return (
    <div className="min-h-dvh bg-bg-primary text-text-primary">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-[calc(env(safe-area-inset-top)+0.75rem)] focus:z-[100] focus:rounded-control focus:bg-text-primary focus:px-4 focus:py-3 focus:text-sm focus:font-bold focus:text-bg-primary"
      >
        Skip to main content
      </a>

      {/* Desktop sidebar */}
      <aside aria-label="Sidebar" className="hidden md:flex fixed top-0 left-0 h-dvh w-[var(--sidebar-w)] flex-col z-40 select-none bg-bg-elevated border-r border-border-secondary">
        {SidebarInner({ navLabel: 'Primary' })}
      </aside>

      {/* Top bar: page title on the left, one contextual action slot, then the account entry. */}
      <header className="fixed top-0 right-0 left-0 md:left-[var(--sidebar-w)] z-30 h-[calc(var(--topbar-h)+env(safe-area-inset-top))] pt-[env(safe-area-inset-top)] bg-bg-elevated/90 backdrop-blur-xl border-b border-border-secondary flex items-center justify-between gap-2 pl-[max(1rem,env(safe-area-inset-left))] pr-[max(1rem,env(safe-area-inset-right))] md:px-8">
        <div className="flex min-w-0 items-center gap-2">
          {parentHref ? (
            <Link
              href={parentHref}
              aria-label={`Back to ${parentLabel}`}
              className="state-layer md:hidden -ml-2 flex h-11 w-11 shrink-0 items-center justify-center rounded-pill text-text-primary"
            >
              <ArrowLeft size={24} aria-hidden="true" />
            </Link>
          ) : (
            <Link
              href="/console"
              aria-label={`${APP_BRAND.name} home`}
              className="md:hidden -ml-2 flex h-11 w-11 shrink-0 items-center justify-center"
            >
              <span className="w-8 h-8 rounded-control bg-text-primary flex items-center justify-center">
                <Command size={16} aria-hidden="true" className="text-bg-primary" />
              </span>
            </Link>
          )}
          <p
            className={`truncate text-xl font-semibold leading-tight tracking-tight text-text-primary transition-opacity duration-fast ease-standard md:opacity-100 ${
              titleShown ? 'opacity-100' : 'opacity-0'
            }`}
          >
            {pageTitle}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <div id={ACTION_SLOT_ID} className="flex items-center gap-2" />
          {view.state === 'signed-in' && (
            <Link
              href={`/p/${IDENTITY_CONFIG.HANDLE}`}
              aria-label="View your public profile"
              className="state-layer flex h-11 w-11 items-center justify-center rounded-pill text-text-secondary"
            >
              <Eye size={24} aria-hidden="true" />
            </Link>
          )}
          {view.state === 'signed-in' && (
            <div
              ref={accountRef}
              className="relative"
              onBlur={(e) => {
                // Tabbing out of the open menu closes it (it is not a modal, so focus may leave).
                if (accountOpen && !e.currentTarget.contains(e.relatedTarget as Node | null)) setAccountOpen(false);
              }}
            >
              <button
                ref={accountBtnRef}
                type="button"
                aria-label="Account menu"
                aria-expanded={accountOpen}
                aria-controls="account-menu"
                onClick={() => setAccountOpen((o) => !o)}
                className="state-layer flex h-11 w-11 items-center justify-center rounded-pill text-text-primary"
              >
                <span className="w-8 h-8 rounded-pill bg-text-primary text-bg-primary text-xs font-bold flex items-center justify-center">
                  {view.initial}
                </span>
              </button>
              {accountOpen && (
                <div
                  id="account-menu"
                  role="group"
                  aria-label="Account"
                  className="absolute right-0 top-full mt-2 w-[min(18rem,calc(100vw-2rem))] rounded-2xl border border-border-secondary bg-bg-elevated p-2 shadow-elev-3"
                >
                  <div className="px-3 py-2">
                    <p className="truncate text-sm font-bold text-text-primary">{view.email}</p>
                    <p className="text-xs text-text-tertiary">{view.role}</p>
                  </div>
                  <Link
                    href="/system"
                    onClick={() => setAccountOpen(false)}
                    className="flex min-h-11 items-center gap-3 rounded-control px-3 text-sm font-medium text-text-secondary hover:bg-secondary hover:text-text-primary"
                  >
                    <Settings size={16} aria-hidden="true" />
                    <span>Account and security</span>
                  </Link>
                  {view.role === 'admin' && (
                    <Link
                      href="/admin"
                      onClick={() => setAccountOpen(false)}
                      className="flex min-h-11 items-center gap-3 rounded-control px-3 text-sm font-medium text-text-secondary hover:bg-secondary hover:text-text-primary"
                    >
                      <ShieldCheck size={16} aria-hidden="true" />
                      <span>Admin</span>
                    </Link>
                  )}
                  <button
                    type="button"
                    onClick={signOut}
                    disabled={signingOut}
                    className="flex min-h-11 w-full items-center gap-3 rounded-control px-3 text-sm font-medium text-text-secondary hover:bg-secondary hover:text-text-primary disabled:opacity-60"
                  >
                    <LogOut size={16} aria-hidden="true" />
                    <span>{signingOut ? 'Signing out…' : 'Sign out'}</span>
                  </button>
                </div>
              )}
            </div>
          )}
          {view.state === 'signed-out' && (
            <Link
              href={loginHref}
              className="state-layer flex items-center min-h-11 px-5 rounded-pill bg-text-primary text-bg-primary text-sm font-medium"
            >
              Sign in
            </Link>
          )}
        </div>
      </header>

      {/* Content: padded under the topbar and above the dock, so nothing is hidden behind fixed bars. */}
      <main
        ref={mainRef}
        id="main-content"
        tabIndex={-1}
        className={`md:pl-[var(--sidebar-w)] pt-topbar focus:outline-none ${
          bottomDock
            ? 'pb-[calc(var(--dock-h)+env(safe-area-inset-bottom)+6rem)] md:pb-12'
            : 'pb-dock md:pb-12'
        }`}
      >
        <div className="page-enter max-w-content mx-auto pl-[max(var(--gutter),env(safe-area-inset-left))] pr-[max(var(--gutter),env(safe-area-inset-right))] py-6 md:py-8">
          {children}
        </div>
      </main>

      {/* Mobile bottom dock: four top destinations plus More (opens the full menu).
          Current page = filled pill + bold label + aria-current, never colour alone. */}
      <nav
        aria-label="Quick navigation"
        className="md:hidden fixed bottom-0 left-0 right-0 z-30 border-t border-border-primary bg-bg-elevated pb-[env(safe-area-inset-bottom)] pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)]"
      >
        <ul className="flex h-[var(--dock-h)] items-stretch px-2">
          {dockItems.map(({ href, label, icon }) => (
            <DockItem key={href} href={href} label={label} icon={icon} active={isNavActive(pathname, href)} />
          ))}
          <DockItem
            href="/more"
            label="More"
            icon={Menu}
            active={moreActive}
            current={pathname === '/more'}
            srNote={moreActive && pathname !== '/more' ? ' (current page is in this section)' : undefined}
          />
        </ul>
      </nav>
    </div>
  );
}
