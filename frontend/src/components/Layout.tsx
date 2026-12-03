"use client";

import {
  useState,
  useEffect,
  useCallback,
  useId,
  useRef,
  useSyncExternalStore,
  createContext,
  useContext,
  ReactNode,
  CSSProperties,
} from "react";
import { Language, NavItem } from "@/lib/types";
import { t } from "@/lib/i18n";
import { HealthAPI, type ConnectionStatus } from "@/lib/api";
import { Icon, type IconName } from "@/components/icons";
import { Aurora, Glass } from "@/components/effects";
import DemoBanner from "@/components/demo/DemoBanner";
import GuidedTour from "@/components/demo/GuidedTour";
import { DEMO_CHANGE_EVENT, openGuidedTour, useDemoMode } from "@/components/demo/demoEvents";
import AppFooter from "@/components/AppFooter";
import { tAbout } from "@/lib/i18n/about";

/** Language context */
const LanguageContext = createContext<{
  lang: Language;
  setLang: (l: Language) => void;
}>({
  lang: "es",
  setLang: () => {},
});

export const useLanguage = () => useContext(LanguageContext);

/**
 * Navigation between sections for the pages (e.g. "go to Equipment" from an
 * empty state). Paths of features that are not implemented are ignored (Req 1.4).
 */
const NavigationContext = createContext<(path: string) => void>(() => {});

export const useNavigation = () => useContext(NavigationContext);

// ============================================================================
// Navigation model
// ============================================================================

/** Sidebar item plus the SVG icon drawn for it (Req 15.2). */
interface ShellNavItem extends NavItem {
  iconName: IconName;
}

/** Sidebar item; the label comes from the `nav.<id>` i18n key in both languages. */
function navItem(id: string, path: string, iconName: IconName, implemented = true): ShellNavItem {
  return {
    id,
    labelEs: t(`nav.${id}`, "es"),
    labelEn: t(`nav.${id}`, "en"),
    icon: iconName,
    iconName,
    path,
    implemented,
  };
}

/** Dashboard, shown first without a section header. */
const HOME_ITEM = navItem("dashboard", "/", "dashboard");

/** Grouped sections; the header label comes from `nav.section.<id>`. */
const NAV_SECTIONS: { id: string; items: ShellNavItem[] }[] = [
  {
    id: "data",
    items: [
      navItem("installations", "/installations", "installations"),
      navItem("equipment", "/equipment", "equipment"),
      navItem("readings", "/readings", "readings"),
    ],
  },
  {
    id: "intelligence",
    items: [
      navItem("discovery", "/discovery", "discovery"),
      navItem("recommendations", "/recommendations", "recommendations"),
    ],
  },
  {
    id: "scenarios",
    items: [
      navItem("simulation", "/simulation", "simulation"),
      navItem("optimizer", "/optimizer", "optimizer"),
    ],
  },
  {
    id: "output",
    items: [navItem("reports", "/reports", "reports")],
  },
];

/** Settings, pinned to the foot of the sidebar. */
const SETTINGS_ITEM = navItem("settings", "/settings", "settings");

const NAV_ITEMS: ShellNavItem[] = [HOME_ITEM, ...NAV_SECTIONS.flatMap((s) => s.items), SETTINGS_ITEM];

/** "About the project": opened from the footer and Settings, not listed in the sidebar. */
const ABOUT_PATH = "/about";

/** Paths that page.tsx renders. */
const IMPLEMENTED_PATHS = new Set([
  ...NAV_ITEMS.filter((item) => item.implemented).map((item) => item.path),
  ABOUT_PATH,
]);

/** Delay before scrolling to an `#anchor`, so the target page has rendered. */
const ANCHOR_SCROLL_DELAY_MS = 60;

/** Section that holds `path`, for the header eyebrow; null for Dashboard and Settings. */
function sectionOf(path: string): string | null {
  return NAV_SECTIONS.find((section) => section.items.some((item) => item.path === path))?.id ?? null;
}

const LANG_KEY = "energiaviva_language";
const COLLAPSED_KEY = "energiaviva_sidebar_collapsed";
const DESKTOP_QUERY = "(min-width: 1024px)";

// ============================================================================
// Hooks
// ============================================================================

function subscribeDesktop(onChange: () => void): () => void {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return () => undefined;
  const mq = window.matchMedia(DESKTOP_QUERY);
  mq.addEventListener("change", onChange);
  return () => mq.removeEventListener("change", onChange);
}

/** True from the `lg` breakpoint (1024 px) up; false during server rendering. */
function useIsDesktop(): boolean {
  return useSyncExternalStore(
    subscribeDesktop,
    () => (typeof window.matchMedia === "function" ? window.matchMedia(DESKTOP_QUERY).matches : true),
    () => false,
  );
}

/**
 * Shell preferences (language, collapsed sidebar) kept in `localStorage` and
 * read through `useSyncExternalStore`: the server and the hydrating client both
 * use the `null` server snapshot, so the HTML matches, and React re-renders
 * with the stored value right after hydration without a setState in an effect.
 * A same-tab event notifies subscribers on write; an in-memory copy keeps the
 * choice for the session when storage is unavailable (private mode, quota).
 */
const PREFS_CHANGE_EVENT = "energiaviva:shell-prefs";
const memoryPrefs = new Map<string, string>();

function subscribePrefs(onChange: () => void): () => void {
  window.addEventListener("storage", onChange);
  window.addEventListener(PREFS_CHANGE_EVENT, onChange);
  return () => {
    window.removeEventListener("storage", onChange);
    window.removeEventListener(PREFS_CHANGE_EVENT, onChange);
  };
}

function readPref(key: string): string | null {
  const inMemory = memoryPrefs.get(key);
  if (inMemory !== undefined) return inMemory;
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writePref(key: string, value: string): void {
  memoryPrefs.set(key, value);
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Storage unavailable: the in-memory copy still applies for this session.
  }
  window.dispatchEvent(new Event(PREFS_CHANGE_EVENT));
}

function useStoredPref(key: string): string | null {
  return useSyncExternalStore(
    subscribePrefs,
    () => readPref(key),
    () => null,
  );
}

type ConnectionState = ConnectionStatus | "checking";

/** Re-probe interval: one minute while connected, 15 s while waking or offline. */
const CONNECTED_POLL_MS = 60_000;
const RETRY_POLL_MS = 15_000;

/**
 * Backend connection for the header indicator (Req 14.5). `HealthAPI.connection`
 * never throws; the probe repeats on a timer and on demand via `recheck`.
 */
function useBackendConnection() {
  const [state, setState] = useState<{ status: ConnectionState; latencyMs: number | null }>({
    status: "checking",
    latencyMs: null,
  });
  const [nonce, setNonce] = useState(0);

  useEffect(() => {
    let cancelled = false;
    let timer: number | undefined;
    async function run() {
      const result = await HealthAPI.connection();
      if (cancelled) return;
      setState({ status: result.status, latencyMs: result.latencyMs });
      timer = window.setTimeout(run, result.status === "connected" ? CONNECTED_POLL_MS : RETRY_POLL_MS);
    }
    void run();
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [nonce]);

  const recheck = useCallback(() => {
    setState({ status: "checking", latencyMs: null });
    setNonce((value) => value + 1);
  }, []);

  return { ...state, recheck };
}

// ============================================================================
// Presentational pieces
// ============================================================================

/**
 * ENERGIAVIVA mark: an energy pulse inside a hexagon, emerald to petrol blue.
 * Gradient ids come from `useId` (sanitised for `url(#...)`) so two marks on
 * one page never share definitions.
 */
function BrandMark({ size = 36 }: { size?: number }) {
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const strokeId = `ev-logo-stroke-${uid}`;
  const fillId = `ev-logo-fill-${uid}`;
  const glowId = `ev-logo-glow-${uid}`;
  return (
    <svg width={size} height={size} viewBox="0 0 40 40" fill="none" aria-hidden="true" className="shrink-0">
      <defs>
        <linearGradient id={strokeId} x1="6" y1="4" x2="34" y2="36" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#34d399" />
          <stop offset="0.55" stopColor="#10b981" />
          <stop offset="1" stopColor="#0e7490" />
        </linearGradient>
        <linearGradient id={fillId} x1="20" y1="2" x2="20" y2="38" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#10b981" stopOpacity="0.24" />
          <stop offset="1" stopColor="#0e7490" stopOpacity="0.08" />
        </linearGradient>
        <filter id={glowId} x="-30%" y="-30%" width="160%" height="160%">
          <feGaussianBlur stdDeviation="1.2" result="blur" />
          <feMerge>
            <feMergeNode in="blur" />
            <feMergeNode in="SourceGraphic" />
          </feMerge>
        </filter>
      </defs>
      <path
        d="M20 2.8 35 11.4v17.2L20 37.2 5 28.6V11.4Z"
        fill={`url(#${fillId})`}
        stroke={`url(#${strokeId})`}
        strokeWidth="1.6"
        strokeLinejoin="round"
      />
      <path
        d="M9 20.5h4.5l2.5-6 4 12 3-9 1.8 3H31"
        stroke={`url(#${strokeId})`}
        strokeWidth="2.2"
        strokeLinecap="round"
        strokeLinejoin="round"
        filter={`url(#${glowId})`}
      />
    </svg>
  );
}

interface NavButtonProps {
  item: ShellNavItem;
  active: boolean;
  /** Desktop collapsed rail: label is screen-reader only and shown as a tooltip. */
  compact: boolean;
  lang: Language;
  onSelect: (path: string) => void;
}

function NavButton({ item, active, compact, lang, onSelect }: NavButtonProps) {
  const label = lang === "es" ? item.labelEs : item.labelEn;
  return (
    <button
      type="button"
      onClick={() => onSelect(item.path)}
      disabled={!item.implemented}
      aria-disabled={!item.implemented || undefined}
      aria-current={active ? "page" : undefined}
      title={!item.implemented ? t("nav.unavailable", lang) : compact ? label : undefined}
      className="ev-nav-item"
    >
      <span className="ev-nav-icon">
        <Icon name={item.iconName} size={20} />
      </span>
      <span className={compact ? "sr-only" : "min-w-0 flex-1 truncate"}>{label}</span>
      {!compact && !item.implemented && (
        <span
          className="ml-auto rounded px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide"
          style={{ background: "rgba(14, 116, 144, 0.3)", color: "#7dd3fc" }}
        >
          {t("nav.comingSoon", lang)}
        </span>
      )}
    </button>
  );
}

const CONNECTION_COLOR: Record<ConnectionState, string> = {
  connected: "#10b981",
  waking: "#f59e0b",
  disconnected: "#ef4444",
  checking: "#8b95a1",
};

function ConnectionIndicator({ lang }: { lang: Language }) {
  const { status, latencyMs, recheck } = useBackendConnection();
  const short = t(`layout.conn.${status}`, lang);
  const detail =
    status === "connected"
      ? t("dashboard.conn.connected", lang, { ms: latencyMs ?? 0 })
      : t(`dashboard.conn.${status}`, lang);
  const label = t("layout.conn.label", lang);
  return (
    <>
      <button
        type="button"
        onClick={recheck}
        className="ev-conn ev-focusable"
        title={`${label}: ${detail}`}
        aria-label={`${label}: ${detail}. ${t("layout.conn.recheck", lang)}`}
      >
        <span
          aria-hidden="true"
          className={`ev-conn__dot ${status === "connected" ? "ev-conn__dot--live" : ""}`}
          style={{ ["--ev-conn-color"]: CONNECTION_COLOR[status] } as CSSProperties}
        />
        <span className="hidden sm:inline">{short}</span>
        {status === "connected" && latencyMs !== null && (
          <span className="hidden tabular-nums xl:inline" style={{ color: "var(--ev-text-faint)" }}>
            {latencyMs} ms
          </span>
        )}
      </button>
      <span className="sr-only" role="status" aria-live="polite">
        {`${label}: ${short}`}
      </span>
    </>
  );
}

function LanguageSwitch({ lang, onChange }: { lang: Language; onChange: (l: Language) => void }) {
  return (
    <div role="group" aria-label={t("layout.language", lang)} className="ev-lang">
      <span className="hidden px-1 sm:inline-flex" style={{ color: "var(--ev-text-faint)" }} aria-hidden="true">
        <Icon name="language" size={16} />
      </span>
      {(["es", "en"] as const).map((code) => (
        <button
          key={code}
          type="button"
          lang={code}
          onClick={() => onChange(code)}
          aria-pressed={lang === code}
          className="ev-lang__btn ev-focusable"
        >
          {code.toUpperCase()}
        </button>
      ))}
    </div>
  );
}

// ============================================================================
// Layout
// ============================================================================

interface LayoutProps {
  children: ReactNode;
  currentPage: string;
  onPageChange: (page: string) => void;
}

export default function Layout({ children, currentPage, onPageChange }: LayoutProps) {
  const storedLang = useStoredPref(LANG_KEY);
  const lang: Language = storedLang === "en" || storedLang === "es" ? storedLang : "es";
  const collapsed = useStoredPref(COLLAPSED_KEY) === "1";
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const demoMode = useDemoMode();
  const isDesktop = useIsDesktop();
  /** Bumped when the demo is reset, to remount the page so it re-reads the (now real) scope. */
  const [resetCount, setResetCount] = useState(0);
  const menuButtonRef = useRef<HTMLButtonElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const mainRef = useRef<HTMLElement>(null);

  const compact = collapsed && isDesktop;
  const drawerOpen = mobileMenuOpen && !isDesktop;

  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);

  useEffect(() => {
    const onDemoChange = (event: Event) => {
      if (event instanceof CustomEvent && event.detail === "reset") setResetCount((value) => value + 1);
    };
    window.addEventListener(DEMO_CHANGE_EVENT, onDemoChange);
    return () => window.removeEventListener(DEMO_CHANGE_EVENT, onDemoChange);
  }, []);

  const handleSetLang = (l: Language) => {
    writePref(LANG_KEY, l);
  };

  const toggleCollapsed = () => {
    writePref(COLLAPSED_KEY, collapsed ? "0" : "1");
  };

  const closeDrawer = useCallback(() => {
    setMobileMenuOpen(false);
    menuButtonRef.current?.focus();
  }, []);

  /** Mobile drawer: lock body scroll, close on Escape, focus the close button. */
  useEffect(() => {
    if (!drawerOpen) return;
    const { body } = document;
    const previousOverflow = body.style.overflow;
    body.style.overflow = "hidden";
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") closeDrawer();
    };
    window.addEventListener("keydown", onKeyDown);
    closeButtonRef.current?.focus();
    return () => {
      body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [drawerOpen, closeDrawer]);

  /**
   * Only implemented sections can be opened (Req 1.4). A `path#anchor` target
   * opens the page and then scrolls to the element with that id.
   */
  const navigate = useCallback(
    (target: string) => {
      const [path, anchor] = target.split("#", 2);
      if (!IMPLEMENTED_PATHS.has(path)) return;
      onPageChange(path);
      if (!anchor) return;
      window.setTimeout(() => {
        const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
        document.getElementById(anchor)?.scrollIntoView({ behavior: reduced ? "auto" : "smooth", block: "start" });
      }, ANCHOR_SCROLL_DELAY_MS);
    },
    [onPageChange],
  );

  /** Sidebar selection; on mobile it also closes the drawer and moves focus to the content. */
  const selectFromMenu = (path: string) => {
    navigate(path);
    if (drawerOpen) {
      setMobileMenuOpen(false);
      mainRef.current?.focus({ preventScroll: true });
    }
  };

  const isAbout = currentPage === ABOUT_PATH;
  const current = NAV_ITEMS.find((item) => item.path === currentPage) ?? HOME_ITEM;
  const pageTitle = isAbout ? tAbout("about.title", lang) : lang === "es" ? current.labelEs : current.labelEn;
  const section = isAbout ? null : sectionOf(current.path);
  const eyebrow = section ? t(`nav.section.${section}`, lang) : t("layout.tagline", lang);
  const sidebarHidden = !isDesktop && !mobileMenuOpen;

  return (
    <LanguageContext.Provider value={{ lang, setLang: handleSetLang }}>
    <NavigationContext.Provider value={navigate}>
      {/* `data-collapsed` sets `--sidebar-w` (globals.css); the rail width and the
          content offset both read it, so they can never disagree. */}
      <div className="ev-shell flex min-h-screen font-sans" data-collapsed={collapsed ? "true" : "false"}>
        <a href="#ev-main" className="ev-skip">
          {t("layout.skipToContent", lang)}
        </a>

        {/* Mobile drawer overlay */}
        {drawerOpen && (
          <div
            aria-hidden="true"
            className="ev-overlay no-print fixed inset-0 z-[var(--z-overlay)] lg:hidden"
            onClick={closeDrawer}
          />
        )}

        {/* Sidebar: fixed rail on desktop (collapsible), drawer on mobile */}
        <aside
          id="ev-sidebar"
          inert={sidebarHidden}
          className={`
            ev-sidebar no-print fixed left-0 top-0 z-[var(--z-sidebar)] flex h-dvh flex-col overflow-hidden
            w-[min(18rem,86vw)] lg:w-[var(--sidebar-w)] ${collapsed ? "ev-sidebar--collapsed" : ""}
            ${mobileMenuOpen ? "translate-x-0" : "-translate-x-full"} lg:translate-x-0
          `}
          style={{ borderRight: "1px solid var(--ev-line)", boxShadow: drawerOpen ? "24px 0 60px rgba(0,0,0,0.55)" : undefined }}
        >
          <Glass
            className="pointer-events-none absolute inset-0"
            style={{ borderRadius: 0, border: "none" }}
            opacity={0.88}
            blur={18}
          >
            <span className="ev-sidebar__glow" />
          </Glass>

          <div className="relative flex h-full min-h-0 flex-col">
            {/* Brand */}
            <div className={`flex items-center gap-2 px-3 pb-4 pt-5 ${compact ? "justify-center" : ""}`}>
              <button
                type="button"
                onClick={() => selectFromMenu("/")}
                aria-label={t("nav.home", lang)}
                title={compact ? "ENERGIAVIVA AI" : undefined}
                className="ev-focusable flex min-w-0 flex-1 items-center gap-3 rounded-xl px-2 py-1.5 text-left"
                style={compact ? { flex: "0 0 auto" } : undefined}
              >
                <BrandMark size={36} />
                {!compact && (
                  <span className="min-w-0">
                    <span className="flex items-center">
                      <span className="ev-wordmark">ENERGIAVIVA</span>
                      <span className="ev-wordmark__ai">AI</span>
                    </span>
                    <span className="ev-tagline mt-1 block truncate">{t("layout.tagline", lang)}</span>
                  </span>
                )}
              </button>
              <div className="lg:hidden">
                <button
                  ref={closeButtonRef}
                  type="button"
                  onClick={closeDrawer}
                  aria-label={t("nav.closeMenu", lang)}
                  className="ev-icon-button ev-focusable"
                >
                  <Icon name="close" size={18} />
                </button>
              </div>
            </div>

            {/* Navigation */}
            <nav aria-label={t("nav.ariaLabel", lang)} className="ev-sidebar__scroll min-h-0 flex-1 overflow-y-auto px-3 pb-4">
              <ul>
                <li>
                  <NavButton
                    item={HOME_ITEM}
                    active={currentPage === HOME_ITEM.path}
                    compact={compact}
                    lang={lang}
                    onSelect={selectFromMenu}
                  />
                </li>
              </ul>
              {NAV_SECTIONS.map((group) => {
                const headingId = `ev-nav-section-${group.id}`;
                return (
                  <div key={group.id} role="group" aria-labelledby={headingId} className="mt-5">
                    {compact && <div aria-hidden="true" className="ev-nav-divider mb-3" />}
                    <p id={headingId} className={`ev-nav-section mb-1.5 px-3 ${compact ? "sr-only" : ""}`}>
                      {t(`nav.section.${group.id}`, lang)}
                    </p>
                    <ul className="space-y-1">
                      {group.items.map((item) => (
                        <li key={item.id}>
                          <NavButton
                            item={item}
                            active={currentPage === item.path}
                            compact={compact}
                            lang={lang}
                            onSelect={selectFromMenu}
                          />
                        </li>
                      ))}
                    </ul>
                  </div>
                );
              })}
            </nav>

            {/* Foot: settings and the desktop collapse toggle */}
            <div className="space-y-1 px-3 py-3" style={{ borderTop: "1px solid var(--ev-line)" }}>
              <NavButton
                item={SETTINGS_ITEM}
                active={currentPage === SETTINGS_ITEM.path}
                compact={compact}
                lang={lang}
                onSelect={selectFromMenu}
              />
              <div className="hidden lg:block">
                <button
                  type="button"
                  onClick={toggleCollapsed}
                  aria-expanded={!collapsed}
                  aria-controls="ev-sidebar"
                  title={compact ? t("nav.expand", lang) : undefined}
                  className="ev-nav-item"
                >
                  <span className="ev-nav-icon">
                    <Icon name={collapsed ? "chevron-right" : "chevron-left"} size={20} />
                  </span>
                  <span className={compact ? "sr-only" : "min-w-0 flex-1 truncate"}>
                    {t(collapsed ? "nav.expand" : "nav.collapse", lang)}
                  </span>
                </button>
              </div>
            </div>
          </div>
        </aside>

        {/* Main column */}
        <div className="ev-main-col flex min-w-0 flex-1 flex-col lg:pl-[var(--sidebar-w)] print:pl-0">
          {/* Top bar with a very subtle aurora behind it. `isolate` keeps the
              aurora's z-index and blend mode inside the header. */}
          <header
            className="ev-header no-print sticky top-0 isolate z-[var(--z-header)] overflow-hidden"
            style={{ backdropFilter: "blur(12px)", WebkitBackdropFilter: "blur(12px)" }}
          >
            <Aurora intensity={0.22} style={{ background: "rgba(6, 8, 9, 0.9)" }} />
            <div className="relative z-[var(--z-content)] flex min-h-16 items-center gap-2 px-3 py-2.5 sm:gap-3 sm:px-6 lg:px-8">
              <div className="no-print lg:hidden">
                <button
                  ref={menuButtonRef}
                  type="button"
                  onClick={() => setMobileMenuOpen(true)}
                  aria-label={t("nav.openMenu", lang)}
                  aria-expanded={drawerOpen}
                  aria-controls="ev-sidebar"
                  className="ev-icon-button ev-focusable"
                >
                  <Icon name="menu" size={20} />
                </button>
              </div>

              <div className="flex min-w-0 flex-1 items-center gap-3">
                <span className="hidden shrink-0 sm:inline-flex lg:hidden">
                  <BrandMark size={28} />
                </span>
                <div className="min-w-0">
                  <p className="ev-header__eyebrow truncate">{eyebrow}</p>
                  <p className="ev-header__title truncate">{pageTitle}</p>
                </div>
              </div>

              {/* Guided tour (demo mode only), backend status and language selector */}
              <div className="flex shrink-0 items-center gap-2">
                {demoMode && (
                  <button
                    type="button"
                    onClick={openGuidedTour}
                    aria-label={t("demo.tour.open", lang)}
                    title={t("demo.tour.open", lang)}
                    className="ev-focusable inline-flex h-[34px] items-center gap-1.5 rounded-[10px] px-2.5 text-xs font-semibold transition-colors hover:bg-emerald-500/20"
                    style={{
                      color: "#a7f3d0",
                      border: "1px solid rgba(16, 185, 129, 0.45)",
                      background: "rgba(16, 185, 129, 0.1)",
                    }}
                  >
                    <Icon name="sparkles" size={16} />
                    <span className="hidden md:inline">{t("demo.tour.open", lang)}</span>
                  </button>
                )}
                <ConnectionIndicator lang={lang} />
                <LanguageSwitch lang={lang} onChange={handleSetLang} />
              </div>
            </div>
          </header>

          {/* Permanent synthetic-data banner in demo mode (Req 16.4) */}
          {demoMode && (
            <div className="no-print contents">
              <DemoBanner lang={lang} />
            </div>
          )}

          {/* Page content; remounted after a demo reset so it re-reads storage */}
          <main id="ev-main" ref={mainRef} tabIndex={-1} className="relative min-w-0 flex-1 outline-none print:ml-0">
            {/* `relative` bounds any stray absolute layer of a page to the content
                column instead of the viewport. */}
            <div
              key={`${resetCount}:${currentPage}`}
              // In demo mode the extra bottom padding lets the last controls of a
              // page scroll clear of the guided-tour pill / panel docked at the bottom.
              className={`ev-page-enter relative mx-auto w-full min-w-0 max-w-[1680px] px-4 py-6 sm:px-6 lg:px-8 lg:py-8 ${
                demoMode ? "pb-24 lg:pb-24" : ""
              }`}
            >
              {children}
            </div>
          </main>

          {/* Global footer, in normal flow at the end of the content column */}
          <AppFooter
            lang={lang}
            navigate={navigate}
            brandMark={<BrandMark size={28} />}
            extraBottomSpace={demoMode}
          />
        </div>
      </div>
      {demoMode && (
        <div className="no-print contents">
          <GuidedTour lang={lang} navigate={navigate} currentPage={currentPage} />
        </div>
      )}
    </NavigationContext.Provider>
    </LanguageContext.Provider>
  );
}
