-- Jalankan SQL ini di Supabase Dashboard -> SQL Editor -> New Query
CREATE TABLE IF NOT EXISTS public.bnm_app_state (
  id TEXT PRIMARY KEY DEFAULT 'main',
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Aktifkan Row Level Security (RLS)
ALTER TABLE public.bnm_app_state ENABLE ROW LEVEL SECURITY;

-- Disarankan memakai SUPABASE_SERVICE_ROLE_KEY di Environment Variables Vercel (otomatis bypass RLS).
-- Policy di bawah ini opsional jika Anda memakai SUPABASE_ANON_KEY:
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'bnm_app_state' AND policyname = 'bnm_state_all_access'
  ) THEN
    CREATE POLICY bnm_state_all_access ON public.bnm_app_state
      FOR ALL
      USING (true)
      WITH CHECK (true);
  END IF;
END $$;
