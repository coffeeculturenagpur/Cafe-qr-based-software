"use client";

/**
 * Kitchen, waiter, admin: consistent top bar + content area on grid background.
 * Optional staffNav enables hamburger drawer with navigation and logout to /login. ok
 */
import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  Menu,
  X,
  LogOut,
  RefreshCw,
  History,
  LayoutDashboard,
  UtensilsCrossed,
  Sun,
  Moon,
  IndianRupee,
  Package,
  Printer,
  StickyNote,
} from "lucide-react";
import { clearToken } from "../lib/auth";
import { buildReceiptHtml, openPrintWindow } from "../lib/receiptHtml";
import { MobilePrintModal } from "./staff/MobilePrintModal";

export function StaffShell({
  title,
  titleIcon = null,
  subtitle,
  badge,
  actions,
  children,
  className = "",
  toolbarClassName = "",
  contentClassName = "",
  dense = false,
  wide = false,
  /** @type {{ variant: 'kitchen' | 'waiter' | 'admin' | 'super_admin' | 'history', onRefresh?: () => void, refreshLabel?: string, historyHref?: string, dashboardHref?: string, backLabel?: string, drawerContent?: any, onOpenPrinterSettings?: () => void, cafeInfo?: object | null } | null} */
  staffNav = null,
}) {
  const router = useRouter();
  const pathname = usePathname();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [printerModalOpen, setPrinterModalOpen] = useState(false);
  const [isDarkMode, setIsDarkMode] = useState(false);
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
    const storedTheme = localStorage.getItem("theme");
    const systemPrefersDark = window.matchMedia("(prefers-color-scheme: dark)").matches;
    const isDark = storedTheme === "dark" || (!storedTheme && systemPrefersDark);
    setIsDarkMode(isDark);
    if (isDark) {
      document.documentElement.classList.add("dark");
    } else {
      document.documentElement.classList.remove("dark");
    }
  }, []);

  const toggleDarkMode = () => {
    if (document.documentElement.classList.contains("dark")) {
      document.documentElement.classList.remove("dark");
      localStorage.setItem("theme", "light");
      setIsDarkMode(false);
    } else {
      document.documentElement.classList.add("dark");
      localStorage.setItem("theme", "dark");
      setIsDarkMode(true);
    }
  };

  useEffect(() => {
    if (!drawerOpen) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e) => {
      if (e.key === "Escape") setDrawerOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prev;
      window.removeEventListener("keydown", onKey);
    };
  }, [drawerOpen]);

  const logout = () => {
    clearToken();
    setDrawerOpen(false);
    router.replace("/login");
  };

  const navLinks = [];
  if (staffNav?.variant === "kitchen") {
    navLinks.push({ href: "/kitchen", label: "Chef dashboard", icon: LayoutDashboard });
    navLinks.push({ href: staffNav.historyHref || "/kitchen/history", label: "Order history", icon: History });
    navLinks.push({ href: "/kitchen/revenue", label: "Revenue", icon: IndianRupee });
    navLinks.push({ href: "/kitchen/stocks", label: "Stocks", icon: Package });
    navLinks.push({ href: "/kitchen/notes", label: "Notes", icon: StickyNote });
  } else if (staffNav?.variant === "waiter") {
    navLinks.push({ href: "/waiter", label: "Waiter dashboard", icon: LayoutDashboard });
    navLinks.push({ href: staffNav.historyHref || "/waiter/history", label: "Order history", icon: History });
  } else if (staffNav?.variant === "admin") {
    navLinks.push({ href: "/admin/menu", label: "Admin dashboard", icon: LayoutDashboard });
    navLinks.push({ href: "/admin/history", label: "Order history", icon: History });
    navLinks.push({ href: "/admin/menu#admin-overview", label: "Revenue overview", icon: LayoutDashboard });
    navLinks.push({ href: "/admin/menu#admin-cigarettes", label: "Cigarettes counter", icon: LayoutDashboard });
    navLinks.push({ href: "/admin/menu#admin-branding", label: "Branding & settings", icon: LayoutDashboard });
    navLinks.push({ href: "/admin/menu#admin-live-orders", label: "Live orders", icon: LayoutDashboard });
    navLinks.push({ href: "/admin/menu#admin-tables", label: "Table QR codes", icon: LayoutDashboard });
    navLinks.push({ href: "/admin/menu#admin-staff-create", label: "Staff accounts", icon: LayoutDashboard });
    navLinks.push({ href: "/admin/menu#admin-menu-editor", label: "Menu items", icon: UtensilsCrossed });
  } else if (staffNav?.variant === "super_admin") {
    navLinks.push({ href: "/super-admin", label: "Super admin", icon: LayoutDashboard });
    navLinks.push({ href: "/admin/menu", label: "Cafe admin (menu)", icon: UtensilsCrossed });
  } else if (staffNav?.variant === "history") {
    navLinks.push({
      href: staffNav.dashboardHref || "/",
      label: staffNav.backLabel || "Dashboard",
      icon: LayoutDashboard,
    });
  }

  const compactNavbar = !subtitle && !badge;

  return (
    <div className={`page-shell relative min-h-screen overflow-x-hidden ${className}`}>
      <div className="pointer-events-none fixed inset-0 bg-grid opacity-15" />
      <div className="pointer-events-none fixed -right-20 -top-24 h-64 w-64 rounded-full bg-amber-500/10 blur-3xl" />
      <div className="pointer-events-none fixed bottom-10 -left-24 h-72 w-72 rounded-full bg-amber-600/10 blur-3xl" />
      <div className={`relative mx-auto w-full ${wide ? "max-w-[1800px]" : "max-w-7xl"} px-3 py-3 sm:px-5 sm:py-4 lg:px-8 ${dense ? "py-3" : ""}`}>
        <header
          className={`border-b border-slate-200/80 ${
            compactNavbar
              ? "mb-4 flex flex-wrap items-center justify-between gap-2 pb-3"
              : "mb-4 flex flex-col gap-3 pb-4 sm:mb-6 sm:flex-row sm:items-end sm:justify-between"
          } ${toolbarClassName}`}
        >
          <div className={compactNavbar ? "min-w-0 flex items-center gap-2.5" : "min-w-0 flex-1"}>
            {badge ? <div className="mb-2">{badge}</div> : null}
            {title ? (
              <div className="flex items-center gap-2.5 min-w-0">
                {titleIcon ? <span className="shrink-0">{titleIcon}</span> : null}
                <h1 className="font-display truncate text-xl font-bold tracking-tight text-slate-900 sm:text-2xl lg:text-3xl">{title}</h1>
              </div>
            ) : null}
            {subtitle ? <p className="mt-1 text-sm text-slate-600">{subtitle}</p> : null}
          </div>
          <div
            className={
              compactNavbar
                ? "flex shrink-0 items-center justify-end gap-1.5 sm:gap-2"
                : "flex w-full shrink-0 flex-wrap items-center justify-between gap-2 sm:w-auto sm:justify-end sm:items-center"
            }
          >
            {actions ? <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">{actions}</div> : null}
            {!compactNavbar && (
              <button
                type="button"
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border border-slate-200/80 bg-white/90 text-slate-800 shadow-sm transition hover:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-orange-400/50 dark:border-slate-800 dark:bg-slate-900/90 dark:text-slate-200 dark:hover:bg-slate-800"
                onClick={toggleDarkMode}
                aria-label={isDarkMode ? "Switch to light theme" : "Switch to dark theme"}
              >
                {mounted && isDarkMode ? (
                  <Sun className="h-5 w-5 text-amber-500" />
                ) : (
                  <Moon className="h-5 w-5 text-slate-700 dark:text-slate-300" />
                )}
              </button>
            )}
            {staffNav ? (
              <button
                type="button"
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border border-slate-200/80 bg-white/90 text-slate-800 shadow-sm transition hover:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-orange-400/50 dark:border-slate-800 dark:bg-slate-900/90 dark:text-slate-200 dark:hover:bg-slate-800"
                onClick={() => setDrawerOpen(true)}
                aria-expanded={drawerOpen}
                aria-controls="staff-nav-drawer"
                aria-label="Open navigation menu"
              >
                <Menu className="h-5 w-5" />
              </button>
            ) : null}
          </div>
        </header>
        <main className={contentClassName}>{children}</main>
      </div>

      {drawerOpen && staffNav ? (
        <div className="fixed inset-0 z-[100] flex justify-end">
          <button
            type="button"
            className="absolute inset-0 bg-slate-900/50 backdrop-blur-[2px]"
            aria-label="Close menu"
            onClick={() => setDrawerOpen(false)}
          />
          <aside
            id="staff-nav-drawer"
            className="relative flex h-full w-full max-w-sm flex-col border-l border-slate-200/80 bg-white dark:bg-slate-900 dark:border-slate-800 shadow-[-12px_0_40px_-8px_rgba(15,23,42,0.18)] dark:shadow-black/50"
            role="dialog"
            aria-modal="true"
            aria-label="Staff navigation"
          >
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 px-5 py-4">
              <span className="font-display text-lg font-bold text-slate-900 dark:text-slate-100">Menu</span>
              <div className="flex items-center gap-1.5">
                {compactNavbar ? (
                  <button
                    type="button"
                    className="flex h-10 w-10 items-center justify-center rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                    onClick={toggleDarkMode}
                    aria-label={isDarkMode ? "Switch to light theme" : "Switch to dark theme"}
                    title={isDarkMode ? "Light mode" : "Dark mode"}
                  >
                    {mounted && isDarkMode ? (
                      <Sun className="h-5 w-5 text-amber-500" />
                    ) : (
                      <Moon className="h-5 w-5" />
                    )}
                  </button>
                ) : null}
                <button
                  type="button"
                  className="flex h-10 w-10 items-center justify-center rounded-lg text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-850"
                  onClick={() => setDrawerOpen(false)}
                  aria-label="Close"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>
            </div>
            <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-4">
              <ul className="space-y-1">
                {navLinks.map(({ href, label, icon: Icon }) => {
                  const active =
                    pathname === href ||
                    (href === "/kitchen/stocks" && pathname === "/kitchen/cigarettes");
                  return (
                    <li key={href + label}>
                      <Link
                        href={href}
                        onClick={() => setDrawerOpen(false)}
                        className={`flex items-center gap-3 rounded-lg px-3 py-3 text-sm font-semibold transition ${
                          active
                            ? "bg-orange-50 text-orange-700 dark:bg-orange-950/40 dark:text-orange-300"
                            : "text-slate-800 dark:text-slate-200 hover:bg-orange-50 dark:hover:bg-orange-950/20"
                        }`}
                      >
                        <Icon className="h-4 w-4 shrink-0 text-orange-600 dark:text-orange-400" />
                        {label}
                      </Link>
                    </li>
                  );
                })}
                {staffNav.variant === "kitchen" ? (
                  <li>
                    <button
                      type="button"
                      onClick={() => {
                        setDrawerOpen(false);
                        if (staffNav.onOpenPrinterSettings) {
                          staffNav.onOpenPrinterSettings();
                        } else {
                          setPrinterModalOpen(true);
                        }
                      }}
                      className="flex w-full items-center gap-3 rounded-lg px-3 py-3 text-left text-sm font-semibold text-slate-800 transition hover:bg-orange-50 dark:text-slate-200 dark:hover:bg-orange-950/20"
                    >
                      <Printer className="h-4 w-4 shrink-0 text-orange-600 dark:text-orange-400" />
                      Printer setting
                    </button>
                  </li>
                ) : null}
              </ul>
              {typeof staffNav.drawerContent === "function"
                ? staffNav.drawerContent({ closeDrawer: () => setDrawerOpen(false) })
                : staffNav.drawerContent || null}
            </nav>
            <div className="border-t-2 border-slate-300/90 dark:border-slate-700">
              {staffNav.onRefresh ? (
                <button
                  type="button"
                  onClick={() => {
                    staffNav.onRefresh();
                    setDrawerOpen(false);
                  }}
                  className="flex w-full items-center gap-3 px-5 py-3.5 text-sm font-semibold text-slate-700 transition hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800"
                >
                  <RefreshCw className="h-4 w-4 shrink-0" />
                  <span>{staffNav.refreshLabel || "Refresh"}</span>
                </button>
              ) : null}
              <button
                type="button"
                onClick={logout}
                className={`flex w-full items-center gap-3 px-5 py-3.5 text-sm font-semibold text-red-600 transition hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-950/30 ${
                  staffNav.onRefresh ? "border-t border-slate-200 dark:border-slate-800" : ""
                }`}
              >
                <LogOut className="h-4 w-4 shrink-0 text-red-600 dark:text-red-400" />
                <span>Log out</span>
              </button>
            </div>
          </aside>
        </div>
      ) : null}

      <MobilePrintModal
        isOpen={printerModalOpen}
        onClose={() => setPrinterModalOpen(false)}
        cafeInfo={staffNav?.cafeInfo || null}
        onDirectPrintBrowser={(order, billType) => {
          const html = buildReceiptHtml(order, staffNav?.cafeInfo || null, {
            title: billType === "chef" ? "Kitchen Ticket (KOT)" : "Test Bill",
            tag: billType === "chef" ? "Kitchen Copy" : "Test Copy",
          });
          openPrintWindow(html);
        }}
      />
    </div>
  );
}
