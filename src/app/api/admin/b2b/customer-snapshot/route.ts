import { NextResponse } from 'next/server';
import { verifyAdminSession } from '@/lib/auth-server';
import { getServiceSupabaseClient } from '@/lib/supabase/service';
import { getAuthMetadataMap } from '@/lib/b2b-onboarding/onboarding-service';
import { generateWhatsAppRateList } from '@/lib/pricing/b2b-pricing-service';
import { MEATCITY_CONFIG } from '@/lib/config/business';

export const dynamic = 'force-dynamic';
export const fetchCache = 'force-no-store';

export async function GET(request: Request) {
  try {
    const auth = await verifyAdminSession(request);
    if (!auth.authorized) {
      return NextResponse.json({ error: auth.error || 'Admin authorization required' }, { status: auth.status || 401 });
    }

    const { searchParams } = new URL(request.url);
    const userId = searchParams.get('userId');
    if (!userId) {
      return NextResponse.json({ error: 'userId is required' }, { status: 400 });
    }

    const supabase = getServiceSupabaseClient();

    const [
      { data: cust, error: custErr },
      { data: ordersData },
      { data: cashReqs },
      { data: paymentsData },
      { data: authUserRes },
    ] = await Promise.all([
      supabase.from('users').select('*').eq('id', userId).maybeSingle(),
      supabase.from('orders').select('id, status, total').or(`user_id.eq.${userId},customer_id.eq.${userId}`),
      supabase
        .from('cash_collection_requests')
        .select('*')
        .eq('user_id', userId)
        .order('created_at', { ascending: false })
        .limit(1),
      supabase
        .from('payments')
        .select('*')
        .eq('user_id', userId)
        .eq('status', 'Verified')
        .order('created_at', { ascending: false })
        .limit(10),
      supabase.auth.admin.getUserById(userId).catch(() => ({ data: { user: null } })),
    ]);

    if (custErr || !cust) {
      return NextResponse.json({ error: custErr?.message || 'Customer not found' }, { status: 404 });
    }

    const meta = authUserRes?.user?.user_metadata || {};
    const limit = Number(cust.credit_limit) > 0 ? Number(cust.credit_limit) : MEATCITY_CONFIG.defaultB2BCreditLimit;
    const balance = Number(cust.outstanding_balance) || 0;
    const avail =
      cust.credit_available !== undefined && cust.credit_available !== null
        ? Number(cust.credit_available)
        : Math.max(0, limit - balance);
    const used =
      cust.credit_used !== undefined && cust.credit_used !== null
        ? Number(cust.credit_used)
        : balance;

    // Extract confirmed payments from ledger + verified payments table
    const ledgerPayments = Array.isArray(cust.ledger)
      ? cust.ledger
          .filter((e: any) => Number(e.credit) > 0)
          .slice()
          .reverse()
          .map((e: any, idx: number) => ({
            id: e.reference || `LEDGER-${idx}`,
            amount: Number(e.credit),
            date: e.date,
            description: e.description || 'Confirmed Payment',
            reference:
              e.reference ||
              e.description?.match(/Ref[:\s]+([^\s]+)/i)?.[1] ||
              e.description?.match(/UTR[:\s]+([^\s]+)/i)?.[1] ||
              'Confirmed Settlement',
          }))
      : [];

    const tablePayments = (paymentsData || []).map((p: any) => ({
      id: p.id,
      amount: Number(p.amount),
      date: p.created_at,
      description: `${p.payment_method || 'Online'} (${p.status})`,
      reference: p.payment_ref || p.id,
    }));

    const confirmedPayments = ledgerPayments.length > 0 ? ledgerPayments : tablePayments;

    // Today's rate text
    let rateListText = '';
    try {
      const rateRes = await generateWhatsAppRateList();
      rateListText = typeof rateRes === 'string' ? rateRes : (rateRes?.plainText || '');
    } catch {
      rateListText = '';
    }

    const validOrders = (ordersData || []).filter((o: any) => o.status !== 'Cancelled');
    const totalSpend = validOrders.reduce((s: number, o: any) => s + (Number(o.total) || 0), 0);

    return NextResponse.json({
      success: true,
      customer: {
        id: cust.id,
        full_name: cust.full_name || meta.full_name || '',
        business_name: cust.business_name || meta.business_name || '',
        hotel_name: cust.hotel_name || meta.hotel_name || '',
        phone: cust.phone || meta.phone || '',
        email: cust.email || '',
        status: cust.status,
        credit_limit: limit,
        credit_used: used,
        credit_available: avail,
        outstanding_balance: balance,
        payment_due_date: cust.payment_due_date || null,
        last_payment_date:
          cust.last_payment_date ||
          (confirmedPayments[0]?.date ? new Date(confirmedPayments[0].date).toLocaleDateString('en-IN') : null),
        last_payment_amount: confirmedPayments[0]?.amount || 0,
        last_payment_reference: confirmedPayments[0]?.reference || '',
        confirmed_payments: confirmedPayments,
        order_count: validOrders.length,
        total_spend: totalSpend,
        whatsapp_account_consent:
          cust.whatsapp_account_consent !== undefined
            ? cust.whatsapp_account_consent === true
            : meta.whatsapp_account_consent !== false,
        whatsapp_credit_consent:
          cust.whatsapp_credit_consent !== undefined
            ? cust.whatsapp_credit_consent === true
            : meta.whatsapp_credit_consent !== false,
        whatsapp_promo_consent:
          cust.whatsapp_promo_consent !== undefined
            ? cust.whatsapp_promo_consent === true
            : meta.whatsapp_promo_consent === true,
        whatsapp_marketing_consent:
          cust.whatsapp_marketing_consent !== undefined
            ? cust.whatsapp_marketing_consent === true
            : meta.whatsapp_marketing_consent === true,
        cash_collection_request: cashReqs && cashReqs.length > 0 ? cashReqs[0] : null,
      },
      rateListText,
    });
  } catch (err: any) {
    console.error('[API /api/admin/b2b/customer-snapshot] Error:', err);
    return NextResponse.json({ error: err.message || 'Failed to load snapshot' }, { status: 500 });
  }
}
