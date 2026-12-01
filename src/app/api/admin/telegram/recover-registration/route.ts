import { NextResponse } from 'next/server';
import { verifyAdminSession } from '@/lib/auth-server';
import { getServiceSupabaseClient } from '@/lib/supabase/service';
import { getAuthMetadataMap } from '@/lib/b2b-onboarding/onboarding-service';
import {
  getAllTelegramBusinessEvents,
  notifyB2BApproval,
  notifyNewB2BRegistration,
} from '@/lib/telegram/business-assistant';

export const dynamic = 'force-dynamic';
export const fetchCache = 'force-no-store';

export async function GET(request: Request) {
  try {
    const auth = await verifyAdminSession(request);
    if (!auth.authorized) {
      return NextResponse.json({ error: auth.error || 'Admin authorization required' }, { status: auth.status || 401 });
    }

    const supabase = getServiceSupabaseClient();

    const [{ data: b2bUsers, error: uErr }, events, metaMap] = await Promise.all([
      supabase
        .from('users')
        .select('*')
        .eq('user_type', 'b2b')
        .order('created_at', { ascending: false }),
      getAllTelegramBusinessEvents(),
      getAuthMetadataMap(supabase),
    ]);

    if (uErr) {
      return NextResponse.json({ error: uErr.message }, { status: 500 });
    }

    const eventMap = new Map<string, any>();
    for (const ev of events) {
      eventMap.set(`${ev.eventType}:${ev.entityId}`, ev);
    }

    const records = (b2bUsers || []).map((u: any) => {
      const meta = metaMap.get(u.id) || {};
      const regEv = eventMap.get(`b2b_registration:${u.id}`) || null;
      const apprEv = eventMap.get(`b2b_approval:${u.id}`) || null;
      const isApproved = u.status === 'active' || u.status === 'approved';

      return {
        id: u.id,
        full_name: u.full_name,
        business_name: u.business_name,
        hotel_name: u.hotel_name || meta.hotel_name || '',
        phone: u.phone,
        email: u.email,
        status: u.status,
        created_at: u.created_at,
        registrationNotification: regEv
          ? { status: regEv.status, attempts: regEv.attempts, error: regEv.error, updatedAt: regEv.updatedAt, messageId: regEv.messageId }
          : { status: 'missed', attempts: 0, error: 'No Telegram registration delivery record found' },
        approvalNotification: isApproved
          ? (apprEv
              ? { status: apprEv.status, attempts: apprEv.attempts, error: apprEv.error, updatedAt: apprEv.updatedAt, messageId: apprEv.messageId }
              : { status: 'missed', attempts: 0, error: 'No Telegram approval delivery record found' })
          : null,
      };
    });

    return NextResponse.json({
      success: true,
      credentials: {
        tokenConfigured: !!process.env.TELEGRAM_BUSINESS_BOT_TOKEN,
        chatIdConfigured: !!process.env.TELEGRAM_BUSINESS_CHAT_ID,
        webhookSecretConfigured: !!process.env.TELEGRAM_BUSINESS_WEBHOOK_SECRET,
      },
      records,
    });
  } catch (err: any) {
    console.error('[API /api/admin/telegram/recover-registration GET] Error:', err);
    return NextResponse.json({ error: err.message || 'Internal server error' }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const auth = await verifyAdminSession(request);
    if (!auth.authorized) {
      return NextResponse.json({ error: auth.error || 'Admin authorization required' }, { status: auth.status || 401 });
    }

    const body = await request.json();
    const { userId, eventType } = body as {
      userId: string;
      eventType?: 'b2b_registration' | 'b2b_approval';
    };

    if (!userId) {
      return NextResponse.json({ error: 'userId is required' }, { status: 400 });
    }

    const supabase = getServiceSupabaseClient();
    const [{ data: user, error: uErr }, { data: authRes }] = await Promise.all([
      supabase.from('users').select('*').eq('id', userId).single(),
      supabase.auth.admin.getUserById(userId).catch(() => ({ data: { user: null } })),
    ]);

    if (uErr || !user) {
      return NextResponse.json({ error: 'Customer record not found' }, { status: 404 });
    }

    const meta = authRes?.user?.user_metadata || {};

    if (eventType === 'b2b_approval') {
      const result = await notifyB2BApproval(
        {
          id: user.id,
          business_name: user.business_name,
          full_name: user.full_name,
          phone: user.phone,
          credit_limit: user.credit_limit || 2500,
        },
        { forceRetry: true }
      );

      if (!result.success) {
        const errMsg = 'error' in result ? result.error : 'Telegram approval recovery failed';
        return NextResponse.json({ error: errMsg || 'Telegram approval recovery failed', result }, { status: 502 });
      }
      return NextResponse.json({ success: true, message: 'Approval Telegram notification delivered!', result });
    }

    const result = await notifyNewB2BRegistration(
      {
        id: user.id,
        business_name: user.business_name,
        full_name: user.full_name,
        hotel_name: user.hotel_name || meta.hotel_name || '',
        phone: user.phone,
        shop_address: user.shop_address || meta.shop_address || meta.address || '',
        pincode: user.pincode || meta.pincode || '',
        expected_monthly_volume: user.expected_monthly_volume || meta.expected_monthly_volume || '',
        status: user.status,
        whatsapp_account_consent:
          user.whatsapp_account_consent !== undefined ? user.whatsapp_account_consent === true : meta.whatsapp_account_consent === true,
        whatsapp_credit_consent:
          user.whatsapp_credit_consent !== undefined ? user.whatsapp_credit_consent === true : meta.whatsapp_credit_consent === true,
        whatsapp_promo_consent:
          user.whatsapp_promo_consent !== undefined ? user.whatsapp_promo_consent === true : meta.whatsapp_promo_consent === true,
        whatsapp_marketing_consent:
          user.whatsapp_marketing_consent !== undefined ? user.whatsapp_marketing_consent === true : meta.whatsapp_marketing_consent === true,
        created_at: user.created_at,
      },
      { forceRetry: true }
    );

    if (!result.success) {
      const errMsg = 'error' in result ? result.error : 'Telegram registration recovery failed';
      return NextResponse.json({ error: errMsg || 'Telegram registration recovery failed', result }, { status: 502 });
    }

    return NextResponse.json({
      success: true,
      message: `Registration Telegram notification recovered for ${user.business_name || user.full_name}!`,
      result,
    });
  } catch (err: any) {
    console.error('[API /api/admin/telegram/recover-registration POST] Error:', err);
    return NextResponse.json({ error: err.message || 'Internal server error' }, { status: 500 });
  }
}
