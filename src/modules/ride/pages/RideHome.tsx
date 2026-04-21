import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { MapContainer, TileLayer, Marker, Polyline, useMap } from "react-leaflet";
import L from "leaflet";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import {
  ArrowLeft,
  MapPin,
  Search,
  Bike,
  Car,
  Users,
  Star,
  Phone,
  MessageCircle,
  X,
  CheckCircle2,
  Loader2,
  Navigation,
  LocateFixed,
} from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/shared/auth";
import {
  POIS,
  RIDE_OPTIONS,
  DEFAULT_LOCATION,
  distanceKm,
  calcFare,
  estimateEtaMin,
  type POI,
  type RideOption,
} from "../data/ride";
import { useRideFlow } from "../hooks/useRideFlow";
import { useNearbyDrivers } from "../hooks/useNearbyDrivers";
import { useLiveDriverPosition } from "../hooks/useLiveDriverPosition";

import iconUrl from "leaflet/dist/images/marker-icon.png";
import iconRetinaUrl from "leaflet/dist/images/marker-icon-2x.png";
import shadowUrl from "leaflet/dist/images/marker-shadow.png";

L.Marker.prototype.options.icon = L.icon({
  iconUrl,
  iconRetinaUrl,
  shadowUrl,
  iconSize: [25, 41],
  iconAnchor: [12, 41],
  popupAnchor: [1, -34],
  shadowSize: [41, 41],
});

const pickupIcon = L.divIcon({
  className: "",
  html: `<div style="background:hsl(var(--primary));width:18px;height:18px;border-radius:50%;border:3px solid white;box-shadow:0 2px 6px rgba(0,0,0,0.3)"></div>`,
  iconSize: [18, 18],
  iconAnchor: [9, 9],
});
const destIcon = L.divIcon({
  className: "",
  html: `<div style="background:hsl(var(--destructive));width:18px;height:18px;border-radius:4px;border:3px solid white;box-shadow:0 2px 6px rgba(0,0,0,0.3)"></div>`,
  iconSize: [18, 18],
  iconAnchor: [9, 9],
});
const meIcon = L.divIcon({
  className: "",
  html: `<div style="position:relative;width:20px;height:20px"><div style="position:absolute;inset:0;background:hsl(217 91% 60%);border-radius:50%;border:3px solid white;box-shadow:0 2px 8px rgba(0,0,0,0.4)"></div><div style="position:absolute;inset:-8px;background:hsl(217 91% 60% / .25);border-radius:50%;animation:meRing 2s ease-out infinite"></div></div><style>@keyframes meRing{0%{transform:scale(.5);opacity:1}100%{transform:scale(1.6);opacity:0}}</style>`,
  iconSize: [20, 20],
  iconAnchor: [10, 10],
});
const driverIcon = L.divIcon({
  className: "",
  html: `<div style="background:hsl(142 71% 45%);color:white;padding:4px 8px;border-radius:6px;font-size:13px;font-weight:600;box-shadow:0 2px 6px rgba(0,0,0,0.3)">🚗</div>`,
  iconSize: [32, 24],
  iconAnchor: [16, 12],
});
const activeDriverIcon = L.divIcon({
  className: "",
  html: `<div style="background:hsl(var(--foreground));color:hsl(var(--background));padding:4px 10px;border-radius:8px;font-size:11px;font-weight:600;box-shadow:0 2px 8px rgba(0,0,0,0.4);white-space:nowrap">🚗 Driver</div>`,
  iconSize: [70, 26],
  iconAnchor: [35, 13],
});

const FitBounds = ({ points }: { points: [number, number][] }) => {
  const map = useMap();
  useEffect(() => {
    if (points.length >= 2) {
      map.fitBounds(L.latLngBounds(points), { padding: [80, 80], maxZoom: 15 });
    } else if (points.length === 1) {
      map.setView(points[0], 14);
    }
  }, [points, map]);
  return null;
};

interface DriverProfile {
  full_name: string | null;
  photo_url: string | null;
}
interface DriverDetails {
  id: string;
  plate: string | null;
  rating: number;
  vehicle_type: string;
  profile: DriverProfile | null;
}

const RideHome = () => {
  const navigate = useNavigate();
  const { user } = useAuth();

  const { ride, stage, loading, createRide, cancelRide, reset } = useRideFlow(user?.id ?? null);

  // Geolocation
  const [myLocation, setMyLocation] = useState<{ lat: number; lng: number } | null>(null);
  useEffect(() => {
    if (!navigator.geolocation) return;
    navigator.geolocation.getCurrentPosition(
      (pos) => setMyLocation({ lat: pos.coords.latitude, lng: pos.coords.longitude }),
      () => {},
      { enableHighAccuracy: true, timeout: 8000 },
    );
  }, []);

  // Selection state (local, used in idle stage only)
  const initialPickup: POI = useMemo(
    () =>
      myLocation
        ? { name: "Lokasi saya", area: "Saat ini", lat: myLocation.lat, lng: myLocation.lng }
        : { name: "Lokasi saya", area: "Default", ...DEFAULT_LOCATION },
    [myLocation],
  );
  const [pickup, setPickup] = useState<POI>(initialPickup);
  const [dest, setDest] = useState<POI | null>(null);
  useEffect(() => {
    // Refresh pickup when geolocation arrives, only if user hasn't picked manually yet.
    setPickup((p) => (p.name === "Lokasi saya" ? initialPickup : p));
  }, [initialPickup]);

  const [picker, setPicker] = useState<null | "pickup" | "dest">(null);
  const [pickerQuery, setPickerQuery] = useState("");
  const [selectedOption, setSelectedOption] = useState<RideOption>(RIDE_OPTIONS[1]);

  const distance = dest ? distanceKm(pickup, dest) : 0;
  const fare = dest ? calcFare(selectedOption, distance) : 0;

  const nearby = useNearbyDrivers(stage === "idle" || stage === "searching" ? pickup : null);

  // Active ride driver position (during accepted/ongoing)
  const liveDriverPos = useLiveDriverPosition(
    stage === "accepted" || stage === "ongoing" ? ride?.driver_id ?? null : null,
  );

  // Fetch driver details (one-shot per driver_id change)
  const [driverDetails, setDriverDetails] = useState<DriverDetails | null>(null);
  useEffect(() => {
    const did = ride?.driver_id;
    if (!did) {
      setDriverDetails(null);
      return;
    }
    let cancelled = false;
    (async () => {
      const [{ data: drv }, { data: prof }] = await Promise.all([
        supabase.from("drivers").select("id, plate, rating, vehicle_type").eq("id", did).maybeSingle(),
        supabase.from("profiles").select("full_name, photo_url").eq("id", did).maybeSingle(),
      ]);
      if (cancelled || !drv) return;
      setDriverDetails({
        id: drv.id,
        plate: drv.plate,
        rating: Number(drv.rating ?? 5),
        vehicle_type: drv.vehicle_type,
        profile: prof ?? null,
      });
    })();
    return () => {
      cancelled = true;
    };
  }, [ride?.driver_id]);

  // Toast on stage transitions
  const [prevStage, setPrevStage] = useState<typeof stage>(stage);
  useEffect(() => {
    if (prevStage === stage) return;
    if (stage === "accepted") toast.success("Driver ditemukan! Sedang menuju lokasi Anda.");
    if (stage === "ongoing") toast.info("Perjalanan dimulai.");
    if (stage === "completed") toast.success("Perjalanan selesai. Terima kasih!");
    setPrevStage(stage);
  }, [stage, prevStage]);

  // ----- Map points -----
  const mapPoints: [number, number][] = useMemo(() => {
    if (stage === "accepted" && liveDriverPos && ride) {
      return [
        [liveDriverPos.lat, liveDriverPos.lng],
        [ride.pickup_lat, ride.pickup_lng],
      ];
    }
    if (stage === "ongoing" && liveDriverPos && ride) {
      return [
        [liveDriverPos.lat, liveDriverPos.lng],
        [ride.dest_lat, ride.dest_lng],
      ];
    }
    if (ride && (stage === "searching" || stage === "completed")) {
      return [
        [ride.pickup_lat, ride.pickup_lng],
        [ride.dest_lat, ride.dest_lng],
      ];
    }
    if (dest) {
      return [
        [pickup.lat, pickup.lng],
        [dest.lat, dest.lng],
      ];
    }
    return [[pickup.lat, pickup.lng]];
  }, [stage, liveDriverPos, ride, dest, pickup]);

  const polylinePath: [number, number][] | null = useMemo(() => {
    if (stage === "accepted" && liveDriverPos && ride) {
      return [
        [liveDriverPos.lat, liveDriverPos.lng],
        [ride.pickup_lat, ride.pickup_lng],
      ];
    }
    if (stage === "ongoing" && ride) {
      return [
        [ride.pickup_lat, ride.pickup_lng],
        [ride.dest_lat, ride.dest_lng],
      ];
    }
    if (ride && (stage === "searching" || stage === "completed")) {
      return [
        [ride.pickup_lat, ride.pickup_lng],
        [ride.dest_lat, ride.dest_lng],
      ];
    }
    if (dest) {
      return [
        [pickup.lat, pickup.lng],
        [dest.lat, dest.lng],
      ];
    }
    return null;
  }, [stage, liveDriverPos, ride, dest, pickup]);

  // ----- Handlers -----
  const handleConfirm = async () => {
    if (!dest) return;
    const res = await createRide({
      pickup: { lat: pickup.lat, lng: pickup.lng, name: pickup.name },
      dest: { lat: dest.lat, lng: dest.lng, name: dest.name },
      rideType: selectedOption.id,
      fare,
      distanceKm: distance,
    });
    if ("error" in res) toast.error(res.error);
  };

  const handleCancel = async () => {
    await cancelRide();
    toast.info("Pesanan dibatalkan.");
  };

  const handleReset = () => {
    reset();
    setDest(null);
  };

  const filteredPois = useMemo(() => {
    const q = pickerQuery.trim().toLowerCase();
    if (!q) return POIS;
    return POIS.filter((p) => p.name.toLowerCase().includes(q) || p.area.toLowerCase().includes(q));
  }, [pickerQuery]);

  // ===== Render =====
  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background">
        <Loader2 className="w-8 h-8 animate-spin text-muted-foreground" />
      </div>
    );
  }

  return (
    <div className="relative h-[100dvh] w-full overflow-hidden bg-background">
      {/* Top bar */}
      <div className="absolute top-0 inset-x-0 z-[1000] p-4 flex items-center gap-3 pointer-events-none">
        <Button
          variant="secondary"
          size="icon"
          className="rounded-full shadow-md pointer-events-auto"
          onClick={() => navigate("/")}
        >
          <ArrowLeft className="w-5 h-5" />
        </Button>
        {(stage === "idle" || stage === "searching") && (
          <Badge variant="secondary" className="pointer-events-auto shadow-md gap-1.5">
            <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
            {nearby.length} driver di sekitar
          </Badge>
        )}
      </div>

      {/* Map */}
      <MapContainer
        center={[pickup.lat, pickup.lng]}
        zoom={14}
        style={{ height: "100%", width: "100%" }}
        zoomControl={false}
        attributionControl={false}
      >
        <TileLayer url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png" />
        <FitBounds points={mapPoints} />

        {/* My location */}
        {myLocation && stage === "idle" && (
          <Marker position={[myLocation.lat, myLocation.lng]} icon={meIcon} />
        )}

        {/* Pickup / Dest */}
        {(stage === "idle" || stage === "searching") && (
          <Marker position={[pickup.lat, pickup.lng]} icon={pickupIcon} />
        )}
        {ride && (stage !== "idle") && (
          <Marker position={[ride.pickup_lat, ride.pickup_lng]} icon={pickupIcon} />
        )}
        {dest && stage === "idle" && <Marker position={[dest.lat, dest.lng]} icon={destIcon} />}
        {ride && (stage === "searching" || stage === "ongoing" || stage === "completed") && (
          <Marker position={[ride.dest_lat, ride.dest_lng]} icon={destIcon} />
        )}

        {/* Nearby drivers (idle/searching) */}
        {(stage === "idle" || stage === "searching") &&
          nearby.map((d) => <Marker key={d.id} position={[d.lat, d.lng]} icon={driverIcon} />)}

        {/* Active driver (accepted/ongoing) */}
        {(stage === "accepted" || stage === "ongoing") && liveDriverPos && (
          <Marker position={[liveDriverPos.lat, liveDriverPos.lng]} icon={activeDriverIcon} />
        )}

        {/* Polyline */}
        {polylinePath && (
          <Polyline
            positions={polylinePath}
            pathOptions={{
              color: stage === "accepted" ? "hsl(28 90% 55%)" : "hsl(217 91% 60%)",
              weight: 4,
              dashArray: stage === "accepted" ? "8 8" : undefined,
              opacity: 0.85,
            }}
          />
        )}
      </MapContainer>

      {/* Bottom panel */}
      <div className="absolute bottom-0 inset-x-0 z-[1000]">
        {stage === "idle" && (
          <IdlePanel
            pickup={pickup}
            dest={dest}
            distance={distance}
            fare={fare}
            selectedOption={selectedOption}
            onSelectOption={setSelectedOption}
            onOpenPicker={(t) => {
              setPickerQuery("");
              setPicker(t);
            }}
            onClearDest={() => setDest(null)}
            onConfirm={handleConfirm}
          />
        )}
        {stage === "searching" && ride && (
          <SearchingPanel ride={ride} nearby={nearby.length} onCancel={handleCancel} />
        )}
        {stage === "accepted" && ride && (
          <AcceptedPanel
            ride={ride}
            driver={driverDetails}
            distanceToPickup={
              liveDriverPos
                ? distanceKm({ lat: liveDriverPos.lat, lng: liveDriverPos.lng }, { lat: ride.pickup_lat, lng: ride.pickup_lng })
                : null
            }
            onCancel={handleCancel}
          />
        )}
        {stage === "ongoing" && ride && (
          <OngoingPanel
            ride={ride}
            driver={driverDetails}
            distanceToDest={
              liveDriverPos
                ? distanceKm({ lat: liveDriverPos.lat, lng: liveDriverPos.lng }, { lat: ride.dest_lat, lng: ride.dest_lng })
                : ride.distance_km
            }
          />
        )}
        {stage === "completed" && ride && (
          <CompletedPanel ride={ride} driver={driverDetails} onReset={handleReset} />
        )}
      </div>

      {/* POI Picker */}
      <Sheet open={picker !== null} onOpenChange={(o) => !o && setPicker(null)}>
        <SheetContent side="bottom" className="h-[80vh] flex flex-col p-0">
          <SheetHeader className="p-4 pb-0">
            <SheetTitle>{picker === "pickup" ? "Jemput di" : "Tujuan"}</SheetTitle>
          </SheetHeader>
          <div className="p-4 pb-2">
            <div className="relative">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
              <Input
                autoFocus
                placeholder="Cari lokasi…"
                value={pickerQuery}
                onChange={(e) => setPickerQuery(e.target.value)}
                className="pl-9"
              />
            </div>
          </div>
          <div className="flex-1 overflow-y-auto px-2 pb-4">
            {picker === "pickup" && myLocation && (
              <button
                className="w-full flex items-center gap-3 p-3 rounded-md hover:bg-muted text-left"
                onClick={() => {
                  setPickup({ name: "Lokasi saya", area: "Saat ini", lat: myLocation.lat, lng: myLocation.lng });
                  setPicker(null);
                }}
              >
                <div className="w-9 h-9 rounded-full bg-primary/10 flex items-center justify-center">
                  <LocateFixed className="w-4 h-4 text-primary" />
                </div>
                <div className="flex-1 min-w-0">
                  <p className="font-medium text-sm">Lokasi saya</p>
                  <p className="text-xs text-muted-foreground">Pakai GPS saat ini</p>
                </div>
              </button>
            )}
            {filteredPois.map((p) => (
              <button
                key={p.name}
                className="w-full flex items-center gap-3 p-3 rounded-md hover:bg-muted text-left"
                onClick={() => {
                  if (picker === "pickup") setPickup(p);
                  else setDest(p);
                  setPicker(null);
                }}
              >
                <div className="w-9 h-9 rounded-full bg-muted flex items-center justify-center">
                  <MapPin className="w-4 h-4 text-muted-foreground" />
                </div>
                <div className="flex-1 min-w-0">
                  <p className="font-medium text-sm truncate">{p.name}</p>
                  <p className="text-xs text-muted-foreground truncate">{p.area}</p>
                </div>
              </button>
            ))}
            {filteredPois.length === 0 && (
              <p className="text-center text-sm text-muted-foreground py-8">Tidak ada hasil.</p>
            )}
          </div>
        </SheetContent>
      </Sheet>
    </div>
  );
};

// ===== Sub-panels =====

const RideIcon = ({ icon, className }: { icon: RideOption["icon"]; className?: string }) => {
  if (icon === "bike") return <Bike className={className} />;
  if (icon === "carxl") return <Users className={className} />;
  return <Car className={className} />;
};

interface IdleProps {
  pickup: POI;
  dest: POI | null;
  distance: number;
  fare: number;
  selectedOption: RideOption;
  onSelectOption: (o: RideOption) => void;
  onOpenPicker: (t: "pickup" | "dest") => void;
  onClearDest: () => void;
  onConfirm: () => void;
}
const IdlePanel = ({
  pickup,
  dest,
  distance,
  selectedOption,
  onSelectOption,
  onOpenPicker,
  onClearDest,
  onConfirm,
}: IdleProps) => (
  <Card className="rounded-t-2xl rounded-b-none border-x-0 border-b-0 shadow-2xl">
    <div className="p-4 space-y-3">
      <div className="space-y-2">
        <button
          onClick={() => onOpenPicker("pickup")}
          className="w-full flex items-center gap-3 p-3 rounded-lg border bg-background hover:bg-muted transition text-left"
        >
          <div className="w-2.5 h-2.5 rounded-full bg-primary shrink-0" />
          <div className="flex-1 min-w-0">
            <p className="text-xs text-muted-foreground">Jemput di</p>
            <p className="text-sm font-medium truncate">{pickup.name}</p>
          </div>
        </button>
        <button
          onClick={() => onOpenPicker("dest")}
          className="w-full flex items-center gap-3 p-3 rounded-lg border bg-background hover:bg-muted transition text-left"
        >
          <div className="w-2.5 h-2.5 rounded-sm bg-destructive shrink-0" />
          <div className="flex-1 min-w-0">
            <p className="text-xs text-muted-foreground">Tujuan</p>
            <p className="text-sm font-medium truncate">{dest?.name ?? "Mau ke mana?"}</p>
          </div>
          {dest && (
            <X
              className="w-4 h-4 text-muted-foreground"
              onClick={(e) => {
                e.stopPropagation();
                onClearDest();
              }}
            />
          )}
        </button>
      </div>

      {dest && (
        <>
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            <Navigation className="w-3.5 h-3.5" />
            {distance.toFixed(1)} km · est {estimateEtaMin(distance)} menit
          </div>
          <div className="grid grid-cols-3 gap-2">
            {RIDE_OPTIONS.map((opt) => {
              const f = calcFare(opt, distance);
              const active = opt.id === selectedOption.id;
              return (
                <button
                  key={opt.id}
                  onClick={() => onSelectOption(opt)}
                  className={`p-3 rounded-lg border-2 transition text-left ${
                    active
                      ? "border-primary bg-primary/5"
                      : "border-border hover:border-muted-foreground/30"
                  }`}
                >
                  <RideIcon icon={opt.icon} className="w-5 h-5 mb-1.5" />
                  <p className="text-xs font-semibold">{opt.name}</p>
                  <p className="text-[11px] text-muted-foreground">~{opt.etaMin} mnt</p>
                  <p className="text-xs font-bold text-foreground mt-1">
                    Rp {f.toLocaleString("id-ID")}
                  </p>
                </button>
              );
            })}
          </div>
          <Button onClick={onConfirm} className="w-full" size="lg">
            Pesan {selectedOption.name}
          </Button>
        </>
      )}
    </div>
  </Card>
);

const SearchingPanel = ({
  ride,
  nearby,
  onCancel,
}: {
  ride: { fare: number; distance_km: number };
  nearby: number;
  onCancel: () => void;
}) => (
  <Card className="rounded-t-2xl rounded-b-none border-x-0 border-b-0 shadow-2xl">
    <div className="p-6 space-y-4 text-center">
      <div className="flex items-center justify-center">
        <div className="relative w-16 h-16">
          <div className="absolute inset-0 rounded-full bg-primary/10 animate-ping" />
          <div className="absolute inset-2 rounded-full bg-primary/20 animate-ping animation-delay-200" />
          <div className="absolute inset-0 flex items-center justify-center">
            <Loader2 className="w-7 h-7 animate-spin text-primary" />
          </div>
        </div>
      </div>
      <div>
        <h3 className="font-semibold text-lg">Mencari driver…</h3>
        <p className="text-sm text-muted-foreground mt-1">
          {nearby > 0 ? `${nearby} driver di sekitar lokasi Anda` : "Sedang mencari driver terdekat"}
        </p>
      </div>
      <div className="flex items-center justify-between text-sm bg-muted/50 rounded-lg p-3">
        <span className="text-muted-foreground">Estimasi tarif</span>
        <span className="font-semibold">Rp {ride.fare.toLocaleString("id-ID")}</span>
      </div>
      <Button variant="outline" onClick={onCancel} className="w-full">
        Batalkan
      </Button>
    </div>
  </Card>
);

const DriverCard = ({ driver }: { driver: DriverDetails | null }) => {
  if (!driver)
    return (
      <div className="flex items-center gap-3 p-3 bg-muted/40 rounded-lg">
        <div className="w-12 h-12 rounded-full bg-muted animate-pulse" />
        <div className="flex-1 space-y-1.5">
          <div className="h-3 w-24 bg-muted rounded animate-pulse" />
          <div className="h-3 w-16 bg-muted rounded animate-pulse" />
        </div>
      </div>
    );
  const name = driver.profile?.full_name ?? "Driver";
  return (
    <div className="flex items-center gap-3">
      <Avatar className="w-12 h-12">
        <AvatarImage src={driver.profile?.photo_url ?? undefined} />
        <AvatarFallback>{name.charAt(0)}</AvatarFallback>
      </Avatar>
      <div className="flex-1 min-w-0">
        <p className="font-semibold text-sm truncate">{name}</p>
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <span className="flex items-center gap-0.5">
            <Star className="w-3 h-3 fill-amber-400 text-amber-400" />
            {driver.rating.toFixed(1)}
          </span>
          {driver.plate && <span className="font-mono">{driver.plate}</span>}
        </div>
      </div>
      <Button size="icon" variant="outline" className="rounded-full">
        <Phone className="w-4 h-4" />
      </Button>
      <Button size="icon" variant="outline" className="rounded-full">
        <MessageCircle className="w-4 h-4" />
      </Button>
    </div>
  );
};

const AcceptedPanel = ({
  ride,
  driver,
  distanceToPickup,
  onCancel,
}: {
  ride: { pickup_name: string; fare: number };
  driver: DriverDetails | null;
  distanceToPickup: number | null;
  onCancel: () => void;
}) => (
  <Card className="rounded-t-2xl rounded-b-none border-x-0 border-b-0 shadow-2xl">
    <div className="p-4 space-y-4">
      <div className="flex items-center justify-between">
        <Badge className="gap-1.5 bg-emerald-500/10 text-emerald-700 hover:bg-emerald-500/15 border-0">
          <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
          Driver menuju Anda
        </Badge>
        {distanceToPickup != null && (
          <span className="text-sm font-semibold">
            {estimateEtaMin(distanceToPickup, 30)} menit
          </span>
        )}
      </div>
      <DriverCard driver={driver} />
      <div className="text-xs text-muted-foreground bg-muted/40 rounded-lg p-3 flex items-center gap-2">
        <MapPin className="w-3.5 h-3.5 shrink-0" />
        <span className="truncate">Jemput di {ride.pickup_name}</span>
      </div>
      <Button variant="outline" onClick={onCancel} className="w-full">
        <X className="w-4 h-4" /> Batalkan
      </Button>
    </div>
  </Card>
);

const OngoingPanel = ({
  ride,
  driver,
  distanceToDest,
}: {
  ride: { dest_name: string; fare: number; distance_km: number };
  driver: DriverDetails | null;
  distanceToDest: number;
}) => (
  <Card className="rounded-t-2xl rounded-b-none border-x-0 border-b-0 shadow-2xl">
    <div className="p-4 space-y-4">
      <div className="flex items-center justify-between">
        <Badge className="gap-1.5 bg-primary/10 text-primary hover:bg-primary/15 border-0">
          <span className="w-1.5 h-1.5 rounded-full bg-primary animate-pulse" />
          Sedang dalam perjalanan
        </Badge>
        <span className="text-sm font-semibold">
          ~{estimateEtaMin(distanceToDest)} menit
        </span>
      </div>
      <DriverCard driver={driver} />
      <div className="text-xs text-muted-foreground bg-muted/40 rounded-lg p-3 flex items-center gap-2">
        <Navigation className="w-3.5 h-3.5 shrink-0" />
        <span className="truncate">Menuju {ride.dest_name}</span>
      </div>
      <div className="flex items-center justify-between text-sm">
        <span className="text-muted-foreground">Total tarif</span>
        <span className="font-bold text-base">Rp {ride.fare.toLocaleString("id-ID")}</span>
      </div>
    </div>
  </Card>
);

const CompletedPanel = ({
  ride,
  driver,
  onReset,
}: {
  ride: { fare: number; dest_name: string; distance_km: number };
  driver: DriverDetails | null;
  onReset: () => void;
}) => (
  <Card className="rounded-t-2xl rounded-b-none border-x-0 border-b-0 shadow-2xl">
    <div className="p-6 space-y-4 text-center">
      <div className="mx-auto w-14 h-14 rounded-full bg-emerald-500/15 flex items-center justify-center">
        <CheckCircle2 className="w-7 h-7 text-emerald-600" />
      </div>
      <div>
        <h3 className="font-semibold text-lg">Perjalanan selesai</h3>
        <p className="text-sm text-muted-foreground">{ride.dest_name}</p>
      </div>
      <div className="bg-muted/40 rounded-lg p-3 space-y-2">
        <div className="flex justify-between text-sm">
          <span className="text-muted-foreground">Jarak</span>
          <span className="font-medium">{ride.distance_km.toFixed(1)} km</span>
        </div>
        <div className="flex justify-between text-base">
          <span className="text-muted-foreground">Total</span>
          <span className="font-bold">Rp {ride.fare.toLocaleString("id-ID")}</span>
        </div>
      </div>
      {driver && (
        <div className="text-left">
          <DriverCard driver={driver} />
        </div>
      )}
      <div className="grid grid-cols-2 gap-2">
        <Button variant="outline">
          <Star className="w-4 h-4" /> Beri Rating
        </Button>
        <Button onClick={onReset}>Pesan Lagi</Button>
      </div>
    </div>
  </Card>
);

export default RideHome;
