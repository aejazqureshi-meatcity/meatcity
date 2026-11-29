import { NextResponse } from 'next/server';
import {
  buildRegistrationAckMessage,
  dispatchWhatsAppNotification,
} from '@/lib/b2b-onboarding/onboarding-service';
import { notifyNewB2BRegistration } from '@/lib/telegram/business-assistant';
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
    const {
      userId,
      phone,
      fullName,
      businessName,
      hotelName,
      shopAddress,
      pincode,
      dailyKg,
      accountConsent,
      creditConsent,
      promoConsent,
      marketingConsent,
    } = body;

    if (!userId || !phone) {
      return NextResponse.json({ error: 'Missing userId or phone' }, { status: 400 });
    }

    const supabase = getServiceClient();

    // 1. Persist 4-way consent fields to public.users table safely
    const consentTimestamp = new Date().toISOString();
    try {
      await supabase
        .from('users')
        .update({
          whatsapp_account_consent: accountConsent === true,
          whatsapp_credit_consent: creditConsent === true,
          whatsapp_promo_consent: promoConsent === true,
          whatsapp_marketing_consent: marketingConsent === true,
          whatsapp_consent_timestamp: consentTimestamp,
        })
        .eq('id', userId);
    } catch (uErr) {
      console.warn('[API Registration Ack] User consent update notice:', uErr);
    }

    // 2. Insert in-app registration acknowledgement if not already exists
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

    // 3. Dispatch WhatsApp Registration Acknowledgement if customer consented
    let whatsappResult = null;
    if (accountConsent === true) {
      const msgText = buildRegistrationAckMessage({
        fullName: fullName || 'Partner',
        businessName: businessName || hotelName || 'Food Business',
        hotelName,
      });

      whatsappResult = await dispatchWhatsAppNotification({
        phone,
        messageText: msgText,
        userId,
        notificationType: 'registration_ack',
        customerName: fullName || 'Partner',
        businessName: businessName || hotelName,
      });
    }

    // 4. Send Owner Telegram Notification via Business Assistant Bot (Bot 2)
    try {
      await notifyNewB2BRegistration({
        id: userId,
        business_name: businessName,
        full_name: fullName,
        hotel_name: hotelName,
        phone,
        shop_address: shopAddress,
        pincode: pincode,
        daily_kg: dailyKg,
        whatsapp_account_consent: accountConsent === true,
        whatsapp_credit_consent: creditConsent === true,
        whatsapp_promo_consent: promoConsent === true,
        whatsapp_marketing_consent: marketingConsent === true,
        created_at: consentTimestamp,
      });
    } catch (teleErr) {
      console.warn('[Telegram Business Assistant] Registration alert notice:', teleErr);
    }

    return NextResponse.json({
      success: true,
      whatsappResult,
    });
  } catch (err: any) {
    console.error('[API Registration Ack] Error:', err);
    return NextResponse.json({ error: err.message || 'Internal server error' }, { status: 500 });
  }
}
