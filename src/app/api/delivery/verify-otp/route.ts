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

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const { orderId, enteredOtp, partnerId } = body;

    if (!orderId || !enteredOtp) {
      return NextResponse.json(
        { error: 'Order ID and entered OTP are required.' },
        { status: 400 }
      );
    }

    const supabase = getServiceClient();

    // 1. Fetch order
    const { data: order, error: orderErr } = await supabase
      .from('orders')
      .select('*')
      .eq('id', orderId)
      .single();

    if (orderErr || !order) {
      return NextResponse.json(
        { error: 'Order not found.' },
        { status: 404 }
      );
    }

    // 2. Strict OTP Reuse Prevention
    if (order.status === 'Delivered' || order.delivery_status === 'delivered') {
      return NextResponse.json(
        { error: 'Order has already been delivered. Delivery OTP cannot be reused.' },
        { status: 400 }
      );
    }

    // 3. Parse attempt history from rider_notes
    let meta: { attempts: number; locked: boolean; verified_at?: string } = {
      attempts: 0,
      locked: false,
    };

    if (order.rider_notes) {
      try {
        const parsed = JSON.parse(order.rider_notes);
        if (typeof parsed === 'object' && parsed !== null) {
          meta = { ...meta, ...parsed };
        }
      } catch {
        // rider_notes was plain string; keep initial meta
      }
    }

    // 4. Rate-limiting / brute-force lockout check (5 attempts)
    if (meta.attempts >= 5 || meta.locked) {
      return NextResponse.json(
        {
          error: 'Maximum 5 verification attempts exceeded. Order is locked for security. Please contact MeatCity support or admin.',
          locked: true,
          remainingAttempts: 0,
        },
        { status: 403 }
      );
    }

    // 5. Handle legacy test orders with null OTP
    let expectedOtp = order.delivery_otp ? String(order.delivery_otp).trim() : '';
    if (!expectedOtp) {
      expectedOtp = String(Math.floor(1000 + Math.random() * 9000));
      await supabase
        .from('orders')
        .update({ delivery_otp: expectedOtp })
        .eq('id', order.id);
    }

    const cleanEntered = String(enteredOtp).replace(/\s+/g, '').trim();
    const cleanExpected = expectedOtp.replace(/\s+/g, '').trim();

    // 6. Verify OTP
    if (cleanEntered !== cleanExpected) {
      const nextAttempts = (meta.attempts || 0) + 1;
      const isLocked = nextAttempts >= 5;
      const remainingAttempts = Math.max(0, 5 - nextAttempts);

      meta.attempts = nextAttempts;
      meta.locked = isLocked;

      await supabase
        .from('orders')
        .update({ rider_notes: JSON.stringify(meta) })
        .eq('id', order.id);

      return NextResponse.json(
        {
          error: isLocked
            ? 'Incorrect OTP entered 5 times. Verification locked. Contact administrator.'
            : `Incorrect OTP. ${remainingAttempts} attempt(s) remaining.`,
          locked: isLocked,
          remainingAttempts,
        },
        { status: 400 }
      );
    }

    // 7. Successful OTP verification:
    // Settle payment if COD, mark delivered, and CLEAR delivery_otp to prevent reuse.
    const isCod = String(order.payment_method || '').toLowerCase().includes('cash') ||
                  String(order.payment_method || '').toLowerCase() === 'cod';

    const updatedPaymentStatus = isCod ? 'Paid' : (order.payment_status || 'Paid');
    const nowIso = new Date().toISOString();

    const auditNotes = JSON.stringify({
      otp_verified: true,
      verified_at: nowIso,
      partner_id: partnerId || order.delivery_partner_id || 'unassigned',
      attempts: 0,
      locked: false,
    });

    const { error: updateErr } = await supabase
      .from('orders')
      .update({
        status: 'Delivered',
        delivery_status: 'delivered',
        delivery_otp: null, // Strictly cleared so it can never be reused
        payment_status: updatedPaymentStatus,
        rider_notes: auditNotes,
      })
      .eq('id', order.id);

    if (updateErr) {
      console.error('[API Delivery OTP Verify] Update order failed:', updateErr);
      return NextResponse.json(
        { error: 'Failed to update order status: ' + updateErr.message },
        { status: 500 }
      );
    }

    // 8. Trigger Loyalty Points Award for completed order
    try {
      if (order.user_id) {
        const netMerchandise = Math.max(0, Number(order.subtotal || order.total || 0) - Number(order.discount || 0));
        // Earn 2 points per ₹100 eligible merchandise: Math.floor(netMerchandise * 0.02)
        const earnedPoints = Math.floor(netMerchandise * 0.02);

        if (earnedPoints > 0) {
          // Check if customer has a loyalty account
          const { data: loyaltyAccount } = await supabase
            .from('loyalty_accounts')
            .select('id, points_balance, lifetime_points_earned')
            .eq('user_id', order.user_id)
            .single();

          if (loyaltyAccount) {
            const newBal = (loyaltyAccount.points_balance || 0) + earnedPoints;
            const newLife = (loyaltyAccount.lifetime_points_earned || 0) + earnedPoints;

            await supabase
              .from('loyalty_accounts')
              .update({
                points_balance: newBal,
                lifetime_points_earned: newLife,
                total_orders_completed: (order.total_orders_completed || 0) + 1,
              })
              .eq('id', loyaltyAccount.id);

            await supabase.from('loyalty_points_ledger').insert({
              account_id: loyaltyAccount.id,
              user_id: order.user_id,
              order_id: order.id,
              points: earnedPoints,
              transaction_type: 'earn',
              reason: `Earned ${earnedPoints} points on delivered order #${order.id.slice(0, 8)}`,
              created_at: nowIso,
            });
          }
        }
      }
    } catch (loyaltyErr) {
      console.error('[API Delivery OTP Verify] Loyalty award notice:', loyaltyErr);
    }

    return NextResponse.json({
      success: true,
      message: 'Order verified and delivered successfully!',
      deliveredAt: nowIso,
    });
  } catch (err: any) {
    console.error('[API Delivery OTP Verify] Unexpected error:', err);
    return NextResponse.json(
      { error: err.message || 'Internal server error during verification.' },
      { status: 500 }
    );
  }
}
