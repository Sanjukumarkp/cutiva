"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  House,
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

  const primaryItems = [
    { href: "/", label: "Home", icon: House },
    { href: "/batch", label: "Merge", icon: Layers },
    { href: "/teleprompter", label: "Record", icon: Mic },
  ];

  const mobileNavItems = [
    { href: "/", label: "Home", icon: House },
    { href: "/batch", label: "Merge", icon: Layers },
    { href: "/teleprompter", label: "Record", icon: Mic },
    { href: "/settings", label: "Settings", icon: Settings },
  ];

  const shortTier = planTier === "pro" ? "PRO" : planTier === "creator" ? "CR" : "FR";

  return (
    <div className={isEditor ? "shell-editor" : "shell-page"}>
      {/* Desktop left rail */}
      <aside className="side-rail" aria-label="Primary navigation">
        <Link href="/" className="rail-brand" id="rail-brand" aria-label="Cutiva Studio">
          <span className="studio-brand-mark">
            <Video size={17} strokeWidth={2.4} />
          </span>
          <span className="rail-tooltip">Cutiva</span>
        </Link>

        <div className="rail-divider" />

        <nav className="rail-nav" aria-label="Workspace">
          {primaryItems.map((item) => {
            const Icon = item.icon;
            const active =
              item.href === "/"
                ? pathname === "/" || isEditor
                : pathname.startsWith(item.href);
            return (
              <Link
                key={item.href}
                href={item.href}
                className={`rail-item${active ? " active" : ""}`}
                id={`nav-${item.label.toLowerCase()}`}
                aria-current={active ? "page" : undefined}
              >
                <Icon size={19} strokeWidth={active ? 2.2 : 1.9} />
                <span>{item.label}</span>
              </Link>
            );
          })}
        </nav>

        <div className="rail-bottom">
          <Link
            href="/settings"
            className={`rail-item${pathname.startsWith("/settings") ? " active" : ""}`}
            id="nav-settings"
            aria-current={pathname.startsWith("/settings") ? "page" : undefined}
          >
            <Settings size={19} strokeWidth={pathname.startsWith("/settings") ? 2.2 : 1.9} />
            <span>Settings</span>
          </Link>

          <Link
            href="/settings"
            className="rail-plan-badge"
            id="nav-plan-chip"
            aria-label={`Current plan: ${PLAN_LABELS_DESKTOP[planTier]}`}
          >
            <span>{shortTier}</span>
            <span className="rail-tooltip">{PLAN_LABELS_DESKTOP[planTier]}</span>
          </Link>
        </div>
      </aside>

      {/* Mobile Slim Top Header */}
      <header className="studio-nav mobile-only-nav">
        <Link href="/" className="studio-brand" id="nav-brand">
          <span className="studio-brand-mark">
            <Video size={14} strokeWidth={2.5} />
          </span>
          <span>Cutiva</span>
        </Link>

        <div className="studio-nav-right">
          <Link href="/settings" className="plan-chip" id="mobile-plan-chip">
            <Sparkles size={12} />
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
                aria-current={active ? "page" : undefined}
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
