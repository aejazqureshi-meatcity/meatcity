import { createClient } from '@supabase/supabase-js';
import { generateWhatsAppRateList } from '@/lib/pricing/b2b-pricing-service';

export interface B2BConsentPreferences {
  whatsapp_account_consent: boolean;
  whatsapp_promo_consent: boolean;
  whatsapp_consent_timestamp?: string;
}

export interface B2BOnboardingNotification {
  id?: string;
  user_id: string;
  recipient_phone: string;
  customer_name: string;
  business_name?: string;
  notification_type: 'registration_ack' | 'account_approval' | 'rate_list_broadcast' | 'first_order_reminder';
  channel: 'meta_api' | 'click_to_whatsapp' | 'in_app';
  status: 'sent' | 'delivered' | 'failed' | 'manual_pending' | 'manual_opened';
  click_url?: string;
  message_text: string;
  created_at: string;
  sent_at?: string;
  error_message?: string;
}

function getServiceClient() {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY!;
  return createClient(supabaseUrl, serviceKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
}

function normalizePhone(rawPhone?: string): string {
  if (!rawPhone) return '';
  const digits = rawPhone.replace(/\D/g, '');
  if (digits.length === 10) return '91' + digits;
  if (digits.length === 12 && digits.startsWith('91')) return digits;
  return digits;
}

// ==========================================
// 1. Template Builders
// ==========================================

export function buildRegistrationAckMessage(data: {
  fullName: string;
  businessName: string;
  hotelName?: string;
}): string {
  const name = data.fullName.trim() || 'Partner';
  const biz = data.businessName.trim() || data.hotelName?.trim() || 'Food Business';

  return (
    `*MEATCITY — WHOLESALE APPLICATION RECEIVED* 📋\n\n` +
    `Dear ${name},\n\n` +
    `Thank you for applying to partner with MeatCity B2B Wholesale for *${biz}*.\n\n` +
    `Your application has been received and is currently under review by our Turbhe Hub onboarding team.\n\n` +
    `*What happens next?*\n` +
    `✓ Business & delivery zone verification\n` +
    `✓ Initial wholesale credit allocation (up to ₹50,000)\n` +
    `✓ Activation of daily paper-rate pricing tier\n\n` +
    `You will receive an approval confirmation as soon as your wholesale portal access is unlocked.\n\n` +
    `👉 *Check application status:* https://www.meatcity.in/pending\n\n` +
    `_MeatCity Turbhe Hub — Sector 20, Turbhe, Navi Mumbai_\n` +
    `_Desk Enquiries: +91 79776 30912_`
  );
}

export function buildAccountApprovalMessage(data: {
  fullName: string;
  businessName: string;
  email: string;
  creditLimit?: number;
}): string {
  const name = data.fullName.trim() || 'Partner';
  const biz = data.businessName.trim() || 'Food Business';
  const creditLimit = data.creditLimit && data.creditLimit > 0 ? data.creditLimit : 2500;
  const credit = creditLimit.toLocaleString('en-IN');

  return (
    `*🍗 WELCOME TO MEATCITY WHOLESALE!* 🎉\n\n` +
    `Dear ${name} (*${biz}*),\n\n` +
    `Congratulations! Your MeatCity B2B Wholesale Partner account has been *APPROVED*.\n\n` +
    `*Your Wholesale Benefits:* \n` +
    `• Daily Wholesale Pricing Unlocked\n` +
    `• Approved Wholesale Credit Line: *₹${credit}*\n` +
    `• 100% Fresh Batch Cuts & Halal Certified\n` +
    `• Express Delivery Across Navi Mumbai\n\n` +
    `👉 *Open Wholesale Catalogue Now:*\n` +
    `https://www.meatcity.in/login?redirect=/\n\n` +
    `_Log in with your registered email (${data.email}) to place your wholesale order online._\n\n` +
    `For custom cuts or bulk orders, reply directly or call our Turbhe Hub desk at *+91 79776 30912*.\n\n` +
    `MeatCity — Meat that matters.`
  );
}

export function buildFirstOrderReminderMessage(data: {
  fullName: string;
  businessName: string;
}): string {
  const name = data.fullName.trim() || 'Partner';
  const biz = data.businessName.trim() || 'Your Restaurant';

  return (
    `*MEATCITY WHOLESALE — FIRST ORDER REMINDER* 🍗\n\n` +
    `Hello ${name},\n\n` +
    `Your wholesale partner account for *${biz}* is active and ready.\n\n` +
    `We noticed you haven't placed your first trial order yet. Fresh daily batch cuts are prepared every morning at our Turbhe Hub:\n\n` +
    `✓ Whole Chicken (Standard / Skinless)\n` +
    `✓ Boneless Breast & Curry Cuts\n` +
    `✓ Leg & Thigh Special Cuts\n\n` +
    `👉 *Explore Wholesale Cuts & Order Online:*\n` +
    `https://www.meatcity.in/login?redirect=/\n\n` +
    `Need a custom sample cut? Reply here to connect with our Turbhe dispatch desk.\n\n` +
    `MeatCity — Meat that matters.`
  );
}

// ==========================================
// 2. WhatsApp Dispatcher Engine
// ==========================================

export async function dispatchWhatsAppNotification(params: {
  phone: string;
  messageText: string;
  userId: string;
  notificationType: 'registration_ack' | 'account_approval' | 'rate_list_broadcast' | 'first_order_reminder';
  customerName: string;
  businessName?: string;
}): Promise<{
  success: boolean;
  channel: 'meta_api' | 'click_to_whatsapp';
  status: 'sent' | 'manual_pending' | 'failed';
  clickUrl?: string;
  error?: string;
}> {
  const normalizedPhone = normalizePhone(params.phone);
  const clickUrl = `https://wa.me/${normalizedPhone}?text=${encodeURIComponent(params.messageText)}`;

  const metaToken = process.env.WHATSAPP_ACCESS_TOKEN;
  const metaPhoneId = process.env.WHATSAPP_PHONE_NUMBER_ID;

  // If official Meta WhatsApp Cloud API credentials are configured, send automatically
  if (metaToken && metaPhoneId) {
    try {
      const res = await fetch(`https://graph.facebook.com/v21.0/${metaPhoneId}/messages`, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${metaToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          messaging_product: 'whatsapp',
          to: normalizedPhone,
          type: 'text',
          text: {
            preview_url: true,
            body: params.messageText,
          },
        }),
      });

      const resJson = await res.json();
      if (!res.ok || resJson.error) {
        console.warn('[Meta WhatsApp Cloud API] Delivery notice:', resJson.error);
        return {
          success: false,
          channel: 'click_to_whatsapp',
          status: 'manual_pending',
          clickUrl,
          error: resJson.error?.message || 'Meta API returned an error. Click-to-WhatsApp fallback ready.',
        };
      }

      return {
        success: true,
        channel: 'meta_api',
        status: 'sent',
      };
    } catch (apiErr: any) {
      console.error('[Meta WhatsApp Cloud API] Request error:', apiErr);
      return {
        success: false,
        channel: 'click_to_whatsapp',
        status: 'manual_pending',
        clickUrl,
        error: apiErr.message || 'Meta API network failure. Click-to-WhatsApp fallback ready.',
      };
    }
  }

  // Official API not configured -> Free Manual Click-to-WhatsApp fallback (Zero recurring cost)
  return {
    success: true,
    channel: 'click_to_whatsapp',
    status: 'manual_pending',
    clickUrl,
  };
}

// ==========================================
// 3. Complete Approval Workflow with Idempotency
// ==========================================

export async function approveB2BPartnerAccount(userId: string, approvedBy: string = 'Admin'): Promise<{
  success: boolean;
  alreadyApproved: boolean;
  user: any;
  whatsappStatus: any;
  inAppNotificationCreated: boolean;
}> {
  const supabase = getServiceClient();

  // 1. Fetch user profile
  const { data: user, error: userErr } = await supabase
    .from('users')
    .select('*')
    .eq('id', userId)
    .single();

  if (userErr || !user) {
    throw new Error('User not found in database.');
  }

  if (user.user_type !== 'b2b') {
    throw new Error(`User is registered as '${user.user_type}', not 'b2b'.`);
  }

  const alreadyActive = user.status === 'active' || user.status === 'approved';

  // 2. Calculate 30-day payment due date
  const due = new Date();
  due.setDate(due.getDate() + 30);
  const dueStr = due.toISOString().split('T')[0];

  // 3. Update database status
  const { error: updateErr } = await supabase
    .from('users')
    .update({
      status: 'active',
      credit_limit: user.credit_limit || 2500,
      credit_available: user.credit_available !== undefined && user.credit_available !== null ? user.credit_available : (user.credit_limit || 2500),
      credit_used: user.credit_used || 0,
      outstanding_balance: user.outstanding_balance || 0,
      payment_due_date: user.payment_due_date || dueStr,
    })
    .eq('id', userId);

  if (updateErr) {
    throw new Error('Failed to update user status: ' + updateErr.message);
  }

  // 4. In-App Notification (Idempotent - check if already exists)
  let inAppCreated = false;
  const { data: existingNotifs } = await supabase
    .from('notifications')
    .select('id')
    .eq('user_id', userId)
    .eq('type', 'b2b_approval')
    .limit(1);

  if (!existingNotifs || existingNotifs.length === 0) {
    try {
      await supabase.from('notifications').insert({
        user_id: userId,
        title: 'B2B Wholesale Account Approved 🤝',
        message: 'Welcome to MeatCity Wholesale! Your partner account is approved with ₹50,000 credit limit. Wholesale prices are now active.',
        type: 'b2b_approval',
        read: false,
        created_at: new Date().toISOString(),
      });
      inAppCreated = true;
    } catch (nErr) {
      console.warn('In-app notification insert notice:', nErr);
    }
  }

  // 5. WhatsApp Notification (Idempotent - only send if not already approved)
  let whatsappStatus = null;
  const hasAccountConsent = user.whatsapp_account_consent !== false; // Opted-in by default for transactional updates

  if (!alreadyActive && hasAccountConsent && user.phone) {
    const approvalMsg = buildAccountApprovalMessage({
      fullName: user.full_name || 'Partner',
      businessName: user.business_name || user.hotel_name || '',
      email: user.email,
      creditLimit: user.credit_limit || 2500,
    });

    whatsappStatus = await dispatchWhatsAppNotification({
      phone: user.phone,
      messageText: approvalMsg,
      userId: user.id,
      notificationType: 'account_approval',
      customerName: user.full_name,
      businessName: user.business_name,
    });
  } else if (user.phone) {
    // Provide manual click URL even if already active so admin can re-share if needed
    const approvalMsg = buildAccountApprovalMessage({
      fullName: user.full_name || 'Partner',
      businessName: user.business_name || user.hotel_name || '',
      email: user.email,
      creditLimit: user.credit_limit || 2500,
    });
    whatsappStatus = {
      success: true,
      channel: 'click_to_whatsapp',
      status: 'manual_pending',
      clickUrl: `https://wa.me/${normalizePhone(user.phone)}?text=${encodeURIComponent(approvalMsg)}`,
    };
  }

  return {
    success: true,
    alreadyApproved: alreadyActive,
    user: { ...user, status: 'active' },
    whatsappStatus,
    inAppNotificationCreated: inAppCreated,
  };
}

// ==========================================
// 4. Rate List Broadcast for Consenting Users
// ==========================================

export async function getConsentingB2BPartners(): Promise<any[]> {
  const supabase = getServiceClient();
  const { data: users } = await supabase
    .from('users')
    .select('id, full_name, business_name, hotel_name, phone, email, whatsapp_promo_consent, whatsapp_account_consent, status')
    .eq('user_type', 'b2b')
    .eq('status', 'active');

  return (users || []).map((u: any) => ({
    ...u,
    isSubscribedToDailyRates: u.whatsapp_promo_consent === true,
  }));
}
