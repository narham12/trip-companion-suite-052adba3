
-- 1. Tier access mapping table
CREATE TABLE public.vehicle_tier_access (
  vehicle_id text NOT NULL,
  tier text NOT NULL,
  enabled boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (vehicle_id, tier)
);

ALTER TABLE public.vehicle_tier_access ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Public can read vehicle_tier_access"
  ON public.vehicle_tier_access FOR SELECT
  USING (true);

CREATE POLICY "Admin insert vehicle_tier_access"
  ON public.vehicle_tier_access FOR INSERT
  TO authenticated
  WITH CHECK (has_role(auth.uid(), 'admin'::app_role));

CREATE POLICY "Admin update vehicle_tier_access"
  ON public.vehicle_tier_access FOR UPDATE
  TO authenticated
  USING (has_role(auth.uid(), 'admin'::app_role));

CREATE POLICY "Admin delete vehicle_tier_access"
  ON public.vehicle_tier_access FOR DELETE
  TO authenticated
  USING (has_role(auth.uid(), 'admin'::app_role));

CREATE TRIGGER set_vehicle_tier_access_updated_at
  BEFORE UPDATE ON public.vehicle_tier_access
  FOR EACH ROW EXECUTE FUNCTION public.tg_set_updated_at();

-- 2. Access logs table
CREATE TABLE public.vehicle_access_logs (
  id uuid NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  user_id uuid,
  vehicle_id text NOT NULL,
  tier text NOT NULL,
  action text NOT NULL,
  allowed boolean NOT NULL DEFAULT true,
  reason text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_vehicle_access_logs_created_at ON public.vehicle_access_logs (created_at DESC);
CREATE INDEX idx_vehicle_access_logs_vehicle_tier ON public.vehicle_access_logs (vehicle_id, tier);
CREATE INDEX idx_vehicle_access_logs_user_id ON public.vehicle_access_logs (user_id);

ALTER TABLE public.vehicle_access_logs ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Admin read all access logs"
  ON public.vehicle_access_logs FOR SELECT
  TO authenticated
  USING (has_role(auth.uid(), 'admin'::app_role));

CREATE POLICY "Users read own access logs"
  ON public.vehicle_access_logs FOR SELECT
  TO authenticated
  USING (user_id = auth.uid());

CREATE POLICY "Anyone can insert access log"
  ON public.vehicle_access_logs FOR INSERT
  TO public
  WITH CHECK (
    user_id IS NULL OR user_id = auth.uid()
  );

CREATE POLICY "Admin delete access logs"
  ON public.vehicle_access_logs FOR DELETE
  TO authenticated
  USING (has_role(auth.uid(), 'admin'::app_role));

-- 3. Seed mapping from existing tier_prices
INSERT INTO public.vehicle_tier_access (vehicle_id, tier, enabled)
SELECT vt.id, tier_key, true
FROM public.vehicle_types vt,
     LATERAL jsonb_object_keys(vt.tier_prices) AS tier_key
ON CONFLICT (vehicle_id, tier) DO NOTHING;

-- Also ensure all existing services have at least an entry per existing vehicle (default enabled=true to preserve current behaviour)
INSERT INTO public.vehicle_tier_access (vehicle_id, tier, enabled)
SELECT vt.id, s.tier, true
FROM public.vehicle_types vt
CROSS JOIN public.services s
ON CONFLICT (vehicle_id, tier) DO NOTHING;

-- 4. Validation trigger on shuttle_bookings
CREATE OR REPLACE FUNCTION public.validate_shuttle_booking_tier_access()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  is_allowed boolean;
BEGIN
  SELECT COALESCE(enabled, false) INTO is_allowed
  FROM public.vehicle_tier_access
  WHERE vehicle_id = NEW.vehicle_id AND tier = NEW.service_tier;

  IF NOT COALESCE(is_allowed, false) THEN
    INSERT INTO public.vehicle_access_logs (user_id, vehicle_id, tier, action, allowed, reason)
    VALUES (auth.uid(), NEW.vehicle_id, NEW.service_tier, 'attempt_book', false, 'vehicle_tier_not_allowed');
    RAISE EXCEPTION 'vehicle_tier_not_allowed: vehicle % is not available in tier %', NEW.vehicle_id, NEW.service_tier;
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER tg_validate_shuttle_booking_tier_access
  BEFORE INSERT ON public.shuttle_bookings
  FOR EACH ROW
  EXECUTE FUNCTION public.validate_shuttle_booking_tier_access();

-- 5. Purge function (admin-only callable)
CREATE OR REPLACE FUNCTION public.purge_vehicle_access_logs(_days integer DEFAULT 90)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  deleted_count integer;
BEGIN
  IF NOT has_role(auth.uid(), 'admin'::app_role) THEN
    RAISE EXCEPTION 'forbidden: admin role required';
  END IF;

  DELETE FROM public.vehicle_access_logs
  WHERE created_at < now() - (_days || ' days')::interval;

  GET DIAGNOSTICS deleted_count = ROW_COUNT;
  RETURN deleted_count;
END;
$$;

-- 6. Enable realtime so admin matrix changes propagate to customer UI
ALTER PUBLICATION supabase_realtime ADD TABLE public.vehicle_tier_access;
ALTER TABLE public.vehicle_tier_access REPLICA IDENTITY FULL;
