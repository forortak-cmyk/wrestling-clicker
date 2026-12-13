CREATE TABLE public.withdrawal_contact (
  withdrawal_id bigint PRIMARY KEY REFERENCES public.withdrawals(id) ON DELETE CASCADE,
  status text NOT NULL CHECK (status IN ('sending','accepted','fallback','unknown')),
  created_at timestamptz NOT NULL DEFAULT now(),
  dismissed_at timestamptz
);
ALTER TABLE public.withdrawal_contact ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.withdrawal_contact FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.withdrawal_contact TO service_role;
