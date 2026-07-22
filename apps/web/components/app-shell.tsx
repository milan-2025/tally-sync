"use client";

import { useEffect, useState, Suspense } from "react";
import Link from "next/link";
import { TopLoader } from "@/components/top-loader";
import { usePathname, useSearchParams } from "next/navigation";
import { signOut } from "next-auth/react";
import {
  LayoutDashboard,
  BookOpen,
  Wallet,
  PlugZap,
  TrendingUp,
  Menu,
  LogOut,
  FilePlus2,
  Users,
  ShoppingCart,
  Tag,
  ScrollText,
  Shield,
  PanelLeft,
  PanelLeftClose,
  ReceiptText,
  BarChart3,
  Database,
  Building2,
  ClipboardList,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { can, type Capability } from "@/lib/permissions";
import { Button } from "@/components/ui/button";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import {
  CompanySwitcher,
  type SwitcherCompany,
} from "@/components/company-switcher";
import { DateRangeFilter } from "@/components/date-range-filter";
import {
  Sheet,
  SheetContent,
  SheetTrigger,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu";

const NAV: { href: string; label: string; icon: typeof Wallet; cap: Capability }[] = [
  { href: "/dashboard", label: "Overview", icon: LayoutDashboard, cap: "view" },
  { href: "/vouchers", label: "Vouchers", icon: FilePlus2, cap: "post" },
  { href: "/purchase", label: "Purchase", icon: ShoppingCart, cap: "post" },
  { href: "/sales", label: "Sales", icon: Tag, cap: "post" },
  { href: "/orders", label: "Sales Orders", icon: ClipboardList, cap: "view" },
  { href: "/expenses", label: "Expenses", icon: ReceiptText, cap: "post" },
  { href: "/masters", label: "Masters", icon: Users, cap: "post" },
  { href: "/ledgers", label: "Ledgers", icon: BookOpen, cap: "view" },
  { href: "/outstandings", label: "Outstandings", icon: Wallet, cap: "view" },
  { href: "/banking", label: "Banking & BRS", icon: Building2, cap: "post" },
  { href: "/reports", label: "Reports", icon: BarChart3, cap: "view" },
  { href: "/import", label: "Import Data", icon: Database, cap: "post" },
  { href: "/backup", label: "Backup", icon: Database, cap: "manage" },
  { href: "/connectors", label: "Connectors", icon: PlugZap, cap: "manage" },
  { href: "/audit", label: "Audit log", icon: ScrollText, cap: "manage" },
  { href: "/team", label: "Team", icon: Shield, cap: "admin" },
];

/**
 * Pages driven by the global date filter. Everything else (Team, Audit, Connectors,
 * Backup, Masters, data entry) is not time-scoped, so the control is hidden there and
 * the range isn't appended to their nav links.
 */
const DATE_FILTERED_PREFIXES = ["/dashboard", "/reports", "/ledgers", "/outstandings"];

const SHOWS_DATE_FILTER = (path: string) =>
  DATE_FILTERED_PREFIXES.some((p) => path === p || path.startsWith(p + "/"));

function Logo({ compact }: { compact?: boolean }) {
  return (
    <Link
      href="/dashboard"
      className="flex items-center gap-2 font-semibold"
      title="Tally Sync"
    >
      <div className="grid size-8 shrink-0 place-items-center rounded-lg bg-primary text-primary-foreground">
        <TrendingUp className="size-4.5" />
      </div>
      {!compact && <span>Tally Sync</span>}
    </Link>
  );
}

function NavLinks({
  role,
  collapsed,
  onNavigate,
}: {
  role: string;
  collapsed?: boolean;
  onNavigate?: () => void;
}) {
  const pathname = usePathname();
  const searchParams = useSearchParams();

  // Carry the global date filter across navigation. Without this the sidebar's bare
  // hrefs drop ?from/?to on every click and the filter wouldn't actually be global.
  const range = new URLSearchParams();
  const from = searchParams.get("from");
  const to = searchParams.get("to");
  if (from) range.set("from", from);
  if (to) range.set("to", to);
  const rangeQs = range.toString();

  return (
    <nav className="flex flex-col gap-1">
      {NAV.filter((item) => can(role, item.cap)).map((item) => {
        const active =
          pathname === item.href || pathname.startsWith(item.href + "/");
        const Icon = item.icon;
        // Only data pages care about the range; don't litter the others.
        const href =
          rangeQs && SHOWS_DATE_FILTER(item.href)
            ? `${item.href}?${rangeQs}`
            : item.href;
        return (
          <Link
            key={item.href}
            href={href}
            onClick={() => onNavigate?.()}
            title={collapsed ? item.label : undefined}
            className={cn(
              "flex items-center rounded-lg text-sm font-medium transition-colors",
              collapsed ? "justify-center p-2.5" : "gap-3 px-3 py-2",
              active
                ? "bg-primary/10 text-primary"
                : "text-muted-foreground hover:bg-accent hover:text-foreground"
            )}
          >
            <Icon className="size-4.5 shrink-0" />
            {!collapsed && <span className="flex-1 truncate">{item.label}</span>}
          </Link>
        );
      })}
    </nav>
  );
}

function UserMenu({
  name,
  email,
  collapsed,
}: {
  name: string;
  email: string;
  collapsed?: boolean;
}) {
  const initials = name
    .split(" ")
    .map((s) => s[0])
    .slice(0, 2)
    .join("")
    .toUpperCase();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          title={collapsed ? `${name} · ${email}` : undefined}
          className={cn(
            "flex w-full items-center rounded-lg py-2 text-left transition-colors hover:bg-accent",
            collapsed ? "justify-center px-0" : "gap-3 px-2"
          )}
        >
          <Avatar>
            <AvatarFallback>{initials || "U"}</AvatarFallback>
          </Avatar>
          {!collapsed && (
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm font-medium">{name}</div>
              <div className="truncate text-xs text-muted-foreground">{email}</div>
            </div>
          )}
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56">
        <DropdownMenuLabel className="truncate">{email}</DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem
          onClick={() => signOut({ callbackUrl: "/login" })}
          className="text-destructive focus:text-destructive"
        >
          <LogOut className="size-4" />
          Sign out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function AppShell({
  user,
  role,
  companies,
  children,
}: {
  user: { name: string; email: string };
  role: string;
  companies: SwitcherCompany[];
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const pathname = usePathname();
  const showDateFilter = SHOWS_DATE_FILTER(pathname);

  // Restore + persist the collapsed preference (client-only).
  useEffect(() => {
    setCollapsed(localStorage.getItem("sidebar-collapsed") === "1");
  }, []);
  const toggleCollapsed = () =>
    setCollapsed((c) => {
      localStorage.setItem("sidebar-collapsed", c ? "0" : "1");
      return !c;
    });

  return (
    <div
      className={cn(
        "min-h-dvh lg:grid",
        collapsed ? "lg:grid-cols-[4.25rem_1fr]" : "lg:grid-cols-[16rem_1fr]"
      )}
    >
      <Suspense fallback={null}>
        <TopLoader />
      </Suspense>

      {/* Desktop sidebar — fixed height, only the nav scrolls. */}
      <aside
        className={cn(
          "sticky top-0 hidden h-dvh flex-col border-r bg-card lg:flex",
          collapsed ? "px-2 py-4" : "p-4"
        )}
      >
        <div
          className={cn(
            "flex items-center",
            collapsed ? "flex-col gap-2" : "justify-between px-1"
          )}
        >
          <Logo compact={collapsed} />
          <Button
            variant="ghost"
            size="icon"
            onClick={toggleCollapsed}
            aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          >
            {collapsed ? (
              <PanelLeft className="size-4" />
            ) : (
              <PanelLeftClose className="size-4" />
            )}
          </Button>
        </div>

        {!collapsed && (
          <div className="mt-4 px-1">
            <CompanySwitcher companies={companies} />
          </div>
        )}

        <div className="mt-4 min-h-0 flex-1 overflow-y-auto">
          <NavLinks role={role} collapsed={collapsed} />
        </div>

        <div className="mt-2 border-t pt-3">
          <UserMenu name={user.name} email={user.email} collapsed={collapsed} />
        </div>
      </aside>

      {/* Mobile top bar */}
      <div className="flex min-w-0 flex-col">
        <header className="sticky top-0 z-40 flex h-14 items-center gap-3 border-b bg-background/80 px-4 backdrop-blur lg:hidden">
          <Sheet open={open} onOpenChange={setOpen}>
            <SheetTrigger asChild>
              <Button variant="ghost" size="icon" aria-label="Open menu">
                <Menu className="size-5" />
              </Button>
            </SheetTrigger>
            <SheetContent side="left" className="flex w-72 flex-col p-0">
              <SheetHeader className="border-b">
                <SheetTitle asChild>
                  <div>
                    <Logo />
                  </div>
                </SheetTitle>
              </SheetHeader>
              <div className="px-3 pt-3">
                <CompanySwitcher
                  companies={companies}
                  onNavigate={() => setOpen(false)}
                />
              </div>
              <div className="mt-3 min-h-0 flex-1 overflow-y-auto px-3">
                <NavLinks role={role} onNavigate={() => setOpen(false)} />
              </div>
              <div className="border-t p-3">
                <UserMenu name={user.name} email={user.email} />
              </div>
            </SheetContent>
          </Sheet>
          <div className="flex-1">
            <Logo />
          </div>
        </header>

        <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6 sm:px-6 lg:px-8 lg:py-8">
          {/* The global date filter — one control drives the dashboard and every
              report. Only shown on time-scoped pages (see DATE_FILTERED_PREFIXES). */}
          {showDateFilter && (
            <div className="mb-5 flex flex-wrap items-center justify-end gap-2 border-b pb-4">
              <Suspense fallback={null}>
                <DateRangeFilter />
              </Suspense>
            </div>
          )}
          {children}
        </main>
      </div>
    </div>
  );
}
