-- Migration: 20261129_b2b_onboarding_and_whatsapp.sql
-- Description: Add WhatsApp consent preferences and onboarding audit logs for MeatCity B2B Wholesale

-- 1. Add consent columns to public.users safely
ALTER TABLE public.users 
ADD COLUMN IF NOT EXISTS whatsapp_account_consent BOOLEAN DEFAULT false,
ADD COLUMN IF NOT EXISTS whatsapp_credit_consent BOOLEAN DEFAULT false,
ADD COLUMN IF NOT EXISTS whatsapp_promo_consent BOOLEAN DEFAULT false,
ADD COLUMN IF NOT EXISTS whatsapp_marketing_consent BOOLEAN DEFAULT false,
ADD COLUMN IF NOT EXISTS whatsapp_consent_timestamp TIMESTAMPTZ DEFAULT now();

-- 2. Create b2b_onboarding_logs table for tracking communications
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

-- 3. Enable Row Level Security
ALTER TABLE public.b2b_onboarding_logs ENABLE ROW LEVEL SECURITY;

-- 4. Service role full access policy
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
