import { NextResponse } from 'next/server';
import { verifyAdminSession } from '@/lib/auth-server';
import { getServiceSupabaseClient } from '@/lib/supabase/service';
import { getAuthMetadataMap } from '@/lib/b2b-onboarding/onboarding-service';

export const dynamic = 'force-dynamic';
export const fetchCache = 'force-no-store';

export async function GET(request: Request) {
  try {
    const auth = await verifyAdminSession(request);
    if (!auth.authorized) {
      return NextResponse.json({ error: auth.error || 'Admin authorization required' }, { status: auth.status || 401 });
    }

    const supabase = getServiceSupabaseClient();

    const [{ data: users, error: uErr }, { data: latestRate }, metaMap] = await Promise.all([
      supabase.from('users').select('*').order('created_at', { ascending: false }),
      supabase
        .from('b2b_paper_rates')
        .select('current_rate, effective_date, status')
        .eq('status', 'published')
        .order('effective_date', { ascending: false })
        .limit(1)
        .maybeSingle(),
      getAuthMetadataMap(supabase),
    ]);

    if (uErr) {
      return NextResponse.json({ error: uErr.message }, { status: 500 });
    }

    const enrichedUsers = (users || []).map((u: any) => {
      const meta = metaMap.get(u.id) || {};
      return {
        ...u,
        hotel_name: u.hotel_name || meta.hotel_name || '',
        pincode: u.pincode || meta.pincode || '',
        expected_monthly_volume: u.expected_monthly_volume || meta.expected_monthly_volume || '',
        whatsapp_account_consent:
          u.whatsapp_account_consent !== undefined ? u.whatsapp_account_consent === true : meta.whatsapp_account_consent !== false,
        whatsapp_credit_consent:
          u.whatsapp_credit_consent !== undefined ? u.whatsapp_credit_consent === true : meta.whatsapp_credit_consent !== false,
        whatsapp_promo_consent:
          u.whatsapp_promo_consent !== undefined ? u.whatsapp_promo_consent === true : meta.whatsapp_promo_consent === true,
        whatsapp_marketing_consent:
          u.whatsapp_marketing_consent !== undefined ? u.whatsapp_marketing_consent === true : meta.whatsapp_marketing_consent === true,
      };
    });

    const b2cUsers = enrichedUsers.filter(u => u.user_type === 'b2c');
    const b2bUsers = enrichedUsers.filter(u => u.user_type === 'b2b');
    const approvedB2B = b2bUsers.filter(u => u.status === 'active' || u.status === 'approved');
    const pendingB2B = b2bUsers.filter(u => u.status === 'pending');
    const deliveryPartners = enrichedUsers.filter(u => u.user_type === 'delivery_partner');

    return NextResponse.json({
      success: true,
      users: enrichedUsers,
      counts: {
        totalB2C: b2cUsers.length,
        totalB2B: b2bUsers.length,
        approvedB2B: approvedB2B.length,
        pendingB2B: pendingB2B.length,
        totalRegisteredCustomers: b2cUsers.length + b2bUsers.length,
        deliveryPartners: deliveryPartners.length,
      },
      latestPublishedRate: latestRate || null,
    });
  } catch (err: any) {
    console.error('[API /api/admin/overview-metrics] Error:', err);
    return NextResponse.json({ error: err.message || 'Internal server error' }, { status: 500 });
  }
}
