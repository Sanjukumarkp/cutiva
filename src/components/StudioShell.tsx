"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Clapperboard,
  FolderKanban,
  Layers,
  Mic,
  Settings,
  Sparkles,
  Video,
} from "lucide-react";
import { useEffect, useState } from "react";
import { PlanTier } from "@/lib/types";

const PLAN_LABELS: Record<PlanTier, string> = {
  free: "Free",
  creator: "Creator",
  pro: "Pro",
};

const PLAN_LABELS_DESKTOP: Record<PlanTier, string> = {
  free: "Free · 1080p",
  creator: "Creator · No WM",
  pro: "Pro · 4K UHD",
};

export function StudioShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const [planTier, setPlanTier] = useState<PlanTier>("pro");
  const isEditor = pathname.startsWith("/editor");

  useEffect(() => {
    fetch("/api/settings")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d?.settings?.planTier) setPlanTier(d.settings.planTier);
      })
      .catch(() => {});
  }, [pathname]);

  const navItems = [
    { href: "/", label: "Studio", icon: Clapperboard },
    { href: "/batch", label: "Batch", icon: Layers },
    { href: "/teleprompter", label: "Record", icon: Mic },
    { href: "/settings", label: "Settings", icon: Settings },
  ];

  const mobileNavItems = [
    { href: "/", label: "Projects", icon: FolderKanban },
    { href: "/batch", label: "Batch", icon: Layers },
    { href: "/teleprompter", label: "Record", icon: Mic },
    { href: "/settings", label: "Settings", icon: Settings },
  ];

  return (
    <div className={isEditor ? "shell-editor" : "shell-page"}>
      <header className="studio-nav">
        <Link href="/" className="studio-brand" id="nav-brand">
          <span className="studio-brand-mark">
            <Video size={15} strokeWidth={2.5} />
          </span>
          <span>Cutiva</span>
        </Link>

        <nav className="studio-nav-links" aria-label="Main navigation">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active =
              item.href === "/"
                ? pathname === "/" || isEditor
                : pathname.startsWith(item.href);
            return (
              <Link
                key={item.href}
                href={item.href}
                className={`nav-link${active ? " active" : ""}`}
                id={`nav-${item.label.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`}
              >
                <Icon size={15} />
                <span>{item.label}</span>
              </Link>
            );
          })}
        </nav>

        <div className="studio-nav-right">
          <Link href="/settings" className="plan-chip" id="nav-plan-chip">
            <Sparkles size={12} />
            <span className="plan-label-desktop">{PLAN_LABELS_DESKTOP[planTier]}</span>
            <span className="plan-label-mobile">{PLAN_LABELS[planTier]}</span>
          </Link>
        </div>
      </header>

      <main className={isEditor ? "main-editor" : "main-with-mobile-nav"}>
        {children}
      </main>

      {!isEditor && (
        <nav className="mobile-global-nav" aria-label="Mobile navigation">
          {mobileNavItems.map((item) => {
            const Icon = item.icon;
            const active =
              item.href === "/"
                ? pathname === "/"
                : pathname.startsWith(item.href);
            return (
              <Link
                key={item.href}
                href={item.href}
                className={`mobile-global-tab${active ? " active" : ""}`}
                id={`mobile-nav-${item.label.toLowerCase()}`}
              >
                <Icon size={18} />
                <span>{item.label}</span>
              </Link>
            );
          })}
        </nav>
      )}
    </div>
  );
}
