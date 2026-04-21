import { Link, useLocation, useNavigate } from "react-router-dom";
import { ShieldAlert, Home, ArrowLeft, LogIn } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { useAuth } from "@/shared/auth";

interface ForbiddenState {
  reason?: "role" | "verified" | "auth";
  requiredRole?: string;
  from?: string;
}

const roleLabel: Record<string, string> = {
  admin: "Admin",
  driver: "Driver",
  rider: "Customer",
};

const Forbidden = () => {
  const location = useLocation();
  const navigate = useNavigate();
  const { user, signOut } = useAuth();
  const state = (location.state ?? {}) as ForbiddenState;

  const reason = state.reason ?? "role";
  const requiredRole = state.requiredRole;

  const heading =
    reason === "verified"
      ? "Akun belum diverifikasi"
      : reason === "auth"
        ? "Login dibutuhkan"
        : "Akses ditolak";

  const description =
    reason === "verified"
      ? "Dokumen SIM/STNK Anda belum diverifikasi oleh admin. Lengkapi dokumen di halaman profil terlebih dahulu untuk melanjutkan."
      : reason === "auth"
        ? "Halaman ini hanya bisa diakses setelah Anda login."
        : `Halaman ini hanya untuk ${requiredRole ? roleLabel[requiredRole] ?? requiredRole : "pengguna dengan role tertentu"}. Akun Anda saat ini tidak memiliki akses.`;

  return (
    <div className="min-h-screen flex items-center justify-center bg-muted/30 p-6">
      <Card className="max-w-md w-full">
        <CardContent className="pt-8 pb-6 text-center space-y-5">
          <div className="mx-auto w-16 h-16 rounded-full bg-destructive/10 flex items-center justify-center">
            <ShieldAlert className="w-8 h-8 text-destructive" />
          </div>

          <div className="space-y-2">
            <p className="text-xs font-mono text-muted-foreground tracking-widest">ERROR 403</p>
            <h1 className="text-2xl font-bold">{heading}</h1>
            <p className="text-sm text-muted-foreground leading-relaxed">{description}</p>
          </div>

          {state.from && (
            <p className="text-xs text-muted-foreground bg-muted/50 rounded-md py-2 px-3 font-mono break-all">
              {state.from}
            </p>
          )}

          <div className="flex flex-col gap-2 pt-2">
            {reason === "verified" ? (
              <Button asChild className="w-full">
                <Link to="/driver/profile">
                  <ShieldAlert className="w-4 h-4" />
                  Lengkapi Dokumen
                </Link>
              </Button>
            ) : reason === "auth" ? (
              <Button asChild className="w-full">
                <Link to={`/auth${state.from ? `?from=${encodeURIComponent(state.from)}` : ""}`}>
                  <LogIn className="w-4 h-4" />
                  Login
                </Link>
              </Button>
            ) : null}

            <Button asChild variant="outline" className="w-full">
              <Link to="/">
                <Home className="w-4 h-4" />
                Kembali ke Home
              </Link>
            </Button>

            <Button variant="ghost" className="w-full" onClick={() => navigate(-1)}>
              <ArrowLeft className="w-4 h-4" />
              Halaman sebelumnya
            </Button>

            {user && reason === "role" && (
              <Button
                variant="link"
                size="sm"
                className="text-muted-foreground"
                onClick={async () => {
                  await signOut();
                  navigate("/auth", { replace: true });
                }}
              >
                Logout & login dengan akun lain
              </Button>
            )}
          </div>
        </CardContent>
      </Card>
    </div>
  );
};

export default Forbidden;
