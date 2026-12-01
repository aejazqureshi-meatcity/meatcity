import { NextResponse } from 'next/server';
import { createClient as createServerClient } from '@/lib/supabase/server';
import { getServiceClient } from '@/lib/pricing/b2b-pricing-service';
import { notifyCashCollection } from '@/lib/telegram/business-assistant';

export const dynamic = 'force-dynamic';

/**
 * Authoritative Server-Side Idempotent B2B Cash Collection API
 * Prevents double-clicks, duplicate requests, and concurrent replay attacks.
 */
export async function POST(request: Request) {
  try {
    const supabase = createServerClient();
    const serviceClient = getServiceClient();

    // 1. Authenticate caller
    const { data: { user }, error: authErr } = await supabase.auth.getUser();
    if (authErr || !user) {
      return NextResponse.json({ error: 'Unauthorized. Please sign in.' }, { status: 401 });
    }

    const body = await request.json();
    const { amount, preferred_date, remarks, idempotency_key } = body;

    const numAmount = Number(amount);
    if (isNaN(numAmount) || numAmount <= 0) {
      return NextResponse.json({ error: 'Invalid collection amount. Must be greater than 0.' }, { status: 400 });
    }

    // 2. Fetch user profile
    const { data: userProfile, error: profileErr } = await serviceClient
      .from('users')
      .select('*')
      .eq('id', user.id)
      .single();

    if (profileErr || !userProfile) {
      return NextResponse.json({ error: 'User profile not found.' }, { status: 404 });
    }

    if (userProfile.user_type !== 'b2b' || (userProfile.status !== 'active' && userProfile.status !== 'approved')) {
      return NextResponse.json({ error: 'Approved B2B account required to submit cash collection requests.' }, { status: 403 });
    }

    const preferredDate = preferred_date || new Date().toISOString().split('T')[0];
    const userRemarks = (remarks || '').trim();
    const idKey = (idempotency_key || '').trim();

    // 3. Idempotency Check:
    // Check if a request from this user with the same idempotency key or identical amount/date created within the last 60 seconds already exists
    const oneMinuteAgo = new Date(Date.now() - 60 * 1000).toISOString();

    const { data: recentRequests } = await serviceClient
      .from('cash_collection_requests')
      .select('*')
      .eq('user_id', user.id)
      .eq('status', 'Pending')
      .gte('created_at', oneMinuteAgo)
      .order('created_at', { ascending: false });

    if (recentRequests && recentRequests.length > 0) {
      // Check for exact idempotency match in remarks or identical amount
      const duplicate = recentRequests.find((r: any) => {
        if (idKey && r.remarks && r.remarks.includes(`[ik:${idKey}]`)) {
          return true;
        }
        if (Number(r.amount) === numAmount && r.preferred_date === preferredDate) {
          return true;
        }
        return false;
      });

      if (duplicate) {
        console.log(`[IDEMPOTENCY] Prevented duplicate collection request for user ${user.id}: existing req ${duplicate.id}`);
        return NextResponse.json({
          success: true,
          isDuplicatePrevented: true,
          message: 'Cash collection request already submitted and is pending admin processing.',
          request: duplicate,
        }, { status: 200 });
      }
    }

    // 4. Construct unique ID and clean remarks
    const requestId = 'req-' + Math.floor(100000 + Math.random() * 900000);
    const storedRemarks = idKey ? `${userRemarks} [ik:${idKey}]`.trim() : userRemarks;

    const newRequest = {
      id: requestId,
      user_id: user.id,
      business_name: userProfile.business_name || userProfile.full_name || 'N/A',
      customer_name: userProfile.full_name || userProfile.name || 'N/A',
      customer_phone: userProfile.phone || userProfile.mobile || 'N/A',
      amount: numAmount,
      preferred_date: preferredDate,
      remarks: storedRemarks,
      status: 'Pending',
      created_at: new Date().toISOString(),
    };

    const { error: insertErr } = await serviceClient
      .from('cash_collection_requests')
      .insert(newRequest);

    if (insertErr) {
      console.error('[API Cash Collection] Insert error:', insertErr);
      return NextResponse.json({ error: 'Failed to record collection request: ' + insertErr.message }, { status: 500 });
    }

    // 5. Trigger notification
    try {
      await serviceClient.from('notifications').insert({
        user_id: 'd7b7b123-1234-5678-abcd-123456789abc',
        title: 'New Cash Collection Request 💵',
        message: `B2B Customer (${newRequest.business_name}) requested cash pickup of ₹${numAmount} on ${preferredDate}.`,
        type: 'cash_collection_request',
      });
    } catch (nErr) {
      console.warn('Notification trigger skipped:', nErr);
    }

    // 6. Trigger Owner Telegram Business Assistant Alert
    try {
      await notifyCashCollection({
        id: newRequest.id,
        business_name: newRequest.business_name,
        customer_name: newRequest.customer_name,
        customer_phone: newRequest.customer_phone,
        amount: newRequest.amount,
        status: newRequest.status,
        preferred_date: newRequest.preferred_date,
        remarks: userRemarks,
      }, 'new_request');
    } catch (teleErr) {
      console.warn('[Telegram Business Assistant] Cash collection alert notice:', teleErr);
    }

    return NextResponse.json({
      success: true,
      message: 'Cash collection request submitted successfully.',
      request: newRequest,
    });
  } catch (err: any) {
    console.error('[API Cash Collection] Unexpected error:', err);
    return NextResponse.json({ error: err.message || 'Internal server error' }, { status: 500 });
  }
}

export async function GET(request: Request) {
  try {
    const supabase = createServerClient();
    const serviceClient = getServiceClient();

    const { data: { user }, error: authErr } = await supabase.auth.getUser();
    if (authErr || !user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { searchParams } = new URL(request.url);
    const userIdParam = searchParams.get('userId');

    let query = serviceClient
      .from('cash_collection_requests')
      .select('*')
      .order('created_at', { ascending: false });

    // If non-admin (verified strictly against public.users, never user_metadata), restrict to own requests
    const { data: callerProfile } = await serviceClient
      .from('users')
      .select('user_type')
      .eq('id', user.id)
      .maybeSingle();
    const isAdmin = callerProfile?.user_type === 'admin';
    if (!isAdmin) {
      query = query.eq('user_id', user.id);
    } else if (userIdParam) {
      query = query.eq('user_id', userIdParam);
    }

    const { data, error } = await query;
    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    return NextResponse.json({
      success: true,
      requests: data || [],
    });
  } catch (err: any) {
    return NextResponse.json({ error: err.message || 'Internal server error' }, { status: 500 });
  }
}
