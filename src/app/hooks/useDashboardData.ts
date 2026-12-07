"use client";

import { useState, useEffect } from "react";
export interface DashboardStats {
  memoryPackets: string;
  /** Packets waiting for the embedder (shared memory_stats.backlog, the same number the console action uses), or null. */
  waitingToSearch: string | null;
  syncStatus: string;
  bufferQueue: string;
  uplink: string;
}

export interface DashboardData {
  stats: DashboardStats;
  loading: boolean;
  error: string | null;
}

const DEFAULTS: DashboardData = {
  stats: {
    memoryPackets: "—",
    waitingToSearch: null,
    syncStatus: "Unknown",
    bufferQueue: "—",
    uplink: "—",
  },
  loading: true,
  error: null,
};

export function useDashboardData(): DashboardData {
  const [data, setData] = useState<DashboardData>(DEFAULTS);

  useEffect(() => {
    let cancelled = false;

    async function fetchData() {
      try {
        // Fetch from existing admin health endpoints
        const [memRes, sysRes, blobRes] = await Promise.allSettled([
          fetch("/api/memory/stats"),
          fetch("/api/health/system"),
          fetch("/api/blob/stats"),
        ]);

        if (cancelled) return;

        let memoryPackets = DEFAULTS.stats.memoryPackets;
        let waitingToSearch: string | null = DEFAULTS.stats.waitingToSearch;
        let syncStatus = DEFAULTS.stats.syncStatus;
        let bufferQueue = DEFAULTS.stats.bufferQueue;
        let uplink = DEFAULTS.stats.uplink;

        if (memRes.status === "fulfilled" && memRes.value.ok) {
          const memJson = await memRes.value.json();
          // memory_stats is the shared source (same numbers as /memory and admin); total_packets is the older field.
          const shared = memJson.memory_stats;
          const total = typeof shared?.total === "number" ? shared.total : memJson.total_packets;
          if (typeof total === "number") memoryPackets = total.toLocaleString();
          if (typeof shared?.backlog === "number") waitingToSearch = shared.backlog.toLocaleString();
        }

        if (sysRes.status === "fulfilled" && sysRes.value.ok) {
          const sysJson = await sysRes.value.json();
          syncStatus = sysJson.status || DEFAULTS.stats.syncStatus;
          const stability = sysJson.metrics?.logic_stability_pct;
          uplink =
            stability != null
              ? `${stability}%`
              : sysJson.core_integrity === "PASSED"
                ? "100%"
                : DEFAULTS.stats.uplink;
        }

        // Signed-out (401) or failed responses leave the placeholder; the console shows "Signed out" separately.
        if (blobRes.status === "fulfilled" && blobRes.value.ok) {
          const blobJson = await blobRes.value.json().catch(() => null);
          // Raw items waiting for review: the same count as the console's "Review N items" action.
          if (blobJson && typeof blobJson.raw_count === "number") {
            bufferQueue = blobJson.raw_count.toLocaleString();
          }
        }

        setData({
          stats: { memoryPackets, waitingToSearch, syncStatus, bufferQueue, uplink },
          loading: false,
          error: null,
        });
      } catch (err) {
        if (!cancelled) {
          setData({ ...DEFAULTS, loading: false, error: (err as Error).message });
        }
      }
    }

    fetchData();

    return () => { cancelled = true; };
  }, []);

  return data;
}

/**
 * Hook to fetch persona traits from the API.
 */
export function usePersonaTraits() {
  const [traits, setTraits] = useState<Array<{ name: string; score: number; desc: string }>>([]);
  const [loading, setLoading] = useState(true);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let cancelled = false;

    fetch('/api/persona/traits')
      .then(r => r.ok ? r.json() : [])
      .then(traitList => {
        if (!cancelled) {
          const raw = Array.isArray(traitList) ? traitList : traitList?.traits || [];
          setTraits(
            raw.map((t: Record<string, unknown>) => ({
              name: String(t.traitName ?? t.name ?? 'Trait'),
              score: Number(t.traitValue ?? t.score ?? 0.5),
              desc: String(t.reason ?? t.desc ?? ''),
            })),
          );
          setLoading(false);
        }
      })
      .catch(() => {
        if (!cancelled) setLoading(false);
      });

    return () => { cancelled = true; };
  }, [tick]);

  const refetch = () => setTick((n) => n + 1);

  return { traits, loading, refetch };
}