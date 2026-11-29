import { NextResponse } from 'next/server';
import { generateWhatsAppRateList } from '@/lib/pricing/b2b-pricing-service';
import { getConsentingB2BPartners, dispatchWhatsAppNotification } from '@/lib/b2b-onboarding/onboarding-service';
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

    // 1. Fetch latest published rate
    const { data: latestRate } = await supabase
      .from('b2b_paper_rates')
      .select('*')
      .eq('status', 'published')
      .order('effective_date', { ascending: false })
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    // 2. Generate formatted WhatsApp rate list
    let broadcastText = '';
    try {
      const rateRes = await generateWhatsAppRateList();
      broadcastText = typeof rateRes === 'string' ? rateRes : (rateRes?.plainText || '');
    } catch (e: any) {
      console.warn('Could not generate WhatsApp rate list:', e.message);
      const rateVal = latestRate?.current_rate || latestRate?.rate_per_kg || 122;
      broadcastText = `*MEATCITY WHOLESALE DAILY RATES*\nToday's Base Paper Rate: ₹${rateVal}/kg\nOrder now: https://www.meatcity.in/login?redirect=/`;
    }

    // 3. Get consenting partners
    const consentingPartners = await getConsentingB2BPartners();
    const subscribedOnly = consentingPartners.filter(p => p.isSubscribedToDailyRates);

    return NextResponse.json({
      success: true,
      latestRate,
      broadcastText,
      totalActiveB2B: consentingPartners.length,
      subscribedCount: subscribedOnly.length,
      consentingPartners: subscribedOnly.map(p => ({
        id: p.id,
        name: p.full_name || p.business_name || 'Partner',
        businessName: p.business_name || '',
        phone: p.phone,
        clickUrl: `https://wa.me/${p.phone.replace(/\D/g, '').length === 10 ? '91' + p.phone.replace(/\D/g, '') : p.phone.replace(/\D/g, '')}?text=${encodeURIComponent(broadcastText)}`,
      })),
    });
  } catch (err: any) {
    console.error('[API /api/admin/b2b/rate-broadcast GET] Error:', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const { partnerId, customText } = body;

    const supabase = getServiceClient();

    let textToSend = customText;
    if (!textToSend) {
      const rateRes = await generateWhatsAppRateList();
      textToSend = typeof rateRes === 'string' ? rateRes : (rateRes?.plainText || '');
    }

    if (partnerId) {
      // Send to single partner
      const { data: partner } = await supabase
        .from('users')
        .select('*')
        .eq('id', partnerId)
        .single();

      if (!partner || !partner.phone) {
        return NextResponse.json({ error: 'Partner or phone number not found.' }, { status: 400 });
      }

      const dispatchResult = await dispatchWhatsAppNotification({
        phone: partner.phone,
        messageText: textToSend,
        userId: partner.id,
        notificationType: 'rate_list_broadcast',
        customerName: partner.full_name || 'Partner',
        businessName: partner.business_name || '',
      });

      return NextResponse.json({
        success: true,
        sentCount: dispatchResult.channel === 'meta_api' ? 1 : 0,
        result: dispatchResult,
      });
    }

    return NextResponse.json({
      success: true,
      message: 'Rate broadcast prepared.',
    });
  } catch (err: any) {
    console.error('[API /api/admin/b2b/rate-broadcast POST] Error:', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
