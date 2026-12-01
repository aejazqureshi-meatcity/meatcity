import { NextResponse } from 'next/server';
import {
  buildRegistrationAckMessage,
  dispatchWhatsAppNotification,
} from '@/lib/b2b-onboarding/onboarding-service';
import { notifyNewB2BRegistration } from '@/lib/telegram/business-assistant';
import { getServiceSupabaseClient } from '@/lib/supabase/service';
import { MEATCITY_CONFIG } from '@/lib/config/business';

export const dynamic = 'force-dynamic';
export const fetchCache = 'force-no-store';

export async function POST(request: Request) {
  try {
    const body = await request.json().catch(() => ({}));
    const {
      userId,
      phone: bodyPhone,
      fullName: bodyFullName,
      businessName: bodyBusinessName,
      hotelName: bodyHotelName,
      shopAddress: bodyShopAddress,
      pincode: bodyPincode,
      dailyKg: bodyDailyKg,
      accountConsent: bodyAccountConsent,
      creditConsent: bodyCreditConsent,
      promoConsent: bodyPromoConsent,
      marketingConsent: bodyMarketingConsent,
    } = body;

    if (!userId) {
      return NextResponse.json({ error: 'Missing userId' }, { status: 400 });
    }

    const supabase = getServiceSupabaseClient();

    // 1. Fetch authoritative records from public.users and auth.users
    const [{ data: dbUser }, { data: authRes }] = await Promise.all([
      supabase.from('users').select('*').eq('id', userId).maybeSingle(),
      supabase.auth.admin.getUserById(userId).catch(() => ({ data: { user: null } })),
    ]);

    const authUser = authRes?.user;
    const meta = authUser?.user_metadata || {};

    const phone = bodyPhone || dbUser?.phone || meta.phone || '';
    const fullName = bodyFullName || dbUser?.full_name || meta.full_name || 'Partner';
    const businessName = bodyBusinessName || dbUser?.business_name || meta.business_name || 'Wholesale Business';
    const hotelName = bodyHotelName || dbUser?.hotel_name || meta.hotel_name || '';
    const shopAddress = bodyShopAddress || dbUser?.shop_address || meta.shop_address || meta.address || '';
    const pincode = bodyPincode || dbUser?.pincode || meta.pincode || '';
    const expectedVolume = bodyDailyKg || dbUser?.expected_monthly_volume || meta.expected_monthly_volume || '';
    const status = dbUser?.status || meta.status || 'pending';
    const createdAt = dbUser?.created_at || authUser?.created_at || new Date().toISOString();

    const accountConsent =
      bodyAccountConsent !== undefined
        ? bodyAccountConsent === true
        : (dbUser?.whatsapp_account_consent !== undefined
            ? dbUser.whatsapp_account_consent === true
            : meta.whatsapp_account_consent === true);
    const creditConsent =
      bodyCreditConsent !== undefined
        ? bodyCreditConsent === true
        : (dbUser?.whatsapp_credit_consent !== undefined
            ? dbUser.whatsapp_credit_consent === true
            : meta.whatsapp_credit_consent === true);
    const promoConsent =
      bodyPromoConsent !== undefined
        ? bodyPromoConsent === true
        : (dbUser?.whatsapp_promo_consent !== undefined
            ? dbUser.whatsapp_promo_consent === true
            : meta.whatsapp_promo_consent === true);
    const marketingConsent =
      bodyMarketingConsent !== undefined
        ? bodyMarketingConsent === true
        : (dbUser?.whatsapp_marketing_consent !== undefined
            ? dbUser.whatsapp_marketing_consent === true
            : meta.whatsapp_marketing_consent === true);

    if (!phone && !dbUser && !authUser) {
      return NextResponse.json({ error: 'Customer application record not found' }, { status: 404 });
    }

    // 2. Ensure public.users row exists and normalize legacy 50000 DB default on pending applications to ₹2,500
    const consentTimestamp = new Date().toISOString();
    const defaultLimit = MEATCITY_CONFIG.defaultB2BCreditLimit;

    if (!dbUser && authUser) {
      try {
        await supabase.from('users').upsert(
          {
            id: userId,
            email: authUser.email || meta.email || '',
            full_name: fullName,
            phone,
            user_type: 'b2b',
            status: 'pending',
            business_name: businessName,
            gst_number: meta.gst_number || '',
            fssai_license: meta.fssai_license || '',
            shop_address: shopAddress || meta.address || '',
            credit_limit: defaultLimit,
            credit_used: 0,
            credit_available: defaultLimit,
            outstanding_balance: 0,
            ledger: [],
            created_at: createdAt,
          },
          { onConflict: 'id' }
        );
      } catch (insErr) {
        console.warn('[API Registration Ack] Profile backfill notice:', insErr);
      }
    } else if (dbUser && dbUser.status === 'pending' && Number(dbUser.credit_limit) === 50000) {
      try {
        await supabase
          .from('users')
          .update({
            credit_limit: defaultLimit,
            credit_available: Math.max(0, defaultLimit - (Number(dbUser.outstanding_balance) || 0)),
          })
          .eq('id', userId);
      } catch (limitErr) {
        console.warn('[API Registration Ack] Default credit limit normalization notice:', limitErr);
      }
    }

    // Try persisting consent columns if present in schema (non-fatal if migration not applied yet)
    try {
      await supabase
        .from('users')
        .update({
          whatsapp_account_consent: accountConsent,
          whatsapp_credit_consent: creditConsent,
          whatsapp_promo_consent: promoConsent,
          whatsapp_marketing_consent: marketingConsent,
          whatsapp_consent_timestamp: consentTimestamp,
        })
        .eq('id', userId);
    } catch {
      // Consent preferences remain preserved in auth.users.user_metadata
    }

    // 3. Insert in-app registration acknowledgement idempotently
    try {
      const { data: existing } = await supabase
        .from('notifications')
        .select('id')
        .eq('user_id', userId)
        .eq('type', 'b2b_registration_ack')
        .limit(1);

      if (!existing || existing.length === 0) {
        await supabase.from('notifications').insert({
          user_id: userId,
          title: 'Wholesale Application Received 📋',
          message: `Thank you for applying with ${businessName || hotelName || 'MeatCity'}. Your wholesale account is under review by our Turbhe Hub desk.`,
          type: 'b2b_registration_ack',
          read: false,
          created_at: consentTimestamp,
        });
      }
    } catch (nErr) {
      console.warn('[API Registration Ack] In-app notification notice:', nErr);
    }

    // 4. Prepare WhatsApp Registration Acknowledgement clickUrl if customer opted in
    let whatsappResult = null;
    if (accountConsent && phone) {
      const msgText = buildRegistrationAckMessage({
        fullName,
        businessName,
        hotelName,
      });

      whatsappResult = await dispatchWhatsAppNotification({
        phone,
        messageText: msgText,
        userId,
        notificationType: 'registration_ack',
        customerName: fullName,
        businessName: businessName || hotelName,
      });
    }

    // 5. Send Owner Telegram Notification via Business Assistant Bot (Bot 2) - awaited with bounded retries
    let telegramResult: any = null;
    try {
      telegramResult = await notifyNewB2BRegistration({
        id: userId,
        business_name: businessName,
        full_name: fullName,
        hotel_name: hotelName,
        phone,
        shop_address: shopAddress,
        pincode,
        expected_monthly_volume: expectedVolume,
        status,
        whatsapp_account_consent: accountConsent,
        whatsapp_credit_consent: creditConsent,
        whatsapp_promo_consent: promoConsent,
        whatsapp_marketing_consent: marketingConsent,
        created_at: createdAt,
      });
    } catch (teleErr: any) {
      console.error('[Telegram Business Assistant] Registration alert failure:', teleErr);
      telegramResult = { success: false, error: teleErr?.message || 'Telegram alert exception' };
    }

    return NextResponse.json({
      success: true,
      whatsappResult,
      telegramResult,
    });
  } catch (err: any) {
    console.error('[API Registration Ack] Error:', err);
    return NextResponse.json({ error: err.message || 'Internal server error' }, { status: 500 });
  }
}
