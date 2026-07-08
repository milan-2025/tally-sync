"use client";

import { useState, Suspense } from "react";
import Link from "next/link";
import { TopLoader } from "@/components/top-loader";
import { usePathname } from "next/navigation";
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
} from "lucide-react";
import { cn } from "@/lib/utils";
import { can, type Capability } from "@/lib/permissions";
import { Button } from "@/components/ui/button";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import {
  CompanySwitcher,
  type SwitcherCompany,
} from "@/components/company-switcher";
import {
  Sheet,
  SheetContent,
  SheetTrigger,
  SheetHeader,
  SheetTitle,
  SheetClose,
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
  { href: "/masters", label: "Masters", icon: Users, cap: "post" },
  { href: "/ledgers", label: "Ledgers", icon: BookOpen, cap: "view" },
  { href: "/outstandings", label: "Outstandings", icon: Wallet, cap: "view" },
  { href: "/connectors", label: "Connectors", icon: PlugZap, cap: "manage" },
  { href: "/audit", label: "Audit log", icon: ScrollText, cap: "manage" },
  { href: "/team", label: "Team", icon: Shield, cap: "admin" },
];

function Logo() {
  return (
    <Link href="/dashboard" className="flex items-center gap-2 font-semibold">
      <div className="grid size-8 place-items-center rounded-lg bg-primary text-primary-foreground">
        <TrendingUp className="size-4.5" />
      </div>
      <span>Tally Sync</span>
    </Link>
  );
}

function NavLinks({
  role,
  onNavigate,
}: {
  role: string;
  onNavigate?: () => void;
}) {
  const pathname = usePathname();
  return (
    <nav className="flex flex-col gap-1">
      {NAV.filter((item) => can(role, item.cap)).map((item) => {
        const active =
          pathname === item.href || pathname.startsWith(item.href + "/");
        const Icon = item.icon;
        return (
          <Link
            key={item.href}
            href={item.href}
            onClick={() => onNavigate?.()}
            className={cn(
              "flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors",
              active
                ? "bg-primary/10 text-primary"
                : "text-muted-foreground hover:bg-accent hover:text-foreground"
            )}
          >
            <Icon className="size-4.5 shrink-0" />
            <span className="flex-1">{item.label}</span>
          </Link>
        );
      })}
    </nav>
  );
}

function UserMenu({ name, email }: { name: string; email: string }) {
  const initials = name
    .split(" ")
    .map((s) => s[0])
    .slice(0, 2)
    .join("")
    .toUpperCase();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button className="flex w-full items-center gap-3 rounded-lg px-2 py-2 text-left transition-colors hover:bg-accent">
          <Avatar>
            <AvatarFallback>{initials || "U"}</AvatarFallback>
          </Avatar>
          <div className="min-w-0 flex-1">
            <div className="truncate text-sm font-medium">{name}</div>
            <div className="truncate text-xs text-muted-foreground">{email}</div>
          </div>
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

  return (
    <div className="min-h-dvh lg:grid lg:grid-cols-[16rem_1fr]">
      <Suspense fallback={null}>
        <TopLoader />
      </Suspense>
      {/* Desktop sidebar */}
      <aside className="sticky top-0 hidden h-dvh flex-col border-r bg-card p-4 lg:flex">
        <div className="px-2 py-2">
          <Logo />
        </div>
        <div className="mt-4 px-1">
          <CompanySwitcher companies={companies} />
        </div>
        <div className="mt-4 flex-1">
          <NavLinks role={role} />
        </div>
        <div className="border-t pt-3">
          <UserMenu name={user.name} email={user.email} />
        </div>
      </aside>

      {/* Mobile top bar */}
      <div className="flex flex-col">
        <header className="sticky top-0 z-40 flex h-14 items-center gap-3 border-b bg-background/80 px-4 backdrop-blur lg:hidden">
          <Sheet open={open} onOpenChange={setOpen}>
            <SheetTrigger asChild>
              <Button variant="ghost" size="icon" aria-label="Open menu">
                <Menu className="size-5" />
              </Button>
            </SheetTrigger>
            <SheetContent side="left" className="w-72 p-0">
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
              <div className="mt-3 flex-1 px-3">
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
          {children}
        </main>
      </div>
    </div>
  );
}
