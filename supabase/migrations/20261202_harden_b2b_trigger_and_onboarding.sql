-- Migration: 20261202_harden_b2b_trigger_and_onboarding.sql
-- Purpose:
--   1. Update handle_new_user() trigger default from ₹50,000 to ₹2,500 for B2B registrations
--      and prevent self-signup privilege escalation via client raw_user_meta_data.
--   2. Add B2B WhatsApp consent columns and onboarding audit log table safely (IF NOT EXISTS).
--   3. Create dedicated RLS-protected telegram_business_events table for notification reliability.
-- Safety: Does NOT alter or reset any existing customer credit limits, balances, payments, or ledgers.

-- 1. Harden handle_new_user() trigger function (₹2,500 initial B2B limit, strict role allowlist)
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger AS $$
DECLARE
  requested_type text := COALESCE(new.raw_user_meta_data->>'user_type', 'b2c');
  safe_user_type text := CASE WHEN requested_type = 'b2b' THEN 'b2b' ELSE 'b2c' END;
  safe_status text := CASE WHEN safe_user_type = 'b2b' THEN 'pending' ELSE 'active' END;
  initial_limit numeric := CASE WHEN safe_user_type = 'b2b' THEN 2500 ELSE 0 END;
BEGIN
  INSERT INTO public.users (
    id, email, full_name, phone, user_type, status,
    business_name, gst_number, fssai_license, shop_address, referral_code,
    credit_limit, credit_used, credit_available, outstanding_balance
  )
  VALUES (
    new.id,
    new.email,
    COALESCE(new.raw_user_meta_data->>'full_name', ''),
    COALESCE(new.raw_user_meta_data->>'phone', ''),
    safe_user_type,
    safe_status,
    COALESCE(new.raw_user_meta_data->>'business_name', ''),
    COALESCE(new.raw_user_meta_data->>'gst_number', ''),
    COALESCE(new.raw_user_meta_data->>'fssai_license', ''),
    COALESCE(new.raw_user_meta_data->>'address', ''),
    COALESCE(new.raw_user_meta_data->>'referral_code', ''),
    initial_limit,
    0,
    initial_limit,
    0
  )
  ON CONFLICT (id) DO UPDATE SET
    email = EXCLUDED.email,
    full_name = CASE WHEN EXCLUDED.full_name <> '' THEN EXCLUDED.full_name ELSE public.users.full_name END,
    phone = CASE WHEN EXCLUDED.phone <> '' THEN EXCLUDED.phone ELSE public.users.phone END;

  RETURN new;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

-- 2. Apply B2B onboarding consent columns cleanly (non-destructive, defaults false)
ALTER TABLE public.users
ADD COLUMN IF NOT EXISTS hotel_name TEXT,
ADD COLUMN IF NOT EXISTS pincode TEXT,
ADD COLUMN IF NOT EXISTS expected_monthly_volume TEXT,
ADD COLUMN IF NOT EXISTS whatsapp_account_consent BOOLEAN DEFAULT false,
ADD COLUMN IF NOT EXISTS whatsapp_credit_consent BOOLEAN DEFAULT false,
ADD COLUMN IF NOT EXISTS whatsapp_promo_consent BOOLEAN DEFAULT false,
ADD COLUMN IF NOT EXISTS whatsapp_marketing_consent BOOLEAN DEFAULT false,
ADD COLUMN IF NOT EXISTS whatsapp_consent_timestamp TIMESTAMPTZ DEFAULT now();

-- Backfill hotel_name, pincode, expected_monthly_volume & explicit consent choices from auth.users.raw_user_meta_data
-- Strictly preserves existing values and NEVER auto-subscribes anyone to promotional messages.
UPDATE public.users u
SET
  hotel_name = COALESCE(NULLIF(u.hotel_name, ''), NULLIF(au.raw_user_meta_data->>'hotel_name', '')),
  pincode = COALESCE(NULLIF(u.pincode, ''), NULLIF(au.raw_user_meta_data->>'pincode', '')),
  expected_monthly_volume = COALESCE(NULLIF(u.expected_monthly_volume, ''), NULLIF(au.raw_user_meta_data->>'expected_monthly_volume', '')),
  whatsapp_account_consent = COALESCE((au.raw_user_meta_data->>'whatsapp_account_consent')::boolean, u.whatsapp_account_consent, false),
  whatsapp_credit_consent = COALESCE((au.raw_user_meta_data->>'whatsapp_credit_consent')::boolean, u.whatsapp_credit_consent, false),
  whatsapp_promo_consent = COALESCE((au.raw_user_meta_data->>'whatsapp_promo_consent')::boolean, u.whatsapp_promo_consent, false),
  whatsapp_marketing_consent = COALESCE((au.raw_user_meta_data->>'whatsapp_marketing_consent')::boolean, u.whatsapp_marketing_consent, false)
FROM auth.users au
WHERE u.id = au.id;

-- 3. Create b2b_onboarding_logs with strict RLS (service_role & admin only)
CREATE TABLE IF NOT EXISTS public.b2b_onboarding_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID REFERENCES public.users(id) ON DELETE CASCADE,
  recipient_phone TEXT NOT NULL,
  notification_type TEXT NOT NULL,
  channel TEXT NOT NULL,
  status TEXT NOT NULL,
  message_text TEXT,
  click_url TEXT,
  error_message TEXT,
  created_at TIMESTAMPTZ DEFAULT now(),
  sent_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_b2b_onboarding_logs_user_id ON public.b2b_onboarding_logs(user_id);
CREATE INDEX IF NOT EXISTS idx_b2b_onboarding_logs_type ON public.b2b_onboarding_logs(notification_type);

ALTER TABLE public.b2b_onboarding_logs ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE tablename = 'b2b_onboarding_logs' AND policyname = 'service_role_all_onboarding_logs'
  ) THEN
    CREATE POLICY service_role_all_onboarding_logs ON public.b2b_onboarding_logs
      FOR ALL TO service_role USING (true) WITH CHECK (true);
  END IF;
END $$;

-- 4. Dedicated admin-only Telegram delivery tracking table (replaces admin_settings fallback when approved)
CREATE TABLE IF NOT EXISTS public.telegram_business_events (
  event_key TEXT PRIMARY KEY,
  event_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  status TEXT NOT NULL,
  message_id BIGINT,
  error_message TEXT,
  attempts INTEGER DEFAULT 1,
  updated_at TIMESTAMPTZ DEFAULT now()
);

ALTER TABLE public.telegram_business_events ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE tablename = 'telegram_business_events' AND policyname = 'service_role_all_tele_biz_events'
  ) THEN
    CREATE POLICY service_role_all_tele_biz_events ON public.telegram_business_events
      FOR ALL TO service_role USING (true) WITH CHECK (true);
  END IF;
END $$;
