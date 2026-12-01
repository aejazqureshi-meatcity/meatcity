import { getServiceSupabaseClient } from '@/lib/supabase/service';

export interface TelegramInlineButton {
  text: string;
  url?: string;
  callback_data?: string;
}

export interface BusinessAlertOptions {
  replyMarkup?: {
    inline_keyboard: TelegramInlineButton[][];
  };
}

function getServiceClient() {
  return getServiceSupabaseClient();
}

export interface TelegramEventRecord {
  key: string;
  eventType: 'b2b_registration' | 'b2b_approval';
  entityId: string;
  status: 'sent' | 'failed';
  messageId?: number;
  error?: string;
  attempts: number;
  updatedAt: string;
}

const TELE_INDEX_KEY = 'tele_biz_event_index';

export async function recordTelegramBusinessEvent(record: Omit<TelegramEventRecord, 'key' | 'updatedAt'>): Promise<void> {
  try {
    const supabase = getServiceClient();
    const now = new Date().toISOString();
    const key = `tele_biz_${record.eventType}_${record.entityId}`;
    // Store non-PII status metadata only (no phone, owner name, or business name in admin_settings)
    const fullRecord: TelegramEventRecord = {
      key,
      eventType: record.eventType,
      entityId: record.entityId,
      status: record.status,
      messageId: record.messageId,
      error: record.error,
      attempts: record.attempts,
      updatedAt: now,
    };

    await supabase
      .from('admin_settings')
      .upsert(
        { key, value: JSON.stringify(fullRecord), updated_at: now },
        { onConflict: 'key' }
      );

    // Maintain compact recent-index (max 50 keys) for fast admin dashboard status display
    const { data: idxRow } = await supabase
      .from('admin_settings')
      .select('value')
      .eq('key', TELE_INDEX_KEY)
      .maybeSingle();

    let keys: string[] = [];
    if (idxRow?.value) {
      try {
        const parsed = JSON.parse(idxRow.value);
        if (Array.isArray(parsed)) keys = parsed;
      } catch {
        keys = [];
      }
    }
    const nextKeys = [key, ...keys.filter(k => k !== key)].slice(0, 50);
    await supabase
      .from('admin_settings')
      .upsert(
        { key: TELE_INDEX_KEY, value: JSON.stringify(nextKeys), updated_at: now },
        { onConflict: 'key' }
      );
  } catch (err) {
    console.warn('[Telegram Event Tracking] Persist notice:', err);
  }
}

export async function getTelegramBusinessEvent(
  eventType: 'b2b_registration' | 'b2b_approval',
  entityId: string
): Promise<TelegramEventRecord | null> {
  try {
    const supabase = getServiceClient();
    const key = `tele_biz_${eventType}_${entityId}`;
    const { data } = await supabase
      .from('admin_settings')
      .select('value')
      .eq('key', key)
      .maybeSingle();

    if (!data?.value) return null;
    return JSON.parse(data.value) as TelegramEventRecord;
  } catch {
    return null;
  }
}

export async function getAllTelegramBusinessEvents(): Promise<TelegramEventRecord[]> {
  try {
    const supabase = getServiceClient();
    const { data } = await supabase
      .from('admin_settings')
      .select('key, value')
      .like('key', 'tele_biz_b2b_%');

    const records: TelegramEventRecord[] = [];
    for (const row of data || []) {
      try {
        if (row.value) records.push(JSON.parse(row.value));
      } catch {
        // skip malformed entry
      }
    }
    return records.sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));
  } catch {
    return [];
  }
}

/**
 * Normalizes Indian mobile numbers safely:
 * - Strips all non-digit characters
 * - Ensures country code '91' prefix
 * - Returns clean 12-digit number (e.g. 919876543210)
 */
export function normalizeIndianPhone(rawPhone?: string): string {
  if (!rawPhone) return '';
  let digits = rawPhone.replace(/\D/g, '');
  if (digits.startsWith('0')) {
    digits = digits.replace(/^0+/, '');
  }
  if (digits.length === 10) {
    return '91' + digits;
  }
  if (digits.length === 12 && digits.startsWith('91')) {
    return digits;
  }
  return digits;
}

/**
 * Builds standard WhatsApp Click-to-Chat URL
 * Target additional recurring cost: ₹0
 */
export function buildWhatsAppClickUrl(phone: string, text: string): string {
  const cleanPhone = normalizeIndianPhone(phone);
  return `https://wa.me/${cleanPhone}?text=${encodeURIComponent(text)}`;
}

/**
 * Dispatches a message to the owner via Bot 2 (MeatCity Business Assistant)
 * Includes bounded retries (2 attempts) for transient network/5xx issues.
 * Never throws exceptions that could block core workflows.
 */
export async function sendBusinessTelegramMessage(
  text: string,
  options?: BusinessAlertOptions,
  customChatId?: string
): Promise<{ success: boolean; messageId?: number; error?: string; attempts: number }> {
  const token = process.env.TELEGRAM_BUSINESS_BOT_TOKEN;
  const chatId = customChatId || process.env.TELEGRAM_BUSINESS_CHAT_ID;

  if (!token || !chatId) {
    const missing = [!token ? 'TELEGRAM_BUSINESS_BOT_TOKEN' : '', !chatId ? 'TELEGRAM_BUSINESS_CHAT_ID' : '']
      .filter(Boolean)
      .join(', ');
    console.warn(`[Telegram Business Assistant] Missing env var(s): ${missing}`);
    return {
      success: false,
      attempts: 0,
      error: `Telegram Business Bot credentials not configured (${missing}).`,
    };
  }

  const payload: any = {
    chat_id: chatId,
    text,
    parse_mode: 'HTML',
    disable_web_page_preview: true,
  };

  if (options?.replyMarkup) {
    payload.reply_markup = options.replyMarkup;
  }

  const maxAttempts = 2;
  let lastError = 'Unknown Telegram API error';

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 6000);

      const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal: controller.signal,
        cache: 'no-store',
      });
      clearTimeout(timeoutId);

      const data = await res.json();
      if (res.ok && data.ok) {
        return { success: true, messageId: data.result?.message_id, attempts: attempt };
      }

      lastError = data.description || `HTTP ${res.status}`;
      console.error(`[Telegram Business Assistant] API error (attempt ${attempt}/${maxAttempts}):`, lastError);

      // Do not retry client configuration/chat errors (4xx except 429)
      if (res.status >= 400 && res.status < 500 && res.status !== 429) {
        return { success: false, error: lastError, attempts: attempt };
      }
    } catch (err: any) {
      lastError = err?.name === 'AbortError' ? 'Telegram API request timeout' : (err?.message || 'Network error');
      console.error(`[Telegram Business Assistant] Request exception (attempt ${attempt}/${maxAttempts}):`, lastError);
    }

    if (attempt < maxAttempts) {
      await new Promise(resolve => setTimeout(resolve, 600));
    }
  }

  return { success: false, error: lastError, attempts: maxAttempts };
}

// ==========================================
// WhatsApp Message Templates (Phase 5 - 16)
// ==========================================

export function buildWelcomeWhatsAppMessage(params: {
  ownerName: string;
  businessName: string;
}): string {
  const name = params.ownerName || 'Partner';
  const biz = params.businessName || 'your business';
  return (
    `Hello ${name}!\n\n` +
    `Greetings from MeatCity — Meat that matters.\n\n` +
    `Thank you for registering ${biz} as our wholesale business partner.\n\n` +
    `Your application has been received and is currently under review by our Turbhe Hub desk.\n\n` +
    `We will notify you as soon as your wholesale account is approved.\n\n` +
    `Looking forward to serving your business!\n\n` +
    `Team MeatCity — Turbhe Hub, Navi Mumbai\n` +
    `+91 79776 30912`
  );
}

export function buildApprovalWhatsAppMessage(params: {
  ownerName: string;
  businessName: string;
  catalogueUrl?: string;
}): string {
  const name = params.ownerName || 'Partner';
  const biz = params.businessName || 'your business';
  const catUrl = params.catalogueUrl || 'https://www.meatcity.in/login?redirect=/';
  return (
    `Congratulations ${name}!\n\n` +
    `Welcome to the MeatCity Business Family.\n\n` +
    `Your wholesale account for ${biz} has been successfully approved.\n\n` +
    `You can now explore our wholesale products, check the latest published prices and place your orders online.\n\n` +
    `Start ordering here:\n` +
    `${catUrl}\n\n` +
    `We look forward to building a successful and long-term business relationship with you.\n\n` +
    `MeatCity — Meat that matters.\n` +
    `Turbhe Hub: +91 79776 30912`
  );
}

export function buildLowCreditWhatsAppMessage(params: {
  ownerName: string;
  creditLimit: number;
  usedCredit: number;
  availableCredit: number;
  outstandingBalance: number;
}): string {
  const name = params.ownerName || 'Partner';
  return (
    `Hello ${name}!\n\n` +
    `Greetings from MeatCity.\n\n` +
    `This is a friendly update regarding your wholesale credit account:\n\n` +
    `• Credit Limit: ₹${params.creditLimit.toLocaleString('en-IN')}\n` +
    `• Utilized Credit: ₹${params.usedCredit.toLocaleString('en-IN')}\n` +
    `• Available Credit: ₹${params.availableCredit.toLocaleString('en-IN')}\n` +
    `• Outstanding Balance: ₹${params.outstandingBalance.toLocaleString('en-IN')}\n\n` +
    `We kindly request you to arrange a payment to maintain sufficient credit for your upcoming orders.\n\n` +
    `Thank you for your continued support.\n\n` +
    `Team MeatCity`
  );
}

export function buildCreditExhaustedWhatsAppMessage(params: {
  ownerName: string;
  businessName: string;
  creditLimit: number;
  outstandingBalance: number;
}): string {
  const name = params.ownerName || 'Partner';
  return (
    `Hello ${name}!\n\n` +
    `Greetings from MeatCity.\n\n` +
    `This is an important update regarding your wholesale credit account for ${params.businessName}:\n\n` +
    `Your credit limit of ₹${params.creditLimit.toLocaleString('en-IN')} is currently fully utilized with an outstanding balance of ₹${params.outstandingBalance.toLocaleString('en-IN')}.\n\n` +
    `To ensure smooth delivery of your next order, please arrange a payment settlement today.\n\n` +
    `Pay or review statement: https://www.meatcity.in/login?redirect=/\n\n` +
    `Thank you,\nTeam MeatCity`
  );
}

export function buildBalanceStatementWhatsAppMessage(params: {
  ownerName: string;
  businessName: string;
  outstandingBalance: number;
  lastPayment?: number;
  lastPaymentDate?: string;
}): string {
  const name = params.ownerName || 'Partner';
  const nowStr = new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' });
  const paymentLine = params.lastPayment
    ? `• Last Payment: ₹${params.lastPayment.toLocaleString('en-IN')} (${params.lastPaymentDate || 'Recent'})\n`
    : '';

  return (
    `Hello ${name}!\n\n` +
    `Greetings from MeatCity.\n\n` +
    `Please find your current wholesale account summary:\n\n` +
    `• Business: ${params.businessName}\n` +
    `• Outstanding Balance: ₹${params.outstandingBalance.toLocaleString('en-IN')}\n` +
    paymentLine +
    `• Statement Date: ${nowStr} IST\n\n` +
    `Kindly review your account and let us know if you require any clarification.\n\n` +
    `Thank you for your continued business.\n\n` +
    `Team MeatCity`
  );
}

export function buildPaymentDueWhatsAppMessage(params: {
  ownerName: string;
  amountDue: number;
  dueDate: string;
}): string {
  const name = params.ownerName || 'Partner';
  return (
    `Hello ${name}!\n\n` +
    `Greetings from MeatCity.\n\n` +
    `This is a gentle reminder regarding your wholesale account settlement.\n\n` +
    `• Amount Due: ₹${params.amountDue.toLocaleString('en-IN')}\n` +
    `• Settlement Date: ${params.dueDate}\n\n` +
    `We kindly request you to arrange the pending payment as per our agreed settlement schedule.\n\n` +
    `If the payment has already been made, please let us know so we can verify and update our records.\n\n` +
    `Thank you for your cooperation and continued support.\n\n` +
    `Team MeatCity`
  );
}

export function buildPaymentReceivedWhatsAppMessage(params: {
  ownerName: string;
  businessName?: string;
  amount: number;
  updatedBalance: number;
  updatedCredit: number;
  reference?: string;
  paymentDate?: string;
}): string {
  const name = params.ownerName || 'Partner';
  const biz = params.businessName ? ` for ${params.businessName}` : '';
  const refLine = params.reference ? `• Reference: ${params.reference}\n` : '';
  const dateLine = params.paymentDate ? `• Date: ${params.paymentDate}\n` : '';

  return (
    `Hello ${name}!\n\n` +
    `Thank you for your payment of ₹${params.amount.toLocaleString('en-IN')}.\n\n` +
    `Your payment has been successfully recorded in your MeatCity wholesale account${biz}.\n\n` +
    refLine +
    dateLine +
    `• Updated Outstanding Balance: ₹${params.updatedBalance.toLocaleString('en-IN')}\n` +
    `• Available Credit: ₹${params.updatedCredit.toLocaleString('en-IN')}\n\n` +
    `We appreciate your timely payment and continued partnership.\n\n` +
    `Team MeatCity — Turbhe Hub: +91 79776 30912`
  );
}

export function buildPaymentOverdueWhatsAppMessage(params: {
  ownerName: string;
  businessName: string;
  amountOverdue: number;
  dueDate: string;
}): string {
  const name = params.ownerName || 'Partner';
  const biz = params.businessName || 'your business';
  return (
    `Hello ${name}!\n\n` +
    `Greetings from MeatCity.\n\n` +
    `This is an important update regarding the outstanding settlement for ${biz}.\n\n` +
    `• Overdue Amount: ₹${params.amountOverdue.toLocaleString('en-IN')}\n` +
    `• Scheduled Due Date: ${params.dueDate}\n\n` +
    `The agreed credit period has expired. We kindly request you to prioritize and arrange this payment settlement today to prevent disruption to your wholesale orders.\n\n` +
    `Check account or pay online: https://www.meatcity.in/login?redirect=/\n\n` +
    `If the payment has already been transferred, kindly share the payment reference so we can update your ledger.\n\n` +
    `Thank you,\nTeam MeatCity — Turbhe Hub: +91 79776 30912`
  );
}

export function buildWholesaleRatesWhatsAppMessage(params: {
  ownerName: string;
  businessName?: string;
  effectiveDate: string;
  rateListText: string;
}): string {
  const name = params.ownerName || 'Partner';
  return (
    `Hello ${name}!\n\n` +
    `🍗 *MEATCITY WHOLESALE — TODAY'S PRODUCT RATES* 📊\n` +
    `📅 Effective Date: ${params.effectiveDate}\n` +
    `📍 Fresh Batch Dispatch — Turbhe Hub, Navi Mumbai\n\n` +
    `${params.rateListText.trim()}\n\n` +
    `👉 *Place Wholesale Order:*\n` +
    `https://www.meatcity.in/login?redirect=/\n\n` +
    `Quality cuts guaranteed. 100% Halal certified.\n` +
    `MeatCity — Meat that matters.`
  );
}

export function buildCashCollectionWhatsAppMessage(params: {
  ownerName: string;
  businessName: string;
  amount: number;
  status: string;
  preferredDate?: string;
  requestId?: string;
}): string {
  const name = params.ownerName || 'Partner';
  const reqStr = params.requestId ? ` (Ref: #${params.requestId})` : '';
  let statusDetail = 'Our Turbhe collection executive has received your pickup request.';
  if (params.status.toLowerCase() === 'collected' || params.status.toLowerCase() === 'completed') {
    statusDetail = 'Cash pickup has been successfully received and submitted for ledger settlement.';
  }

  return (
    `Hello ${name}!\n\n` +
    `Greetings from MeatCity.\n\n` +
    `Update on your B2B Cash Collection Request${reqStr} for ${params.businessName}:\n\n` +
    `• Amount: ₹${params.amount.toLocaleString('en-IN')}\n` +
    `• Status: ${params.status}\n` +
    (params.preferredDate ? `• Scheduled Date: ${params.preferredDate}\n` : '') +
    `\n${statusDetail}\n\n` +
    `Thank you for your business.\n` +
    `Team MeatCity — Turbhe Hub: +91 79776 30912`
  );
}

export function buildFirstOrderWhatsAppMessage(params: {
  ownerName: string;
  catalogueUrl?: string;
}): string {
  const name = params.ownerName || 'Partner';
  const catUrl = params.catalogueUrl || 'https://www.meatcity.in/login?redirect=/';
  return (
    `Hello ${name}!\n\n` +
    `Hope you are doing well.\n\n` +
    `Your MeatCity wholesale account is ready.\n\n` +
    `Have you had a chance to explore our latest wholesale products and prices?\n\n` +
    `We would be happy to assist you with your daily chicken and mutton requirements.\n\n` +
    `You can start with a trial order here:\n` +
    `${catUrl}\n\n` +
    `Looking forward to serving your business.\n\n` +
    `Team MeatCity`
  );
}

export function buildInactiveCustomerWhatsAppMessage(params: {
  ownerName: string;
  businessName: string;
  catalogueUrl?: string;
}): string {
  const name = params.ownerName || 'Partner';
  const catUrl = params.catalogueUrl || 'https://www.meatcity.in/login?redirect=/';
  return (
    `Hello ${name}!\n\n` +
    `Greetings from MeatCity Turbhe Hub.\n\n` +
    `We noticed it's been a few days since your last order for ${params.businessName}.\n\n` +
    `Tomorrow morning's fresh batch cuts (Whole chicken, Breast Boneless, Curry cut) are ready for dispatch.\n\n` +
    `Check today's published wholesale prices and place your order online:\n` +
    `${catUrl}\n\n` +
    `Need a custom sample cut? Reply directly to connect with our Turbhe dispatch team.\n\n` +
    `MeatCity — Meat that matters.`
  );
}

// ==========================================
// Action Alert Dispatches (Phase 5 - 17)
// ==========================================

function escapeTelegramHtml(str?: string): string {
  if (!str) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export async function notifyNewB2BRegistration(
  applicant: {
    id?: string;
    business_name?: string;
    full_name?: string;
    hotel_name?: string;
    phone?: string;
    shop_address?: string;
    pincode?: string;
    daily_kg?: number | string;
    expected_monthly_volume?: number | string;
    status?: string;
    whatsapp_account_consent?: boolean;
    whatsapp_credit_consent?: boolean;
    whatsapp_promo_consent?: boolean;
    whatsapp_marketing_consent?: boolean;
    created_at?: string;
  },
  options?: { forceRetry?: boolean }
) {
  const entityId = applicant.id || normalizeIndianPhone(applicant.phone) || 'unknown';

  // Idempotency guard: prevent duplicate registration notifications unless manual recovery/retry requested
  if (!options?.forceRetry && applicant.id) {
    const existing = await getTelegramBusinessEvent('b2b_registration', applicant.id);
    if (existing && existing.status === 'sent') {
      return { success: true, duplicatePrevented: true, messageId: existing.messageId, attempts: 0 };
    }
  }

  const regDate = applicant.created_at ? new Date(applicant.created_at) : new Date();
  const istTime = isNaN(regDate.getTime())
    ? new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' })
    : regDate.toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' });

  const biz = applicant.business_name || applicant.hotel_name || 'Wholesale Partner';
  const owner = applicant.full_name || 'Partner';
  const phone = applicant.phone || '';
  const monthlyReq = applicant.expected_monthly_volume || applicant.daily_kg || 'Not specified';
  const appStatus =
    applicant.status === 'active' || applicant.status === 'approved'
      ? 'Approved & Active'
      : applicant.status === 'rejected'
      ? 'Rejected'
      : 'Under Review';

  const accountConsent = applicant.whatsapp_account_consent === true;
  const creditConsent = applicant.whatsapp_credit_consent === true;
  const promoConsent = applicant.whatsapp_promo_consent === true;
  const marketingConsent = applicant.whatsapp_marketing_consent === true;

  const welcomeText = buildWelcomeWhatsAppMessage({
    ownerName: owner,
    businessName: biz,
  });
  const cleanPhone = normalizeIndianPhone(phone);
  const adminBaseUrl = 'https://www.meatcity.in/admin';
  const welcomeButtonUrl =
    cleanPhone.length >= 10 && accountConsent
      ? buildWhatsAppClickUrl(phone, welcomeText)
      : `${adminBaseUrl}/whatsapp-send?type=welcome&userId=${encodeURIComponent(entityId)}`;

  const reviewAppUrl = applicant.id
    ? `${adminBaseUrl}?tab=approvals&highlight=${encodeURIComponent(applicant.id)}`
    : `${adminBaseUrl}?tab=approvals`;
  const customerDetailsUrl = applicant.id
    ? `${adminBaseUrl}/customers/${encodeURIComponent(applicant.id)}`
    : `${adminBaseUrl}?tab=customers`;

  const text = (
    `🆕 <b>NEW B2B CUSTOMER REGISTRATION</b>\n\n` +
    `👤 <b>Owner Name:</b> ${escapeTelegramHtml(owner)}\n` +
    `🏢 <b>Business Name:</b> ${escapeTelegramHtml(biz)}\n` +
    `🍽️ <b>Restaurant Name:</b> ${escapeTelegramHtml(applicant.hotel_name || 'Not specified')}\n` +
    `📱 <b>Registered WhatsApp:</b> ${escapeTelegramHtml(phone || 'N/A')}\n` +
    `📍 <b>Business Location:</b> ${escapeTelegramHtml(applicant.shop_address || 'Navi Mumbai')}\n` +
    `📮 <b>Delivery PIN Code:</b> ${escapeTelegramHtml(applicant.pincode || 'Not specified')}\n` +
    `📦 <b>Expected Monthly Requirement:</b> ${escapeTelegramHtml(String(monthlyReq))}\n` +
    `⏱️ <b>Registration Time:</b> ${istTime} IST\n` +
    `📋 <b>Application Status:</b> ${appStatus}\n\n` +
    `<b>Communication Preferences:</b>\n` +
    `• Account Alerts: ${accountConsent ? '✓ Opted In' : '✗ Not Selected'}\n` +
    `• Credit & Payments: ${creditConsent ? '✓ Opted In' : '✗ Not Selected'}\n` +
    `• Daily Product Rates: ${promoConsent ? '✓ Subscribed' : '✗ Not Selected'}\n` +
    `• Promotional Offers: ${marketingConsent ? '✓ Subscribed' : '✗ Not Selected'}`
  );

  const result = await sendBusinessTelegramMessage(text, {
    replyMarkup: {
      inline_keyboard: [
        [
          {
            text: accountConsent ? '💬 Send Welcome Message' : '💬 Welcome (Check Consent)',
            url: welcomeButtonUrl,
          },
          { text: '🔍 Review Application', url: reviewAppUrl },
        ],
        [
          { text: '👤 View Customer Details', url: customerDetailsUrl },
        ],
      ],
    },
  });

  await recordTelegramBusinessEvent({
    eventType: 'b2b_registration',
    entityId,
    status: result.success ? 'sent' : 'failed',
    messageId: result.messageId,
    error: result.error,
    attempts: result.attempts,
  });

  return result;
}

export async function notifyB2BApproval(
  partner: {
    id: string;
    business_name?: string;
    full_name?: string;
    phone?: string;
    credit_limit?: number;
  },
  options?: { forceRetry?: boolean }
) {
  if (!options?.forceRetry) {
    const existing = await getTelegramBusinessEvent('b2b_approval', partner.id);
    if (existing && existing.status === 'sent') {
      return { success: true, duplicatePrevented: true, messageId: existing.messageId, attempts: 0 };
    }
  }

  const istTime = new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' });
  const biz = partner.business_name || 'Wholesale Partner';
  const owner = partner.full_name || 'Partner';
  const phone = partner.phone || '';
  const credit = (partner.credit_limit || 2500).toLocaleString('en-IN');
  const catUrl = 'https://www.meatcity.in/login?redirect=/';

  const approvalText = buildApprovalWhatsAppMessage({
    ownerName: owner,
    businessName: biz,
    catalogueUrl: catUrl,
  });
  const approvalUrl = buildWhatsAppClickUrl(phone, approvalText);
  const adminBaseUrl = 'https://www.meatcity.in/admin';

  const text = (
    `🍗 <b>B2B CUSTOMER APPROVED</b>\n\n` +
    `🏢 <b>Business:</b> ${escapeTelegramHtml(biz)}\n` +
    `👤 <b>Owner:</b> ${escapeTelegramHtml(owner)}\n` +
    `📞 <b>Mobile:</b> ${escapeTelegramHtml(phone || 'N/A')}\n` +
    `⏱️ <b>Approval Time:</b> ${istTime} IST\n` +
    `🛡️ <b>Account Status:</b> Approved\n` +
    `🔓 <b>Wholesale Access:</b> Active (Credit Line: ₹${credit})\n` +
    `🛒 <b>Catalogue Link:</b> ${catUrl}\n` +
    `📦 <b>First Order:</b> Not yet placed`
  );

  const result = await sendBusinessTelegramMessage(text, {
    replyMarkup: {
      inline_keyboard: [
        [
          { text: '💬 Send Approval Greeting', url: approvalUrl },
          { text: '📊 Share Latest Rates', url: `${adminBaseUrl}?tab=daily-rates` },
        ],
        [
          { text: '👤 View Customer Details', url: `${adminBaseUrl}/customers/${encodeURIComponent(partner.id)}` },
        ],
      ],
    },
  });

  await recordTelegramBusinessEvent({
    eventType: 'b2b_approval',
    entityId: partner.id,
    status: result.success ? 'sent' : 'failed',
    messageId: result.messageId,
    error: result.error,
    attempts: result.attempts,
  });

  return result;
}

export async function notifyLowCredit(partner: {
  id: string;
  business_name?: string;
  full_name?: string;
  phone?: string;
  credit_limit: number;
  credit_used: number;
  credit_available: number;
  outstanding_balance: number;
  last_payment?: number;
  last_payment_date?: string;
}) {
  const istTime = new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' });
  const biz = partner.business_name || 'Partner';
  const utilization = partner.credit_limit > 0
    ? Math.round((partner.credit_used / partner.credit_limit) * 100)
    : 100;

  const adminBaseUrl = 'https://www.meatcity.in/admin';
  const freshSendUrl = `${adminBaseUrl}/whatsapp-send?type=low_credit&userId=${partner.id}`;

  const text = (
    `⚠️ <b>LOW CREDIT ALERT</b>\n\n` +
    `🏢 <b>Business:</b> ${biz}\n` +
    `💳 <b>Credit Limit:</b> ₹${partner.credit_limit.toLocaleString('en-IN')}\n` +
    `📉 <b>Used Credit:</b> ₹${partner.credit_used.toLocaleString('en-IN')}\n` +
    `💰 <b>Available Credit:</b> ₹${partner.credit_available.toLocaleString('en-IN')}\n` +
    `📊 <b>Credit Utilization:</b> ${utilization}%\n` +
    `🧾 <b>Outstanding Balance:</b> ₹${partner.outstanding_balance.toLocaleString('en-IN')}\n` +
    (partner.last_payment ? `💵 <b>Last Payment:</b> ₹${partner.last_payment.toLocaleString('en-IN')} (${partner.last_payment_date || 'Recent'})\n` : '') +
    `⏱️ <b>Balance Updated:</b> ${istTime} IST`
  );

  return sendBusinessTelegramMessage(text, {
    replyMarkup: {
      inline_keyboard: [
        [
          { text: '💬 Prepare WhatsApp Reminder', url: freshSendUrl },
          { text: '📖 View Customer Ledger', url: `${adminBaseUrl}?tab=customers` },
        ],
        [
          { text: '👤 View Customer Details', url: `${adminBaseUrl}?tab=customers` },
        ],
      ],
    },
  });
}

export async function notifyCreditExhausted(partner: {
  id: string;
  business_name?: string;
  full_name?: string;
  phone?: string;
  credit_limit: number;
  credit_used: number;
  credit_available: number;
  outstanding_balance: number;
}) {
  const istTime = new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' });
  const biz = partner.business_name || 'Partner';
  const adminBaseUrl = 'https://www.meatcity.in/admin';
  const freshSendUrl = `${adminBaseUrl}/whatsapp-send?type=credit_exhausted&userId=${partner.id}`;

  const text = (
    `🚨 <b>CREDIT LIMIT EXHAUSTED ALERT</b>\n\n` +
    `🏢 <b>Business:</b> ${biz}\n` +
    `💳 <b>Credit Limit:</b> ₹${partner.credit_limit.toLocaleString('en-IN')}\n` +
    `📉 <b>Used Credit:</b> ₹${partner.credit_used.toLocaleString('en-IN')}\n` +
    `🔴 <b>Available Credit:</b> ₹0 (EXHAUSTED)\n` +
    `🧾 <b>Outstanding Balance:</b> ₹${partner.outstanding_balance.toLocaleString('en-IN')}\n` +
    `⏱️ <b>Alert Triggered:</b> ${istTime} IST\n\n` +
    `<i>Further credit orders cannot be placed until payment is recorded.</i>`
  );

  return sendBusinessTelegramMessage(text, {
    replyMarkup: {
      inline_keyboard: [
        [
          { text: '💬 Prepare Credit Reminder', url: freshSendUrl },
          { text: '📖 Open Customer Ledger', url: `${adminBaseUrl}?tab=customers` },
        ],
      ],
    },
  });
}

export async function notifyCashCollection(collection: {
  id: string;
  business_name?: string;
  customer_name?: string;
  customer_phone?: string;
  amount: number;
  status: string;
  preferred_date?: string;
  remarks?: string;
}, eventType: 'new_request' | 'completed' | 'handover_pending') {
  const istTime = new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' });
  const adminBaseUrl = 'https://www.meatcity.in/admin';

  let title = '💵 <b>CASH COLLECTION UPDATE</b>';
  if (eventType === 'new_request') title = '💵 <b>NEW CASH COLLECTION REQUEST</b>';
  if (eventType === 'completed') title = '✅ <b>CASH COLLECTION COMPLETED</b>';
  if (eventType === 'handover_pending') title = '⏳ <b>CASH HANDOVER PENDING</b>';

  const text = (
    `${title}\n\n` +
    `🆔 <b>Request ID:</b> <code>#${collection.id}</code>\n` +
    `🏢 <b>Business:</b> ${collection.business_name || 'N/A'}\n` +
    `👤 <b>Customer:</b> ${collection.customer_name || 'N/A'}\n` +
    `📞 <b>Mobile:</b> ${collection.customer_phone || 'N/A'}\n` +
    `💰 <b>Amount:</b> ₹${Number(collection.amount).toLocaleString('en-IN')}\n` +
    `📅 <b>Preferred Date:</b> ${collection.preferred_date || 'Today'}\n` +
    `📌 <b>Current Status:</b> ${collection.status}\n` +
    (collection.remarks ? `📝 <b>Remarks:</b> ${collection.remarks}\n` : '') +
    `⏱️ <b>Time:</b> ${istTime} IST`
  );

  return sendBusinessTelegramMessage(text, {
    replyMarkup: {
      inline_keyboard: [
        [
          { text: '📋 View Collection Request', url: `${adminBaseUrl}?tab=cash-collection` },
          { text: '📖 View Customer Ledger', url: `${adminBaseUrl}?tab=customers` },
        ],
      ],
    },
  });
}

export async function notifyPaymentReceived(payment: {
  userId: string;
  business_name: string;
  owner_name?: string;
  phone?: string;
  amount: number;
  method: string;
  reference?: string;
  previous_balance: number;
  new_balance: number;
  new_credit: number;
}) {
  const istTime = new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' });
  const adminBaseUrl = 'https://www.meatcity.in/admin';
  const ackUrl = `${adminBaseUrl}/whatsapp-send?type=payment_ack&userId=${payment.userId}&amount=${payment.amount}`;

  const text = (
    `💵 <b>WHOLESALE PAYMENT RECORDED</b>\n\n` +
    `🏢 <b>Business:</b> ${payment.business_name}\n` +
    `💰 <b>Payment Amount:</b> ₹${payment.amount.toLocaleString('en-IN')}\n` +
    `💳 <b>Payment Method:</b> ${payment.method}\n` +
    `🧾 <b>Reference:</b> ${payment.reference || 'Cash Settlement'}\n` +
    `📉 <b>Previous Outstanding:</b> ₹${payment.previous_balance.toLocaleString('en-IN')}\n` +
    `✅ <b>Updated Outstanding:</b> ₹${payment.new_balance.toLocaleString('en-IN')}\n` +
    `🟢 <b>Updated Available Credit:</b> ₹${payment.new_credit.toLocaleString('en-IN')}\n` +
    `⏱️ <b>Recorded At:</b> ${istTime} IST`
  );

  return sendBusinessTelegramMessage(text, {
    replyMarkup: {
      inline_keyboard: [
        [
          { text: '💬 Send WhatsApp Ack', url: ackUrl },
          { text: '📖 View Updated Ledger', url: `${adminBaseUrl}?tab=customers` },
        ],
      ],
    },
  });
}

export async function notifyWholesaleRatesPublished(rateData: {
  paperRate: number;
  effectiveDate: string;
  updatedProductsCount: number;
  sampleItems?: Array<{ name: string; price: number; unit: string }>;
}) {
  const istTime = new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' });
  const adminBaseUrl = 'https://www.meatcity.in/admin';

  let sampleText = '';
  if (rateData.sampleItems && rateData.sampleItems.length > 0) {
    sampleText = rateData.sampleItems.slice(0, 5).map(it => `• <b>${it.name}:</b> ₹${it.price}/${it.unit}`).join('\n') + '\n\n';
  }

  const text = (
    `📈 <b>DAILY WHOLESALE PRODUCT RATES PUBLISHED</b>\n\n` +
    `📅 <b>Effective Date:</b> ${rateData.effectiveDate}\n` +
    `📦 <b>Products Updated:</b> ${rateData.updatedProductsCount} items\n` +
    `⏱️ <b>Published At:</b> ${istTime} IST\n\n` +
    `<b>Published Customer Prices:</b>\n` +
    sampleText +
    `👉 Wholesale prices are live on MeatCity catalogue.\n` +
    `<i>Internal paper rates and multiplier formulas remain protected.</i>`
  );

  return sendBusinessTelegramMessage(text, {
    replyMarkup: {
      inline_keyboard: [
        [
          { text: '📊 View Rate Manager', url: `${adminBaseUrl}?tab=daily-rates` },
          { text: '📲 Share With Consenting B2B', url: `${adminBaseUrl}?tab=b2b-onboarding` },
        ],
        [
          { text: '🍗 Open Live Catalogue', url: 'https://www.meatcity.in/login?redirect=/' },
        ],
      ],
    },
  });
}

// ==========================================
// Consolidated Business Summary (Phase 17)
// ==========================================

export async function generateDailyBusinessSummary(): Promise<string> {
  const supabase = getServiceClient();
  const istTime = new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' });

  // 1. Fetch B2B Users
  const { data: b2bUsers } = await supabase
    .from('users')
    .select('*')
    .eq('user_type', 'b2b');

  const totalB2B = b2bUsers || [];
  const activeB2B = totalB2B.filter(u => u.status === 'active' || u.status === 'approved');
  const pendingB2B = totalB2B.filter(u => u.status === 'pending');

  // Financial calculations
  const totalOutstanding = activeB2B.reduce((sum, u) => sum + (Number(u.outstanding_balance) || 0), 0);
  const lowCreditUsers = activeB2B.filter(u => {
    const limit = Number(u.credit_limit) || 0;
    const avail = Number(u.credit_available) || 0;
    return limit > 0 && (avail / limit) <= 0.20 && avail > 0;
  });
  const exhaustedCreditUsers = activeB2B.filter(u => {
    const limit = Number(u.credit_limit) || 0;
    const avail = Number(u.credit_available) || 0;
    return limit > 0 && avail <= 0;
  });

  // Today's date in IST
  const todayIST = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
  const dueTodayUsers = activeB2B.filter(u => u.payment_due_date === todayIST && (Number(u.outstanding_balance) || 0) > 0);
  const overdueUsers = activeB2B.filter(u => u.payment_due_date && u.payment_due_date < todayIST && (Number(u.outstanding_balance) || 0) > 0);
  const totalOverdueAmount = overdueUsers.reduce((sum, u) => sum + (Number(u.outstanding_balance) || 0), 0);

  // 2. Orders & Conversions
  const { data: orders } = await supabase
    .from('orders')
    .select('customer_id, user_id, status, total, created_at');

  const customerOrderSet = new Set((orders || []).map(o => o.customer_id || o.user_id).filter(Boolean));
  const awaitingFirstOrder = activeB2B.filter(u => !customerOrderSet.has(u.id));

  // 3. Cash Collections
  const { data: collections } = await supabase
    .from('cash_collection_requests')
    .select('*');

  const pendingCollections = (collections || []).filter(c => c.status === 'Pending');
  const pendingCollectionAmount = pendingCollections.reduce((sum, c) => sum + (Number(c.amount) || 0), 0);

  // 4. Latest Paper Rate
  const { data: latestRate } = await supabase
    .from('b2b_paper_rates')
    .select('effective_date, status, current_rate')
    .order('effective_date', { ascending: false })
    .limit(1)
    .maybeSingle();

  const isRateToday = latestRate?.effective_date === todayIST;

  return (
    `📊 <b>MEATCITY DAILY BUSINESS SUMMARY</b>\n` +
    `<i>Turbhe Hub, Navi Mumbai • ${istTime} IST</i>\n\n` +
    `👥 <b>B2B Customers & Applications:</b>\n` +
    `• Active Wholesale Accounts: <b>${activeB2B.length}</b>\n` +
    `• Pending Applications: <b>${pendingB2B.length}</b>\n` +
    `• Awaiting First Order: <b>${awaitingFirstOrder.length}</b>\n\n` +
    `💳 <b>Credit & Balances:</b>\n` +
    `• Total Outstanding B2B: <b>₹${totalOutstanding.toLocaleString('en-IN')}</b>\n` +
    `• Accounts with Low Credit (≤20%): <b>${lowCreditUsers.length}</b>\n` +
    `• Accounts with Exhausted Credit: <b>${exhaustedCreditUsers.length}</b>\n` +
    `• Payments Due Today: <b>${dueTodayUsers.length}</b>\n` +
    `• Overdue Amount: <b>₹${totalOverdueAmount.toLocaleString('en-IN')}</b> (${overdueUsers.length} accounts)\n\n` +
    `💵 <b>Cash Collections:</b>\n` +
    `• Pending Pickup Requests: <b>${pendingCollections.length}</b> (₹${pendingCollectionAmount.toLocaleString('en-IN')})\n\n` +
    `📈 <b>Daily Wholesale Rates:</b>\n` +
    `• Status: <b>${isRateToday ? `✓ Published Today (₹${latestRate?.current_rate}/kg)` : '⚠️ Not yet published for today'}</b>`
  );
}
