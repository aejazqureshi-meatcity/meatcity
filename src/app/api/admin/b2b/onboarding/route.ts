import { NextResponse } from 'next/server';
import { getServiceSupabaseClient } from '@/lib/supabase/service';
import { getAuthMetadataMap } from '@/lib/b2b-onboarding/onboarding-service';

export const dynamic = 'force-dynamic';
export const fetchCache = 'force-no-store';

export async function GET() {
  try {
    const supabase = getServiceSupabaseClient();

    // Fetch all B2B accounts & orders without cache
    const [{ data: users, error }, { data: orders }, metaMap] = await Promise.all([
      supabase
        .from('users')
        .select('*')
        .eq('user_type', 'b2b')
        .order('created_at', { ascending: false }),
      supabase.from('orders').select('customer_id, user_id, id, total, status'),
      getAuthMetadataMap(supabase),
    ]);

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    const orderCountMap: Record<string, number> = {};
    const totalSpentMap: Record<string, number> = {};

    (orders || []).forEach(o => {
      if (o.status === 'Cancelled') return;
      const uid = o.customer_id || o.user_id;
      if (uid) {
        orderCountMap[uid] = (orderCountMap[uid] || 0) + 1;
        totalSpentMap[uid] = (totalSpentMap[uid] || 0) + (Number(o.total) || 0);
      }
    });

    const enrichedPartners = (users || []).map(u => {
      const meta = metaMap.get(u.id) || {};
      const promoConsent =
        u.whatsapp_promo_consent !== undefined ? u.whatsapp_promo_consent === true : meta.whatsapp_promo_consent === true;
      const accountConsent =
        u.whatsapp_account_consent !== undefined ? u.whatsapp_account_consent !== false : meta.whatsapp_account_consent !== false;
      const creditConsent =
        u.whatsapp_credit_consent !== undefined ? u.whatsapp_credit_consent !== false : meta.whatsapp_credit_consent !== false;
      const marketingConsent =
        u.whatsapp_marketing_consent !== undefined ? u.whatsapp_marketing_consent === true : meta.whatsapp_marketing_consent === true;

      return {
        ...u,
        hotel_name: u.hotel_name || meta.hotel_name || '',
        pincode: u.pincode || meta.pincode || '',
        expected_monthly_volume: u.expected_monthly_volume || meta.expected_monthly_volume || '',
        orderCount: orderCountMap[u.id] || 0,
        totalSpend: totalSpentMap[u.id] || 0,
        hasPlacedFirstOrder: (orderCountMap[u.id] || 0) > 0,
        whatsapp_account_consent: accountConsent,
        whatsapp_credit_consent: creditConsent,
        whatsapp_promo_consent: promoConsent,
        whatsapp_marketing_consent: marketingConsent,
      };
    });

    return NextResponse.json({
      success: true,
      count: enrichedPartners.length,
      partners: enrichedPartners,
    });
  } catch (err: any) {
    console.error('[API /api/admin/b2b/onboarding] Error:', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
