import { NextResponse } from 'next/server';
import { verifyAdminSession } from '@/lib/auth-server';
import { approveB2BPartnerAccount } from '@/lib/b2b-onboarding/onboarding-service';
import { notifyB2BApproval } from '@/lib/telegram/business-assistant';
import { getServiceSupabaseClient } from '@/lib/supabase/service';

export const dynamic = 'force-dynamic';
export const fetchCache = 'force-no-store';

export async function POST(request: Request) {
  try {
    const auth = await verifyAdminSession(request);
    if (!auth.authorized) {
      return NextResponse.json({ error: auth.error || 'Admin authorization required' }, { status: auth.status || 401 });
    }

    const body = await request.json();
    const { userId, creditLimit } = body;

    if (!userId) {
      return NextResponse.json({ error: 'Missing userId parameter' }, { status: 400 });
    }

    const result = await approveB2BPartnerAccount(userId, 'Admin Panel');

    // If a custom credit limit was supplied, update it safely (preserving existing outstanding_balance)
    if (creditLimit && typeof creditLimit === 'number' && creditLimit > 0) {
      const supabase = getServiceSupabaseClient();
      const outstanding = Number(result.user?.outstanding_balance) || 0;
      const newAvail = Math.max(0, creditLimit - outstanding);
      await supabase
        .from('users')
        .update({
          credit_limit: creditLimit,
          credit_available: newAvail,
        })
        .eq('id', userId);
      result.user.credit_limit = creditLimit;
      result.user.credit_available = newAvail;
    }

    // Trigger Telegram Business Assistant notification to Owner (idempotent, tracked, bounded retries)
    let telegramResult: any = null;
    if (!result.alreadyApproved) {
      try {
        telegramResult = await notifyB2BApproval({
          id: userId,
          business_name: result.user?.business_name,
          full_name: result.user?.full_name,
          phone: result.user?.phone,
          credit_limit: result.user?.credit_limit || creditLimit || 2500,
        });
      } catch (teleErr: any) {
        console.warn('[Telegram Business Assistant] Approval alert notice:', teleErr);
        telegramResult = { success: false, error: teleErr?.message || 'Telegram dispatch exception' };
      }
    }

    return NextResponse.json({
      ...result,
      success: true,
      telegramResult,
      message: result.alreadyApproved
        ? 'Partner is already approved and active.'
        : 'Partner approved successfully. Credit allocated and notifications queued.',
    });
  } catch (err: any) {
    console.error('[API /api/admin/b2b/approve] Error:', err);
    return NextResponse.json({ error: err.message || 'Approval failed' }, { status: 500 });
  }
}
