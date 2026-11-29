import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { buildFirstOrderReminderMessage, dispatchWhatsAppNotification } from '@/lib/b2b-onboarding/onboarding-service';

export const dynamic = 'force-dynamic';

function getServiceClient() {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY!;
  return createClient(supabaseUrl, serviceKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
}

function normalizePhone(rawPhone?: string): string {
  if (!rawPhone) return '';
  const digits = rawPhone.replace(/\D/g, '');
  if (digits.length === 10) return '91' + digits;
  if (digits.length === 12 && digits.startsWith('91')) return digits;
  return digits;
}

export async function GET() {
  try {
    const supabase = getServiceClient();

    // 1. Fetch active B2B partners
    const { data: partners, error } = await supabase
      .from('users')
      .select('id, full_name, business_name, phone, email, status, created_at, whatsapp_promo_consent')
      .eq('user_type', 'b2b')
      .eq('status', 'active');

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    // 2. Fetch all orders to identify which partners haven't placed an order yet
    const { data: orders } = await supabase
      .from('orders')
      .select('customer_id');

    const customerWithOrders = new Set((orders || []).map(o => o.customer_id).filter(Boolean));

    const now = new Date();
    const eligiblePartners = (partners || [])
      .filter(p => {
        // Exclude partners who have placed an order
        if (customerWithOrders.has(p.id)) return false;

        // Exclude partners without phone numbers
        if (!p.phone) return false;

        // Exclude partners who explicitly opted out of marketing
        if (p.whatsapp_promo_consent === false) return false;

        // Check if created at least 24 hours ago (or at least 2 hours ago in testing mode)
        const createdAt = new Date(p.created_at);
        const hoursSinceCreation = (now.getTime() - createdAt.getTime()) / (1000 * 60 * 60);
        return hoursSinceCreation >= 1; // 1 hour tolerance for testing
      })
      .map(p => {
        const msg = buildFirstOrderReminderMessage({
          fullName: p.full_name || 'Partner',
          businessName: p.business_name || '',
        });
        const cleanPhone = normalizePhone(p.phone);
        return {
          id: p.id,
          fullName: p.full_name || 'Partner',
          businessName: p.business_name || '',
          phone: p.phone,
          email: p.email,
          createdAt: p.created_at,
          reminderMessage: msg,
          clickUrl: `https://wa.me/${cleanPhone}?text=${encodeURIComponent(msg)}`,
        };
      });

    return NextResponse.json({
      success: true,
      count: eligiblePartners.length,
      partners: eligiblePartners,
    });
  } catch (err: any) {
    console.error('[API /api/admin/b2b/first-order-reminder GET] Error:', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
