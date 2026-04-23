/**
 * Admin → Vehicle Access Logs
 *
 * Read-only audit viewer for `vehicle_access_logs`. Filter by date range,
 * vehicle, tier, action, and allowed/denied. Includes an admin-triggered
 * "purge >90 days" using the `purge_vehicle_access_logs` RPC.
 */
import { useEffect, useMemo, useState } from "react";
import { AdminLayout } from "../components/AdminLayout";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { FileSearch, Trash2, RefreshCw, ChevronLeft, ChevronRight } from "lucide-react";
import { format, subDays } from "date-fns";
import { useToast } from "@/hooks/use-toast";
import { supabase } from "@/integrations/supabase/client";
import { getServicesAll, getVehicleTypesAll } from "@/modules/shuttle/data/repository";
import { purgeOldAccessLogs } from "@/modules/shuttle/data/tierAccess";

interface LogRow {
  id: string;
  user_id: string | null;
  vehicle_id: string;
  tier: string;
  action: string;
  allowed: boolean;
  reason: string | null;
  created_at: string;
}

const PAGE_SIZE = 50;

const AdminAccessLogs = () => {
  const { toast } = useToast();
  const vehicles = getVehicleTypesAll();
  const services = getServicesAll();

  const today = format(new Date(), "yyyy-MM-dd");
  const weekAgo = format(subDays(new Date(), 7), "yyyy-MM-dd");

  const [from, setFrom] = useState(weekAgo);
  const [to, setTo] = useState(today);
  const [vehicleFilter, setVehicleFilter] = useState<string>("all");
  const [tierFilter, setTierFilter] = useState<string>("all");
  const [actionFilter, setActionFilter] = useState<string>("all");
  const [allowedFilter, setAllowedFilter] = useState<string>("all");
  const [page, setPage] = useState(0);

  const [rows, setRows] = useState<LogRow[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [purging, setPurging] = useState(false);

  const load = async () => {
    setLoading(true);
    let q = supabase
      .from("vehicle_access_logs")
      .select("*", { count: "exact" })
      .gte("created_at", `${from}T00:00:00.000Z`)
      .lte("created_at", `${to}T23:59:59.999Z`)
      .order("created_at", { ascending: false })
      .range(page * PAGE_SIZE, page * PAGE_SIZE + PAGE_SIZE - 1);

    if (vehicleFilter !== "all") q = q.eq("vehicle_id", vehicleFilter);
    if (tierFilter !== "all") q = q.eq("tier", tierFilter);
    if (actionFilter !== "all") q = q.eq("action", actionFilter);
    if (allowedFilter !== "all") q = q.eq("allowed", allowedFilter === "allowed");

    const { data, count, error } = await q;
    setLoading(false);
    if (error) {
      toast({
        title: "Gagal memuat log",
        description: error.message,
        variant: "destructive",
      });
      return;
    }
    setRows((data as LogRow[]) || []);
    setTotal(count ?? 0);
  };

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [from, to, vehicleFilter, tierFilter, actionFilter, allowedFilter, page]);

  const handlePurge = async () => {
    setPurging(true);
    try {
      const n = await purgeOldAccessLogs(90);
      toast({ title: "Purge selesai", description: `${n} baris dihapus (>90 hari).` });
      void load();
    } catch (err: any) {
      toast({
        title: "Gagal purge",
        description: err?.message ?? "Cek hak admin.",
        variant: "destructive",
      });
    } finally {
      setPurging(false);
    }
  };

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const vehicleLabel = useMemo(
    () => Object.fromEntries(vehicles.map((v) => [v.id, v.label])),
    [vehicles],
  );

  return (
    <AdminLayout title="Access Logs">
      <div className="space-y-4 max-w-6xl mx-auto">
        <div className="flex items-center justify-between flex-wrap gap-2">
          <div>
            <h2 className="font-semibold flex items-center gap-2">
              <FileSearch className="h-4 w-4 text-primary" /> Audit Akses Kendaraan
            </h2>
            <p className="text-xs text-muted-foreground">
              {total.toLocaleString("id-ID")} kejadian dalam rentang ini.
            </p>
          </div>
          <div className="flex gap-2">
            <Button variant="outline" size="sm" onClick={() => load()} disabled={loading}>
              <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} /> Refresh
            </Button>
            <AlertDialog>
              <AlertDialogTrigger asChild>
                <Button variant="outline" size="sm" disabled={purging}>
                  <Trash2 className="h-4 w-4" /> Purge &gt;90 hari
                </Button>
              </AlertDialogTrigger>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>Hapus log lama?</AlertDialogTitle>
                  <AlertDialogDescription>
                    Semua entri log lebih dari 90 hari akan dihapus permanen.
                  </AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel>Batal</AlertDialogCancel>
                  <AlertDialogAction onClick={handlePurge}>Hapus</AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          </div>
        </div>

        <Card className="p-3 md:p-4">
          <div className="grid grid-cols-2 md:grid-cols-6 gap-3">
            <div>
              <Label className="text-xs">Dari</Label>
              <Input type="date" value={from} onChange={(e) => { setFrom(e.target.value); setPage(0); }} />
            </div>
            <div>
              <Label className="text-xs">Sampai</Label>
              <Input type="date" value={to} onChange={(e) => { setTo(e.target.value); setPage(0); }} />
            </div>
            <div>
              <Label className="text-xs">Kendaraan</Label>
              <Select value={vehicleFilter} onValueChange={(v) => { setVehicleFilter(v); setPage(0); }}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">Semua</SelectItem>
                  {vehicles.map((v) => (
                    <SelectItem key={v.id} value={v.id}>{v.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label className="text-xs">Tier</Label>
              <Select value={tierFilter} onValueChange={(v) => { setTierFilter(v); setPage(0); }}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">Semua</SelectItem>
                  {services.map((s) => (
                    <SelectItem key={s.tier} value={s.tier}>{s.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label className="text-xs">Aksi</Label>
              <Select value={actionFilter} onValueChange={(v) => { setActionFilter(v); setPage(0); }}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">Semua</SelectItem>
                  <SelectItem value="view_list">view_list</SelectItem>
                  <SelectItem value="view_detail">view_detail</SelectItem>
                  <SelectItem value="attempt_book">attempt_book</SelectItem>
                  <SelectItem value="denied">denied</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label className="text-xs">Status</Label>
              <Select value={allowedFilter} onValueChange={(v) => { setAllowedFilter(v); setPage(0); }}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">Semua</SelectItem>
                  <SelectItem value="allowed">Allowed</SelectItem>
                  <SelectItem value="denied">Denied</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
        </Card>

        <Card className="overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-muted/40 border-b">
                <tr>
                  <th className="text-left p-3 font-semibold whitespace-nowrap">Waktu</th>
                  <th className="text-left p-3 font-semibold">User</th>
                  <th className="text-left p-3 font-semibold">Kendaraan</th>
                  <th className="text-left p-3 font-semibold">Tier</th>
                  <th className="text-left p-3 font-semibold">Aksi</th>
                  <th className="text-left p-3 font-semibold">Status</th>
                  <th className="text-left p-3 font-semibold">Reason</th>
                </tr>
              </thead>
              <tbody>
                {loading && rows.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="p-8 text-center text-muted-foreground">Memuat…</td>
                  </tr>
                ) : rows.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="p-8 text-center text-muted-foreground">Tidak ada log.</td>
                  </tr>
                ) : (
                  rows.map((r) => (
                    <tr key={r.id} className="border-b hover:bg-muted/20">
                      <td className="p-3 whitespace-nowrap text-xs">
                        {format(new Date(r.created_at), "dd MMM yyyy HH:mm:ss")}
                      </td>
                      <td className="p-3 font-mono text-xs truncate max-w-[140px]">
                        {r.user_id ? r.user_id.slice(0, 8) + "…" : <span className="text-muted-foreground">guest</span>}
                      </td>
                      <td className="p-3">{vehicleLabel[r.vehicle_id] ?? r.vehicle_id}</td>
                      <td className="p-3"><Badge variant="outline" className="text-[10px]">{r.tier}</Badge></td>
                      <td className="p-3"><Badge variant="secondary" className="text-[10px]">{r.action}</Badge></td>
                      <td className="p-3">
                        {r.allowed ? (
                          <Badge className="bg-success text-success-foreground text-[10px]">allowed</Badge>
                        ) : (
                          <Badge variant="destructive" className="text-[10px]">denied</Badge>
                        )}
                      </td>
                      <td className="p-3 text-xs text-muted-foreground">{r.reason ?? "-"}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
          <div className="flex items-center justify-between p-3 border-t">
            <span className="text-xs text-muted-foreground">
              Halaman {page + 1} dari {totalPages}
            </span>
            <div className="flex gap-1">
              <Button variant="outline" size="sm" disabled={page === 0} onClick={() => setPage((p) => Math.max(0, p - 1))}>
                <ChevronLeft className="h-4 w-4" />
              </Button>
              <Button variant="outline" size="sm" disabled={page + 1 >= totalPages} onClick={() => setPage((p) => p + 1)}>
                <ChevronRight className="h-4 w-4" />
              </Button>
            </div>
          </div>
        </Card>
      </div>
    </AdminLayout>
  );
};

export default AdminAccessLogs;
