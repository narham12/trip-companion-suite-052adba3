/**
 * Tier Access — controls which vehicle is enabled per service tier.
 *
 * - `vehicle_tier_access` table is the source of truth (admin manages it).
 * - Customer pages use `getAllowedVehiclesForTier()` to filter the list they see.
 * - `logVehicleAccess()` writes audit trail rows used by /admin/shuttle/access-logs.
 *
 * Defense in depth: a DB trigger on `shuttle_bookings` rejects bookings whose
 * (vehicle_id, service_tier) is not enabled, so client filtering is UX only.
 */
import { supabase } from "@/integrations/supabase/client";
import { cloudCache, notifyStore, type SaveResult } from "./cloudStore";
import type { ServiceTier, VehicleType } from "./services";

export type TierAccessAction = "view_list" | "view_detail" | "attempt_book" | "denied";

// In-memory mapping: vehicleId -> Set<tier> of enabled tiers
const tierAccessMap = new Map<string, Set<ServiceTier>>();
let hydrated = false;

export async function hydrateTierAccess(): Promise<void> {
  const { data, error } = await supabase
    .from("vehicle_tier_access")
    .select("vehicle_id, tier, enabled");
  if (error) {
    console.error("[tierAccess] hydrate failed:", error);
    return;
  }
  tierAccessMap.clear();
  (data || []).forEach((row) => {
    if (!row.enabled) return;
    const set = tierAccessMap.get(row.vehicle_id) ?? new Set<ServiceTier>();
    set.add(row.tier as ServiceTier);
    tierAccessMap.set(row.vehicle_id, set);
  });
  hydrated = true;
  notifyStore();
}

let realtimeSetup = false;
export function setupTierAccessRealtime() {
  if (realtimeSetup) return;
  realtimeSetup = true;
  supabase
    .channel("tier-access-sync")
    .on(
      "postgres_changes",
      { event: "*", schema: "public", table: "vehicle_tier_access" },
      () => {
        void hydrateTierAccess();
      },
    )
    .subscribe();
}

export function isTierAccessHydrated() {
  return hydrated;
}

/** Returns true when admin has enabled this (vehicle, tier) combo. */
export function isVehicleAllowedInTier(vehicleId: string, tier: ServiceTier): boolean {
  // If not hydrated yet, fail-open to avoid blocking initial render.
  if (!hydrated) return true;
  return tierAccessMap.get(vehicleId)?.has(tier) ?? false;
}

/** Filter the vehicle list to only those allowed in `tier`. */
export function getAllowedVehiclesForTier(tier: ServiceTier): VehicleType[] {
  const all = cloudCache.vehicles.filter((v) => v.active !== false);
  if (!hydrated) return all;
  return all.filter((v) => isVehicleAllowedInTier(v.id, tier));
}

/** All tiers enabled for a given vehicle. */
export function getAllowedTiersForVehicle(vehicleId: string): ServiceTier[] {
  const set = tierAccessMap.get(vehicleId);
  return set ? Array.from(set) : [];
}

/** Read-only snapshot of the matrix for the admin editor. */
export async function fetchTierAccessMatrix(): Promise<
  Record<string, Record<string, boolean>>
> {
  const { data, error } = await supabase
    .from("vehicle_tier_access")
    .select("vehicle_id, tier, enabled");
  if (error) throw error;
  const out: Record<string, Record<string, boolean>> = {};
  (data || []).forEach((row) => {
    out[row.vehicle_id] = out[row.vehicle_id] ?? {};
    out[row.vehicle_id][row.tier] = row.enabled;
  });
  return out;
}

/** Admin-only: replace mapping for a set of (vehicle, tier) pairs. */
export async function saveVehicleTierAccess(
  matrix: Record<string, Record<string, boolean>>,
): Promise<SaveResult> {
  const rows: { vehicle_id: string; tier: string; enabled: boolean }[] = [];
  Object.entries(matrix).forEach(([vehicle_id, tiers]) => {
    Object.entries(tiers).forEach(([tier, enabled]) => {
      rows.push({ vehicle_id, tier, enabled });
    });
  });
  if (rows.length === 0) return { ok: true };
  const { error } = await supabase
    .from("vehicle_tier_access")
    .upsert(rows, { onConflict: "vehicle_id,tier" });
  if (error) {
    console.error("[tierAccess] save failed:", error);
    return { ok: false, error: { code: error.code, message: error.message } };
  }
  await hydrateTierAccess();
  return { ok: true };
}

// ============== Audit logging ==============
const loggedThisSession = new Set<string>();

/**
 * Fire-and-forget log. De-duplicated per session+combo so navigating around
 * doesn't flood the log table. Pass `force` for security-critical events.
 */
export async function logVehicleAccess(
  userId: string | null,
  vehicleId: string,
  tier: string,
  action: TierAccessAction,
  allowed: boolean,
  reason?: string,
  force = false,
): Promise<void> {
  const key = `${userId ?? "anon"}|${vehicleId}|${tier}|${action}|${allowed}`;
  if (!force && loggedThisSession.has(key)) return;
  loggedThisSession.add(key);
  try {
    await supabase.from("vehicle_access_logs").insert({
      user_id: userId,
      vehicle_id: vehicleId,
      tier,
      action,
      allowed,
      reason: reason ?? null,
    });
  } catch (err) {
    // Logging failures must never break UX
    console.warn("[tierAccess] log failed:", err);
  }
}

/** Admin-only RPC wrapper to purge logs older than N days. */
export async function purgeOldAccessLogs(days = 90): Promise<number> {
  const { data, error } = await supabase.rpc("purge_vehicle_access_logs", { _days: days });
  if (error) throw error;
  return Number(data ?? 0);
}
