"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Clapperboard,
  Layers,
  Mic,
  Settings,
  Sparkles,
  Video,
} from "lucide-react";
import { useEffect, useState } from "react";
import { PlanTier } from "@/lib/types";

const PLAN_LABELS: Record<PlanTier, string> = {
  free: "Free · 1080p",
  creator: "Creator · No WM",
  pro: "Pro · 4K UHD",
};

export function StudioShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const [planTier, setPlanTier] = useState<PlanTier>("pro");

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
    { href: "/batch", label: "Batch (10)", icon: Layers },
    { href: "/teleprompter", label: "Teleprompter", icon: Mic },
    { href: "/settings", label: "Integrations & Plan", icon: Settings },
  ];

  return (
    <div>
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
                ? pathname === "/" || pathname.startsWith("/editor")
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
            {PLAN_LABELS[planTier]}
          </Link>
        </div>
      </header>
      <main>{children}</main>
    </div>
  );
}
