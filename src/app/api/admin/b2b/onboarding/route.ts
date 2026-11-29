import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';

export const dynamic = 'force-dynamic';

function getServiceClient() {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY!;
  return createClient(supabaseUrl, serviceKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
}

export async function GET() {
  try {
    const supabase = getServiceClient();

    // Fetch all B2B accounts
    const { data: users, error } = await supabase
      .from('users')
      .select('*')
      .eq('user_type', 'b2b')
      .order('created_at', { ascending: false });

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    // Fetch order counts for each user to track conversions
    const { data: orders } = await supabase
      .from('orders')
      .select('customer_id, id, total, status');

    const orderCountMap: Record<string, number> = {};
    const totalSpentMap: Record<string, number> = {};

    (orders || []).forEach(o => {
      if (o.customer_id) {
        orderCountMap[o.customer_id] = (orderCountMap[o.customer_id] || 0) + 1;
        totalSpentMap[o.customer_id] = (totalSpentMap[o.customer_id] || 0) + (o.total || 0);
      }
    });

    const enrichedPartners = (users || []).map(u => ({
      ...u,
      orderCount: orderCountMap[u.id] || 0,
      totalSpend: totalSpentMap[u.id] || 0,
      hasPlacedFirstOrder: (orderCountMap[u.id] || 0) > 0,
      whatsapp_account_consent: u.whatsapp_account_consent !== false,
      whatsapp_promo_consent: u.whatsapp_promo_consent === true,
    }));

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
