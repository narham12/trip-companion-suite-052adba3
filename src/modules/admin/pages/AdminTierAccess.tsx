/**
 * Admin → Tier Access Matrix
 *
 * USER GUIDE:
 *   1. Open Admin → Tier Access.
 *   2. Toggle the switch for each (vehicle × service tier) combination you want
 *      customers to see and book.
 *   3. Click Save. Changes propagate live to the customer UI via realtime.
 *   4. Audit log: see Admin → Access Logs to track who accessed what.
 *
 * SECURITY:
 *   - Read & write are RLS-gated (admin role required for writes).
 *   - A DB trigger on `shuttle_bookings` rejects bookings outside this matrix,
 *     so even a bypassed client cannot complete an unauthorized booking.
 */
import { useEffect, useMemo, useState } from "react";
import { useSearchParams, Link } from "react-router-dom";
import { AdminLayout } from "../components/AdminLayout";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import { Save, ShieldCheck, Info, FileSearch } from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import { getServicesAll, getVehicleTypesAll } from "@/modules/shuttle/data/repository";
import {
  fetchTierAccessMatrix,
  saveVehicleTierAccess,
} from "@/modules/shuttle/data/tierAccess";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";

type Matrix = Record<string, Record<string, boolean>>;

const AdminTierAccess = () => {
  const { toast } = useToast();
  const [params] = useSearchParams();
  const highlightVehicle = params.get("vehicle");
  const highlightTier = params.get("tier");

  const vehicles = getVehicleTypesAll();
  const services = getServicesAll();

  const [matrix, setMatrix] = useState<Matrix>({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const m = await fetchTierAccessMatrix();
        if (!active) return;
        // Backfill missing combos as `false` so toggles are explicit
        const filled: Matrix = {};
        vehicles.forEach((v) => {
          filled[v.id] = {};
          services.forEach((s) => {
            filled[v.id][s.tier] = m[v.id]?.[s.tier] ?? false;
          });
        });
        setMatrix(filled);
      } catch (err: any) {
        toast({
          title: "Gagal memuat matriks",
          description: err?.message ?? "Cek koneksi cloud.",
          variant: "destructive",
        });
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const toggle = (vehicleId: string, tier: string, value: boolean) => {
    setMatrix((prev) => ({
      ...prev,
      [vehicleId]: { ...(prev[vehicleId] ?? {}), [tier]: value },
    }));
    setDirty(true);
  };

  const handleSave = async () => {
    if (!dirty || saving) return;
    setSaving(true);
    const res = await saveVehicleTierAccess(matrix);
    setSaving(false);
    if (!res.ok) {
      toast({
        title: "Gagal menyimpan",
        description:
          res.error?.code === "42501"
            ? "Login admin diperlukan."
            : res.error?.message ?? "Terjadi kesalahan.",
        variant: "destructive",
      });
      return;
    }
    setDirty(false);
    toast({ title: "Tersimpan", description: "Akses tier diperbarui dan disinkronkan." });
  };

  const enabledCount = useMemo(() => {
    let n = 0;
    Object.values(matrix).forEach((tiers) =>
      Object.values(tiers).forEach((v) => v && n++),
    );
    return n;
  }, [matrix]);

  return (
    <AdminLayout title="Tier Access">
      <div className="space-y-4 max-w-5xl mx-auto">
        <div className="flex items-center justify-between flex-wrap gap-2">
          <div>
            <h2 className="font-semibold flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-primary" /> Matriks Akses Kendaraan × Service
            </h2>
            <p className="text-xs text-muted-foreground">
              Centang kombinasi yang boleh dipilih customer. {enabledCount} kombinasi aktif.
            </p>
          </div>
          <div className="flex gap-2">
            <Button asChild variant="outline" size="sm">
              <Link to="/admin/shuttle/access-logs">
                <FileSearch className="h-4 w-4" /> Lihat log akses
              </Link>
            </Button>
            <Button size="sm" onClick={handleSave} disabled={!dirty || saving}>
              <Save className="h-4 w-4" /> {saving ? "Menyimpan…" : "Simpan"}
            </Button>
          </div>
        </div>

        <div className="rounded-md border border-primary/30 bg-primary/5 p-3 text-xs flex items-start gap-2">
          <Info className="h-4 w-4 text-primary shrink-0 mt-0.5" />
          <span>
            Kalau OFF, kendaraan tidak muncul di tier tersebut dan booking ditolak server
            (defense in depth via trigger DB). Perubahan langsung sinkron ke customer.
          </span>
        </div>

        <Card className="overflow-hidden">
          {loading ? (
            <div className="p-8 text-center text-sm text-muted-foreground">Memuat matriks…</div>
          ) : vehicles.length === 0 || services.length === 0 ? (
            <div className="p-8 text-center text-sm text-muted-foreground">
              Tambah kendaraan & service dulu sebelum mengatur akses.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-muted/40 border-b">
                  <tr>
                    <th className="text-left p-3 font-semibold sticky left-0 bg-muted/40 z-10">
                      Kendaraan
                    </th>
                    {services.map((s) => (
                      <th
                        key={s.tier}
                        className={`text-center p-3 font-semibold whitespace-nowrap ${
                          highlightTier === s.tier ? "bg-accent/20" : ""
                        }`}
                      >
                        <div className="flex flex-col items-center gap-0.5">
                          <span>{s.label}</span>
                          <Badge variant="outline" className="text-[10px] font-mono">
                            {s.tier}
                          </Badge>
                        </div>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {vehicles.map((v) => (
                    <tr
                      key={v.id}
                      className={`border-b hover:bg-muted/20 ${
                        highlightVehicle === v.id ? "bg-accent/10" : ""
                      }`}
                    >
                      <td className="p-3 sticky left-0 bg-card z-10">
                        <div className="flex items-center gap-2">
                          <span className="font-medium">{v.label}</span>
                          {v.active === false && (
                            <Badge variant="secondary" className="text-[10px]">
                              nonaktif
                            </Badge>
                          )}
                        </div>
                        <p className="text-[11px] text-muted-foreground">{v.vehicleName}</p>
                      </td>
                      {services.map((s) => {
                        const enabled = matrix[v.id]?.[s.tier] ?? false;
                        return (
                          <td key={s.tier} className="text-center p-3">
                            <TooltipProvider delayDuration={200}>
                              <Tooltip>
                                <TooltipTrigger asChild>
                                  <span className="inline-flex">
                                    <Switch
                                      checked={enabled}
                                      onCheckedChange={(val) => toggle(v.id, s.tier, val)}
                                    />
                                  </span>
                                </TooltipTrigger>
                                <TooltipContent>
                                  <p className="text-xs">
                                    {enabled ? "Diizinkan" : "Tidak diizinkan"} — {v.label} di{" "}
                                    {s.label}
                                  </p>
                                </TooltipContent>
                              </Tooltip>
                            </TooltipProvider>
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>

        {dirty && (
          <p className="text-xs text-muted-foreground text-right">
            Ada perubahan belum disimpan.
          </p>
        )}
      </div>
    </AdminLayout>
  );
};

export default AdminTierAccess;
