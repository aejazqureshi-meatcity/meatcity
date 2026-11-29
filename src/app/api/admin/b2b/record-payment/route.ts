import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { notifyPaymentReceived } from '@/lib/telegram/business-assistant';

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
    const { userId, amount, paymentType, remarks, utr, bankRef, paymentDate, collectionRequestId } = body;

    const numAmount = Number(amount);
    if (!userId || isNaN(numAmount) || numAmount <= 0) {
      return NextResponse.json({ error: 'Valid userId and positive amount are required.' }, { status: 400 });
    }

    const supabase = getServiceClient();

    // 1. Fetch current user balance
    const { data: user, error: userErr } = await supabase
      .from('users')
      .select('*')
      .eq('id', userId)
      .single();

    if (userErr || !user) {
      return NextResponse.json({ error: 'User not found in database.' }, { status: 404 });
    }

    const prevBalance = Number(user.outstanding_balance) || 0;
    const prevUsed = Number(user.credit_used) || 0;
    const limit = Number(user.credit_limit) || 50000;

    const newOutstanding = Math.max(0, prevBalance - numAmount);
    const newUsed = Math.max(0, prevUsed - numAmount);
    const newAvailable = Math.max(0, limit - newOutstanding);
    const payDateStr = paymentDate || new Date().toISOString().split('T')[0];

    // 2. Build ledger entry
    const desc = paymentType === 'cash'
      ? `Cash Payment - ${remarks || 'Received at Hub'}`
      : `Online Payment - UTR: ${utr || 'N/A'} (Bank: ${bankRef || 'N/A'})`;

    const ledgerEntry = {
      date: new Date().toISOString(),
      description: desc,
      debit: 0,
      credit: numAmount,
      balance: newOutstanding,
    };

    const updatedLedger = Array.isArray(user.ledger) ? [...user.ledger, ledgerEntry] : [ledgerEntry];

    // 3. Update database
    const { error: updateErr } = await supabase
      .from('users')
      .update({
        outstanding_balance: newOutstanding,
        credit_used: newUsed,
        credit_available: newAvailable,
        last_payment_date: payDateStr,
        ledger: updatedLedger,
      })
      .eq('id', userId);

    if (updateErr) {
      return NextResponse.json({ error: 'Failed to update user balances: ' + updateErr.message }, { status: 500 });
    }

    // 4. Update cash collection request if applicable
    if (collectionRequestId) {
      await supabase
        .from('cash_collection_requests')
        .update({ status: 'Processed' })
        .eq('id', collectionRequestId);
    }

    // 5. Send Telegram notification to Owner via Bot 2
    try {
      await notifyPaymentReceived({
        userId,
        business_name: user.business_name || user.full_name || 'Partner',
        owner_name: user.full_name,
        phone: user.phone,
        amount: numAmount,
        method: paymentType === 'cash' ? 'Cash Collection' : 'Online UPI/Bank Transfer',
        reference: utr || remarks || 'Cash Pickup',
        previous_balance: prevBalance,
        new_balance: newOutstanding,
        new_credit: newAvailable,
      });
    } catch (teleErr) {
      console.warn('[Telegram Business Assistant] Payment alert notice:', teleErr);
    }

    return NextResponse.json({
      success: true,
      message: 'Payment recorded and balance updated successfully.',
      updated: {
        outstanding_balance: newOutstanding,
        credit_available: newAvailable,
        credit_used: newUsed,
      },
    });
  } catch (err: any) {
    console.error('[API /api/admin/b2b/record-payment] Error:', err);
    return NextResponse.json({ error: err.message || 'Internal server error' }, { status: 500 });
  }
}
