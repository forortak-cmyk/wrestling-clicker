SET LOCAL lock_timeout = '3s';
ALTER TABLE public.users
  ADD COLUMN acquisition_source text
  CHECK (acquisition_source IS NULL OR acquisition_source = 'tiktok');
