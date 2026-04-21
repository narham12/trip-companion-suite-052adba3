import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { distanceKm } from "../data/ride";

export interface NearbyDriver {
  id: string;
  lat: number;
  lng: number;
  vehicle_type: string;
}

/**
 * Live list of online drivers within `radiusKm` of the given pickup point.
 * Subscribes to driver row updates so markers move as drivers ping their location.
 */
export function useNearbyDrivers(
  pickup: { lat: number; lng: number } | null,
  radiusKm = 5,
) {
  const [drivers, setDrivers] = useState<NearbyDriver[]>([]);

  useEffect(() => {
    if (!pickup) {
      setDrivers([]);
      return;
    }
    let cancelled = false;

    const filterAndSet = (rows: NearbyDriver[]) => {
      const within = rows
        .filter((d) => distanceKm(pickup, { lat: d.lat, lng: d.lng }) <= radiusKm)
        .slice(0, 20);
      if (!cancelled) setDrivers(within);
    };

    (async () => {
      const { data } = await supabase
        .from("drivers")
        .select("id, current_lat, current_lng, vehicle_type, is_online")
        .eq("is_online", true)
        .not("current_lat", "is", null)
        .not("current_lng", "is", null);
      if (!data) return;
      filterAndSet(
        data
          .filter((d) => d.current_lat != null && d.current_lng != null)
          .map((d) => ({
            id: d.id,
            lat: d.current_lat as number,
            lng: d.current_lng as number,
            vehicle_type: d.vehicle_type,
          })),
      );
    })();

    const channel = supabase
      .channel("nearby-drivers")
      .on(
        "postgres_changes",
        { event: "UPDATE", schema: "public", table: "drivers" },
        (payload) => {
          const row = payload.new as {
            id: string;
            current_lat: number | null;
            current_lng: number | null;
            vehicle_type: string;
            is_online: boolean;
          };
          setDrivers((prev) => {
            const others = prev.filter((d) => d.id !== row.id);
            if (!row.is_online || row.current_lat == null || row.current_lng == null) {
              return others;
            }
            const dist = distanceKm(pickup, { lat: row.current_lat, lng: row.current_lng });
            if (dist > radiusKm) return others;
            return [
              ...others,
              {
                id: row.id,
                lat: row.current_lat,
                lng: row.current_lng,
                vehicle_type: row.vehicle_type,
              },
            ].slice(0, 20);
          });
        },
      )
      .subscribe();

    return () => {
      cancelled = true;
      supabase.removeChannel(channel);
    };
  }, [pickup?.lat, pickup?.lng, radiusKm]);

  return drivers;
}
