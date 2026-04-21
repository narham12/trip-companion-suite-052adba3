import { useEffect, useState, useCallback } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useActiveRide } from "@/modules/driver/hooks/useActiveRide";
import type { Ride } from "@/modules/driver/data/driver";
import { stageFromStatus, type RideStage } from "../data/ride";

export interface CreateRidePayload {
  pickup: { lat: number; lng: number; name: string };
  dest: { lat: number; lng: number; name: string };
  rideType: string;
  fare: number;
  distanceKm: number;
}

interface UseRideFlowResult {
  ride: Ride | null;
  rideId: string | null;
  stage: RideStage;
  loading: boolean;
  createRide: (p: CreateRidePayload) => Promise<{ id: string } | { error: string }>;
  cancelRide: () => Promise<void>;
  reset: () => void;
}

/**
 * Rider-side state machine for the on-demand ride flow.
 * Subscribes to a single active ride row and derives the UI stage.
 */
export function useRideFlow(userId: string | null): UseRideFlowResult {
  const [rideId, setRideId] = useState<string | null>(null);
  const [resuming, setResuming] = useState(true);
  const { ride } = useActiveRide(rideId);

  // Resume any active ride for this user on mount.
  useEffect(() => {
    if (!userId) {
      setResuming(false);
      return;
    }
    let cancelled = false;
    (async () => {
      const { data } = await supabase
        .from("rides")
        .select("id")
        .eq("rider_id", userId)
        .in("status", ["pending", "accepted", "arriving", "in_progress"])
        .order("requested_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (cancelled) return;
      if (data?.id) setRideId(data.id);
      setResuming(false);
    })();
    return () => {
      cancelled = true;
    };
  }, [userId]);

  const createRide = useCallback(
    async (p: CreateRidePayload) => {
      if (!userId) return { error: "Not authenticated" };
      const { data, error } = await supabase
        .from("rides")
        .insert({
          rider_id: userId,
          status: "pending",
          pickup_lat: p.pickup.lat,
          pickup_lng: p.pickup.lng,
          pickup_name: p.pickup.name,
          dest_lat: p.dest.lat,
          dest_lng: p.dest.lng,
          dest_name: p.dest.name,
          ride_type: p.rideType,
          fare: p.fare,
          distance_km: p.distanceKm,
        })
        .select("id")
        .single();
      if (error || !data) return { error: error?.message ?? "Failed to create ride" };
      setRideId(data.id);
      return { id: data.id };
    },
    [userId],
  );

  const cancelRide = useCallback(async () => {
    if (!rideId) return;
    await supabase.from("rides").update({ status: "cancelled" }).eq("id", rideId);
    setRideId(null);
  }, [rideId]);

  const reset = useCallback(() => setRideId(null), []);

  const stage = stageFromStatus(ride?.status);

  return { ride, rideId, stage, loading: resuming, createRide, cancelRide, reset };
}
