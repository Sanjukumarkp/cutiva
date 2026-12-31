"use client";

import { Check, Cloud, Cpu, HardDrive, Layers, Sparkles } from "lucide-react";
import { useEffect, useState } from "react";
import { PlanEntitlements, PlanTier } from "@/lib/types";

interface AdapterInfo {
  ffmpeg: boolean;
  stt: { active: string; mode: "cloud" | "local" };
  llm: { active: string; mode: "cloud" | "local" };
  storage: { active: string; mode: "cloud" | "local" };
  queue: { active: string; mode: "cloud" | "local" };
  envStatus: Record<string, boolean>;
}

export function SettingsView() {
  const [planTier, setPlanTier] = useState<PlanTier>("pro");
  const [plans, setPlans] = useState<PlanEntitlements[]>([]);
  const [adapters, setAdapters] = useState<AdapterInfo | null>(null);
  const [saving, setSaving] = useState(false);

  const load = async () => {
    const res = await fetch("/api/settings");
    if (res.ok) {
      const data = await res.json();
      setPlanTier(data.settings.planTier);
      setPlans(data.plans);
      setAdapters(data.adapters);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const switchPlan = async (tier: PlanTier) => {
    setSaving(true);
    try {
      const res = await fetch("/api/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ planTier: tier }),
      });
      if (res.ok) setPlanTier(tier);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="page-container" style={{ display: "flex", flexDirection: "column", gap: 28 }}>
      <div>
        <h1 className="hub-title">Integrations &amp; Plan</h1>
        <p className="hub-subtitle">
          Every external AI and cloud tool plugs in behind swappable environment
          variables. Switch your preview plan tier below to test watermark-free,
          4K export, and 10-video batch gating.
        </p>
      </div>

      <section>
        <div className="section-bar">
          <h2>Connected Tools &amp; Adapters</h2>
        </div>
        {adapters && (
          <div className="two-col">
            <div className="panel-card">
              <div className="table-list">
                <div className="list-row">
                  <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                    <Cpu size={16} color="var(--amber)" />
                    <div>
                      <div style={{ fontWeight: 600, fontSize: 13 }}>Media Engine</div>
                      <div style={{ fontSize: 12, color: "var(--text-muted)" }}>
                        FFmpeg + ffprobe + libass captions
                      </div>
                    </div>
                  </div>
                  <span className="badge badge-emerald">Connected</span>
                </div>

                <div className="list-row">
                  <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                    <Sparkles size={16} color="var(--amber)" />
                    <div>
                      <div style={{ fontWeight: 600, fontSize: 13 }}>Speech-to-Text</div>
                      <div style={{ fontSize: 12, color: "var(--text-muted)" }}>
                        {adapters.stt.active}
                      </div>
                    </div>
                  </div>
                  <span className={`badge ${adapters.stt.mode === "cloud" ? "badge-emerald" : "badge-neutral"}`}>
                    {adapters.stt.mode === "cloud" ? "Cloud API" : "Local Fallback"}
                  </span>
                </div>

                <div className="list-row">
                  <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                    <Cloud size={16} color="var(--amber)" />
                    <div>
                      <div style={{ fontWeight: 600, fontSize: 13 }}>AI Edit Agent LLM</div>
                      <div style={{ fontSize: 12, color: "var(--text-muted)" }}>
                        {adapters.llm.active}
                      </div>
                    </div>
                  </div>
                  <span className={`badge ${adapters.llm.mode === "cloud" ? "badge-emerald" : "badge-neutral"}`}>
                    {adapters.llm.mode === "cloud" ? "Cloud API" : "Local Fallback"}
                  </span>
                </div>

                <div className="list-row">
                  <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                    <HardDrive size={16} color="var(--amber)" />
                    <div>
                      <div style={{ fontWeight: 600, fontSize: 13 }}>Storage</div>
                      <div style={{ fontSize: 12, color: "var(--text-muted)" }}>
                        {adapters.storage.active}
                      </div>
                    </div>
                  </div>
                  <span className={`badge ${adapters.storage.mode === "cloud" ? "badge-emerald" : "badge-neutral"}`}>
                    {adapters.storage.mode === "cloud" ? "Cloud R2" : "Local Disk"}
                  </span>
                </div>

                <div className="list-row">
                  <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                    <Layers size={16} color="var(--amber)" />
                    <div>
                      <div style={{ fontWeight: 600, fontSize: 13 }}>Batch Queue</div>
                      <div style={{ fontSize: 12, color: "var(--text-muted)" }}>
                        {adapters.queue.active}
                      </div>
                    </div>
                  </div>
                  <span className="badge badge-neutral">
                    {adapters.queue.mode === "cloud" ? "Redis" : "In-Process"}
                  </span>
                </div>
              </div>
            </div>

            <div className="panel-card">
              <h3 style={{ fontSize: 14, fontWeight: 600 }}>
                Upgrade with Cloud API Keys
              </h3>
              <p style={{ fontSize: 12.5, color: "var(--text-secondary)", lineHeight: 1.5 }}>
                Copy <code style={{ fontFamily: "var(--font-mono)", color: "var(--amber)" }}>.env.example</code>{" "}
                to <code style={{ fontFamily: "var(--font-mono)", color: "var(--amber)" }}>.env.local</code>{" "}
                and add any keys below to switch seamlessly from local adapters to cloud APIs:
              </p>
              <div className="table-list">
                {Object.entries(adapters.envStatus).map(([key, isSet]) => (
                  <div key={key} className="list-row">
                    <code style={{ fontFamily: "var(--font-mono)", fontSize: 12 }}>
                      {key}
                    </code>
                    <span className={`badge ${isSet ? "badge-emerald" : "badge-neutral"}`}>
                      {isSet ? "Configured" : "Optional"}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
      </section>

      <section>
        <div className="section-bar">
          <h2>Plan Tier Simulator (Entitlement Testing)</h2>
          <span style={{ fontSize: 12, color: "var(--text-muted)" }}>
            Enforced server-side during export &amp; batch submission
          </span>
        </div>
        <div className="plan-grid">
          {plans.map((p) => {
            const active = p.tier === planTier;
            return (
              <div key={p.tier} className={`plan-card${active ? " active" : ""}`}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                  <h3 style={{ fontSize: 16, fontWeight: 700 }}>{p.name}</h3>
                  {active && <span className="badge badge-amber">Active</span>}
                </div>
                <div className="plan-price">{p.priceLabel}</div>
                <ul className="plan-features">
                  {p.features.map((f) => (
                    <li key={f}>
                      <Check size={14} color="var(--emerald)" />
                      <span>{f}</span>
                    </li>
                  ))}
                </ul>
                <button
                  type="button"
                  className={`btn ${active ? "btn-secondary" : "btn-primary"}`}
                  style={{ marginTop: "auto" }}
                  disabled={active || saving}
                  onClick={() => void switchPlan(p.tier)}
                >
                  {active ? "Current Plan" : `Switch to ${p.name}`}
                </button>
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}
