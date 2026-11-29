import { NextResponse } from 'next/server';
import { approveB2BPartnerAccount } from '@/lib/b2b-onboarding/onboarding-service';
import { notifyB2BApproval } from '@/lib/telegram/business-assistant';
import { createClient } from '@supabase/supabase-js';

export const dynamic = 'force-dynamic';

function getServiceClient() {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY!;
  return createClient(supabaseUrl, serviceKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
}

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const { userId, creditLimit } = body;

    if (!userId) {
      return NextResponse.json({ error: 'Missing userId parameter' }, { status: 400 });
    }

    const result = await approveB2BPartnerAccount(userId, 'Admin Panel');

    // If a custom credit limit was supplied, update it
    if (creditLimit && typeof creditLimit === 'number' && creditLimit > 0) {
      const supabase = getServiceClient();
      await supabase
        .from('users')
        .update({
          credit_limit: creditLimit,
          credit_available: creditLimit,
        })
        .eq('id', userId);
      result.user.credit_limit = creditLimit;
      result.user.credit_available = creditLimit;
    }

    // Trigger Telegram Business Assistant notification to Owner
    if (!result.alreadyApproved) {
      try {
        await notifyB2BApproval({
          id: userId,
          business_name: result.user?.business_name,
          full_name: result.user?.full_name,
          phone: result.user?.phone,
          credit_limit: result.user?.credit_limit || creditLimit || 50000,
        });
      } catch (teleErr) {
        console.warn('[Telegram Business Assistant] Approval alert notice:', teleErr);
      }
    }

    return NextResponse.json({
      success: true,
      message: result.alreadyApproved
        ? 'Partner is already approved and active.'
        : 'Partner approved successfully. Credit allocated and notifications queued.',
      ...result,
    });
  } catch (err: any) {
    console.error('[API /api/admin/b2b/approve] Error:', err);
    return NextResponse.json({ error: err.message || 'Approval failed' }, { status: 500 });
  }
}
