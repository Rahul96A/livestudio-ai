"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { UserButton } from "@clerk/nextjs";
import {
  LayoutGrid,
  Sparkles,
  BookMarked,
  CreditCard,
  Settings,
  Shield,
  Zap,
  BarChart3,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { ThemeToggle } from "@/components/theme-toggle";
import { WorkspaceSwitcher } from "@/components/app/workspace-switcher";
import { trpc } from "@/lib/trpc";

const nav = [
  { href: "/dashboard", label: "Projects", icon: LayoutGrid },
  { href: "/templates", label: "Templates", icon: Sparkles },
  { href: "/prompts", label: "Prompt library", icon: BookMarked },
  { href: "/usage", label: "Usage", icon: BarChart3 },
  { href: "/settings/billing", label: "Billing", icon: CreditCard },
  { href: "/settings", label: "Settings", icon: Settings },
];

export function AppSidebar() {
  const pathname = usePathname();
  const me = trpc.user.me.useQuery();
  const isAdmin = me.data?.role === "ADMIN" || me.data?.role === "SUPERADMIN";

  return (
    <aside className="flex w-60 shrink-0 flex-col border-r border-border bg-sidebar">
      <div className="flex h-16 items-center gap-2 border-b border-border px-4">
        <Link href="/dashboard" className="flex items-center gap-2 font-semibold">
          <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-primary text-primary-foreground">
            <Zap className="h-4 w-4" />
          </span>
          LiveStudio
        </Link>
      </div>

      <div className="p-3">
        <WorkspaceSwitcher />
      </div>

      <nav className="flex-1 space-y-0.5 px-3">
        {nav.map((item) => {
          const active =
            item.href === "/dashboard"
              ? pathname === "/dashboard"
              : pathname.startsWith(item.href);
          return (
            <Link
              key={item.href}
              href={item.href}
              className={cn(
                "flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors",
                active
                  ? "bg-accent text-accent-foreground"
                  : "text-muted-foreground hover:bg-accent/60 hover:text-foreground",
              )}
            >
              <item.icon className="h-4 w-4" />
              {item.label}
            </Link>
          );
        })}
        {isAdmin && (
          <Link
            href="/admin"
            className={cn(
              "flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors",
              pathname.startsWith("/admin")
                ? "bg-accent text-accent-foreground"
                : "text-muted-foreground hover:bg-accent/60 hover:text-foreground",
            )}
          >
            <Shield className="h-4 w-4" />
            Admin
          </Link>
        )}
      </nav>

      <div className="flex items-center justify-between border-t border-border p-3">
        <UserButton
          appearance={{ elements: { avatarBox: "h-8 w-8" } }}
          afterSignOutUrl="/"
        />
        <ThemeToggle />
      </div>
    </aside>
  );
}
