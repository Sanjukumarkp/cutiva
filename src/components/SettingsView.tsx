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
    <div className="page-container settings-page">
      <div className="hub-header compact-header">
        <div className="min-w-0">
          <h1 className="hub-title">Settings</h1>
          <p className="hub-subtitle">
            Cloud adapters, API status, and export plan limits.
          </p>
        </div>
      </div>

      <section>
        <div className="section-bar">
          <h2>Connected Engines</h2>
        </div>
        {adapters && (
          <div className="two-col">
            <div className="panel-card">
              <div className="table-list">
                <div className="list-row">
                  <div className="row-lead min-w-0">
                    <span className="engine-icon"><Cpu size={15} /></span>
                    <div className="min-w-0">
                      <div className="row-title">Media Engine</div>
                      <div className="row-meta">FFmpeg + ffprobe + libass</div>
                    </div>
                  </div>
                  <span className="badge badge-emerald">
                    <span className="status-dot live" /> Ready
                  </span>
                </div>

                <div className="list-row">
                  <div className="row-lead min-w-0">
                    <span className="engine-icon"><Sparkles size={15} /></span>
                    <div className="min-w-0">
                      <div className="row-title">Speech-to-Text</div>
                      <div className="row-meta">{adapters.stt.active}</div>
                    </div>
                  </div>
                  <span className={`badge ${adapters.stt.mode === "cloud" ? "badge-emerald" : "badge-neutral"}`}>
                    <span className={`status-dot${adapters.stt.mode === "cloud" ? " live" : ""}`} />
                    {adapters.stt.mode === "cloud" ? "Cloud" : "Local"}
                  </span>
                </div>

                <div className="list-row">
                  <div className="row-lead min-w-0">
                    <span className="engine-icon"><Cloud size={15} /></span>
                    <div className="min-w-0">
                      <div className="row-title">AI Edit Agent</div>
                      <div className="row-meta">{adapters.llm.active}</div>
                    </div>
                  </div>
                  <span className={`badge ${adapters.llm.mode === "cloud" ? "badge-emerald" : "badge-neutral"}`}>
                    <span className={`status-dot${adapters.llm.mode === "cloud" ? " live" : ""}`} />
                    {adapters.llm.mode === "cloud" ? "Cloud" : "Local"}
                  </span>
                </div>

                <div className="list-row">
                  <div className="row-lead min-w-0">
                    <span className="engine-icon"><HardDrive size={15} /></span>
                    <div className="min-w-0">
                      <div className="row-title">Storage</div>
                      <div className="row-meta">{adapters.storage.active}</div>
                    </div>
                  </div>
                  <span className={`badge ${adapters.storage.mode === "cloud" ? "badge-emerald" : "badge-neutral"}`}>
                    <span className={`status-dot${adapters.storage.mode === "cloud" ? " live" : ""}`} />
                    {adapters.storage.mode === "cloud" ? "Cloud R2" : "Local"}
                  </span>
                </div>

                <div className="list-row">
                  <div className="row-lead min-w-0">
                    <span className="engine-icon"><Layers size={15} /></span>
                    <div className="min-w-0">
                      <div className="row-title">Batch Queue</div>
                      <div className="row-meta">{adapters.queue.active}</div>
                    </div>
                  </div>
                  <span className="badge badge-neutral">
                    {adapters.queue.mode === "cloud" ? "Redis" : "In-Process"}
                  </span>
                </div>
              </div>
            </div>

            <div className="panel-card">
              <div className="batch-card-head">
                <span className="batch-card-label">Environment Keys</span>
                <span className="badge badge-neutral">Server</span>
              </div>
              <div className="table-list">
                {Object.entries(adapters.envStatus).map(([key, isSet]) => (
                  <div key={key} className="list-row env-row">
                    <code className="env-key-code">{key}</code>
                    <span className={`badge ${isSet ? "badge-emerald" : "badge-neutral"}`}>
                      {isSet ? "Active" : "Optional"}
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
          <h2>Plan Tier</h2>
          <span className="row-meta">
            Controls watermark, 4K export &amp; batch limits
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
                  className={`btn ${active ? "btn-secondary" : "btn-primary"} touch-btn`}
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
