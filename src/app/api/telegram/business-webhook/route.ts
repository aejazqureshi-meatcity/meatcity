import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import {
  generateDailyBusinessSummary,
  buildWelcomeWhatsAppMessage,
  buildWhatsAppClickUrl,
  sendBusinessTelegramMessage,
} from '@/lib/telegram/business-assistant';
import { generateWhatsAppRateList } from '@/lib/pricing/b2b-pricing-service';

export const dynamic = 'force-dynamic';

function getServiceClient() {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY!;
  return createClient(supabaseUrl, serviceKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
}

const ADMIN_URL = 'https://www.meatcity.in/admin';

async function sendTelegramReply(chatId: string | number, text: string, replyMarkup?: any) {
  const token = process.env.TELEGRAM_BUSINESS_BOT_TOKEN;
  if (!token) return;

  const payload: any = {
    chat_id: chatId,
    text,
    parse_mode: 'HTML',
    disable_web_page_preview: true,
  };
  if (replyMarkup) payload.reply_markup = replyMarkup;

  try {
    await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
  } catch (e) {
    console.error('Failed to send Telegram reply:', e);
  }
}

async function answerCallbackQuery(callbackQueryId: string, text?: string) {
  const token = process.env.TELEGRAM_BUSINESS_BOT_TOKEN;
  if (!token) return;
  try {
    await fetch(`https://api.telegram.org/bot${token}/answerCallbackQuery`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ callback_query_id: callbackQueryId, text }),
    });
  } catch (e) {
    console.error('Failed to answer callback query:', e);
  }
}

export async function GET() {
  return NextResponse.json({
    status: 'online',
    bot: 'MeatCityBusinessAssistant_bot',
    chat_id_configured: !!process.env.TELEGRAM_BUSINESS_CHAT_ID,
    timestamp: new Date().toISOString(),
  });
}

export async function POST(request: Request) {
  try {
    const update = await request.json();
    const authorizedChatId = String(process.env.TELEGRAM_BUSINESS_CHAT_ID || '708951705');

    // 1. Handle incoming message
    const message = update.message;
    const callbackQuery = update.callback_query;

    const fromChatId = message ? String(message.chat.id) : (callbackQuery ? String(callbackQuery.message.chat.id) : null);
    if (!fromChatId) {
      return NextResponse.json({ ok: true });
    }

    // Security check: Only the authorized owner chat can access business data
    if (fromChatId !== authorizedChatId) {
      await sendTelegramReply(
        fromChatId,
        '⛔ <b>Access Denied</b>\n\nThis is a private MeatCity Business Assistant bot reserved for authorized store management.'
      );
      return NextResponse.json({ ok: true, unauthorized: true });
    }

    const command = message ? (message.text || '').trim().toLowerCase() : (callbackQuery?.data || '');

    if (callbackQuery) {
      await answerCallbackQuery(callbackQuery.id);
    }

    const supabase = getServiceClient();

    // 2. Command Router
    if (command === '/start' || command === 'cmd_start') {
      const welcomeMenu = (
        `👋 <b>Welcome, MeatCity Store Owner!</b>\n\n` +
        `I am your <b>MeatCity Business Assistant</b>.\n` +
        `I monitor B2B customer onboarding, daily wholesale rates, credit lines, payment due dates, and collections.\n\n` +
        `Tap an action below or send a command:`
      );

      await sendTelegramReply(fromChatId, welcomeMenu, {
        inline_keyboard: [
          [
            { text: '📊 Business Summary', callback_data: '/summary' },
            { text: '📝 Pending Apps', callback_data: '/applications' },
          ],
          [
            { text: '🧾 Outstanding Balances', callback_data: '/outstanding' },
            { text: '⚠️ Low Credit Accounts', callback_data: '/lowcredit' },
          ],
          [
            { text: '💵 Cash Collections', callback_data: '/collections' },
            { text: '📈 Today Wholesale Rates', callback_data: '/rates' },
          ],
          [
            { text: '⏰ First-Order Follow-ups', callback_data: '/followups' },
            { text: '⚙️ Settings', callback_data: '/settings' },
          ],
        ],
      });
      return NextResponse.json({ ok: true });
    }

    if (command === '/summary' || command === 'cmd_summary') {
      const summaryText = await generateDailyBusinessSummary();
      await sendTelegramReply(fromChatId, summaryText, {
        inline_keyboard: [
          [
            { text: '🧾 View Outstanding', callback_data: '/outstanding' },
            { text: '📝 Review Apps', url: `${ADMIN_URL}?tab=approvals` },
          ],
          [
            { text: '💵 Cash Collections', callback_data: '/collections' },
            { text: '📊 Open Admin Panel', url: ADMIN_URL },
          ],
        ],
      });
      return NextResponse.json({ ok: true });
    }

    if (command === '/applications' || command === 'cmd_applications') {
      const { data: pendingUsers } = await supabase
        .from('users')
        .select('*')
        .eq('user_type', 'b2b')
        .eq('status', 'pending')
        .order('created_at', { ascending: false });

      if (!pendingUsers || pendingUsers.length === 0) {
        await sendTelegramReply(fromChatId, '✓ <b>No pending B2B registrations.</b> All applications have been processed!');
        return NextResponse.json({ ok: true });
      }

      for (const u of pendingUsers.slice(0, 5)) {
        const welcomeText = buildWelcomeWhatsAppMessage({
          ownerName: u.full_name || 'Partner',
          businessName: u.business_name || 'Food Business',
        });
        const welcomeUrl = buildWhatsAppClickUrl(u.phone, welcomeText);

        const card = (
          `📋 <b>PENDING B2B APPLICATION</b>\n\n` +
          `🏢 <b>Business:</b> ${u.business_name || 'N/A'}\n` +
          `👤 <b>Applicant:</b> ${u.full_name || 'N/A'}\n` +
          `📞 <b>Mobile:</b> ${u.phone || 'N/A'}\n` +
          `📍 <b>Location:</b> ${u.shop_address || 'Navi Mumbai'}\n` +
          `GSTIN: ${u.gst_number || 'N/A'} | FSSAI: ${u.fssai_license || 'N/A'}`
        );

        await sendTelegramReply(fromChatId, card, {
          inline_keyboard: [
            [
              { text: '💬 Send Welcome WA', url: welcomeUrl },
              { text: '✅ Review & Approve', url: `${ADMIN_URL}?tab=approvals` },
            ],
          ],
        });
      }
      return NextResponse.json({ ok: true });
    }

    if (command === '/outstanding' || command === 'cmd_outstanding') {
      const { data: b2bUsers } = await supabase
        .from('users')
        .select('*')
        .eq('user_type', 'b2b')
        .gt('outstanding_balance', 0)
        .order('outstanding_balance', { ascending: false });

      if (!b2bUsers || b2bUsers.length === 0) {
        await sendTelegramReply(fromChatId, '🎉 <b>Zero Outstanding Balance!</b> All wholesale customer accounts are fully settled.');
        return NextResponse.json({ ok: true });
      }

      const totalOut = b2bUsers.reduce((sum, u) => sum + (Number(u.outstanding_balance) || 0), 0);

      let text = `🧾 <b>OUTSTANDING B2B BALANCES</b>\n`;
      text += `Total Outstanding: <b>₹${totalOut.toLocaleString('en-IN')}</b> across ${b2bUsers.length} accounts\n\n`;

      const topUsers = b2bUsers.slice(0, 5);
      topUsers.forEach((u, i) => {
        text += `${i + 1}. <b>${u.business_name || u.full_name}</b>\n`;
        text += `   Outstanding: <b>₹${Number(u.outstanding_balance).toLocaleString('en-IN')}</b> | Limit: ₹${Number(u.credit_limit).toLocaleString('en-IN')}\n`;
        text += `   📞 ${u.phone || 'N/A'}\n\n`;
      });

      const buttons: any[] = topUsers.map(u => [
        {
          text: `💬 Remind ${u.business_name?.slice(0, 15) || 'Partner'}`,
          url: `${ADMIN_URL}/whatsapp-send?type=balance_statement&userId=${u.id}`,
        },
      ]);
      buttons.push([{ text: '📖 Open Customer Directory', url: `${ADMIN_URL}?tab=customers` }]);

      await sendTelegramReply(fromChatId, text, { inline_keyboard: buttons });
      return NextResponse.json({ ok: true });
    }

    if (command === '/lowcredit' || command === 'cmd_lowcredit') {
      const { data: b2bUsers } = await supabase
        .from('users')
        .select('*')
        .eq('user_type', 'b2b')
        .eq('status', 'active');

      const lowCredit = (b2bUsers || []).filter(u => {
        const limit = Number(u.credit_limit) || 0;
        const avail = Number(u.credit_available) || 0;
        return limit > 0 && (avail / limit) <= 0.20;
      });

      if (lowCredit.length === 0) {
        await sendTelegramReply(fromChatId, '🟢 <b>All wholesale partners have healthy credit limits (>20% available).</b>');
        return NextResponse.json({ ok: true });
      }

      let text = `⚠️ <b>ACCOUNTS WITH LOW AVAILABLE CREDIT (≤20%)</b>\n\n`;
      lowCredit.slice(0, 5).forEach((u, i) => {
        const limit = Number(u.credit_limit) || 0;
        const avail = Number(u.credit_available) || 0;
        const util = limit > 0 ? Math.round(((limit - avail) / limit) * 100) : 100;

        text += `${i + 1}. <b>${u.business_name || u.full_name}</b>\n`;
        text += `   Available: <b>₹${avail.toLocaleString('en-IN')}</b> / ₹${limit.toLocaleString('en-IN')} (${util}% utilized)\n`;
        text += `   Outstanding: ₹${Number(u.outstanding_balance || 0).toLocaleString('en-IN')}\n\n`;
      });

      const buttons: any[] = lowCredit.slice(0, 4).map(u => [
        {
          text: `💬 Low Credit Reminder: ${u.business_name?.slice(0, 14) || 'Partner'}`,
          url: `${ADMIN_URL}/whatsapp-send?type=low_credit&userId=${u.id}`,
        },
      ]);
      buttons.push([{ text: '📖 View Customer Ledger', url: `${ADMIN_URL}?tab=customers` }]);

      await sendTelegramReply(fromChatId, text, { inline_keyboard: buttons });
      return NextResponse.json({ ok: true });
    }

    if (command === '/collections' || command === 'cmd_collections') {
      const { data: collections } = await supabase
        .from('cash_collection_requests')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(5);

      if (!collections || collections.length === 0) {
        await sendTelegramReply(fromChatId, '✓ <b>No cash collection requests found.</b>');
        return NextResponse.json({ ok: true });
      }

      let text = `💵 <b>RECENT CASH COLLECTION REQUESTS</b>\n\n`;
      collections.forEach(c => {
        text += `• <b>#${c.id}</b> — ${c.business_name || c.customer_name}\n`;
        text += `  Amount: <b>₹${Number(c.amount).toLocaleString('en-IN')}</b> | Status: <b>${c.status}</b>\n`;
        text += `  Date: ${c.preferred_date || 'Today'}\n\n`;
      });

      await sendTelegramReply(fromChatId, text, {
        inline_keyboard: [
          [{ text: '📋 Open Cash Collection Hub', url: `${ADMIN_URL}?tab=cash-collection` }],
        ],
      });
      return NextResponse.json({ ok: true });
    }

    if (command === '/rates' || command === 'cmd_rates') {
      let broadcastText = '';
      try {
        const rateRes = await generateWhatsAppRateList();
        broadcastText = typeof rateRes === 'string' ? rateRes : (rateRes?.plainText || '');
      } catch (err: any) {
        broadcastText = 'Error loading latest rates. Please check Admin Paper Rate Manager.';
      }

      await sendTelegramReply(fromChatId, `📈 <b>LATEST WHOLESALE PRODUCT RATES</b>\n\n<pre>${broadcastText.slice(0, 1500)}</pre>`, {
        inline_keyboard: [
          [
            { text: '📊 Manage Daily Rates', url: `${ADMIN_URL}?tab=daily-rates` },
            { text: '📲 Share With Consenting B2B', url: `${ADMIN_URL}?tab=b2b-onboarding` },
          ],
        ],
      });
      return NextResponse.json({ ok: true });
    }

    if (command === '/followups' || command === 'cmd_followups') {
      const { data: b2bUsers } = await supabase
        .from('users')
        .select('*')
        .eq('user_type', 'b2b')
        .eq('status', 'active');

      const { data: orders } = await supabase
        .from('orders')
        .select('customer_id');

      const orderedCustomerIds = new Set((orders || []).map(o => o.customer_id).filter(Boolean));
      const unconverted = (b2bUsers || []).filter(u => !orderedCustomerIds.has(u.id));

      if (unconverted.length === 0) {
        await sendTelegramReply(fromChatId, '🎉 <b>100% Conversion!</b> All active wholesale partners have placed orders.');
        return NextResponse.json({ ok: true });
      }

      let text = `⏰ <b>FIRST-ORDER FOLLOW-UPS NEEDED (${unconverted.length} Partners)</b>\n\n`;
      unconverted.slice(0, 5).forEach((u, i) => {
        text += `${i + 1}. <b>${u.business_name || u.full_name}</b>\n`;
        text += `   Approved with ₹${Number(u.credit_limit || 50000).toLocaleString('en-IN')} credit\n`;
        text += `   📞 ${u.phone || 'N/A'}\n\n`;
      });

      const buttons: any[] = unconverted.slice(0, 4).map(u => [
        {
          text: `💬 Send First Order Greeting: ${u.business_name?.slice(0, 14) || 'Partner'}`,
          url: `${ADMIN_URL}/whatsapp-send?type=first_order&userId=${u.id}`,
        },
      ]);
      buttons.push([{ text: '📲 Open B2B Onboarding Hub', url: `${ADMIN_URL}?tab=b2b-onboarding` }]);

      await sendTelegramReply(fromChatId, text, { inline_keyboard: buttons });
      return NextResponse.json({ ok: true });
    }

    if (command === '/customers' || command === 'cmd_customers') {
      const { data: b2bUsers } = await supabase
        .from('users')
        .select('*')
        .eq('user_type', 'b2b')
        .in('status', ['active', 'approved'])
        .order('business_name', { ascending: true })
        .limit(10);

      if (!b2bUsers || b2bUsers.length === 0) {
        await sendTelegramReply(fromChatId, 'ℹ️ <b>No active B2B customers found.</b>');
        return NextResponse.json({ ok: true });
      }

      let text = `👥 <b>ACTIVE B2B WHOLESALE CUSTOMERS (${b2bUsers.length})</b>\n\n`;
      b2bUsers.forEach((u, i) => {
        text += `${i + 1}. <b>${u.business_name || u.full_name}</b>\n`;
        text += `   Limit: ₹${Number(u.credit_limit || 0).toLocaleString('en-IN')} | Avail: ₹${Number(u.credit_available || 0).toLocaleString('en-IN')}\n`;
        text += `   Outstanding: ₹${Number(u.outstanding_balance || 0).toLocaleString('en-IN')} | 📞 ${u.phone || 'N/A'}\n\n`;
      });

      await sendTelegramReply(fromChatId, text, {
        inline_keyboard: [
          [{ text: '👤 Open Customer Management', url: `${ADMIN_URL}?tab=customers` }],
        ],
      });
      return NextResponse.json({ ok: true });
    }

    if (command === '/due' || command === 'cmd_due') {
      const todayIST = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
      const { data: dueUsers } = await supabase
        .from('users')
        .select('*')
        .eq('user_type', 'b2b')
        .eq('payment_due_date', todayIST)
        .gt('outstanding_balance', 0);

      if (!dueUsers || dueUsers.length === 0) {
        await sendTelegramReply(fromChatId, '🎉 <b>No payments due today!</b> All accounts are up to date.');
        return NextResponse.json({ ok: true });
      }

      let text = `📅 <b>PAYMENTS DUE TODAY (${todayIST})</b>\n\n`;
      dueUsers.forEach((u, i) => {
        text += `${i + 1}. <b>${u.business_name || u.full_name}</b>\n`;
        text += `   Amount Due: <b>₹${Number(u.outstanding_balance).toLocaleString('en-IN')}</b>\n`;
        text += `   📞 ${u.phone || 'N/A'}\n\n`;
      });

      const buttons: any[] = dueUsers.slice(0, 4).map(u => [
        {
          text: `💬 Send Payment Due Reminder: ${u.business_name?.slice(0, 14) || 'Partner'}`,
          url: `${ADMIN_URL}/whatsapp-send?type=payment_due&userId=${u.id}`,
        },
      ]);
      buttons.push([{ text: '📖 View Customer Directory', url: `${ADMIN_URL}?tab=customers` }]);

      await sendTelegramReply(fromChatId, text, { inline_keyboard: buttons });
      return NextResponse.json({ ok: true });
    }

    if (command === '/overdue' || command === 'cmd_overdue') {
      const todayIST = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
      const { data: overdueUsers } = await supabase
        .from('users')
        .select('*')
        .eq('user_type', 'b2b')
        .lt('payment_due_date', todayIST)
        .gt('outstanding_balance', 0);

      if (!overdueUsers || overdueUsers.length === 0) {
        await sendTelegramReply(fromChatId, '🟢 <b>No overdue accounts found!</b> All wholesale partners are within payment terms.');
        return NextResponse.json({ ok: true });
      }

      const totalOverdue = overdueUsers.reduce((sum, u) => sum + (Number(u.outstanding_balance) || 0), 0);
      let text = `🚨 <b>OVERDUE WHOLESALE ACCOUNTS</b>\n`;
      text += `Total Overdue: <b>₹${totalOverdue.toLocaleString('en-IN')}</b> across ${overdueUsers.length} accounts\n\n`;

      overdueUsers.slice(0, 5).forEach((u, i) => {
        text += `${i + 1}. <b>${u.business_name || u.full_name}</b>\n`;
        text += `   Overdue: <b>₹${Number(u.outstanding_balance).toLocaleString('en-IN')}</b> | Due Date: ${u.payment_due_date}\n`;
        text += `   📞 ${u.phone || 'N/A'}\n\n`;
      });

      const buttons: any[] = overdueUsers.slice(0, 4).map(u => [
        {
          text: `💬 Remind Overdue: ${u.business_name?.slice(0, 14) || 'Partner'}`,
          url: `${ADMIN_URL}/whatsapp-send?type=payment_due&userId=${u.id}`,
        },
      ]);
      buttons.push([{ text: '📖 View Customer Directory', url: `${ADMIN_URL}?tab=customers` }]);

      await sendTelegramReply(fromChatId, text, { inline_keyboard: buttons });
      return NextResponse.json({ ok: true });
    }

    if (command === '/settings' || command === 'cmd_settings') {
      const settingsText = (
        `⚙️ <b>MEATCITY BUSINESS ASSISTANT SETTINGS</b>\n\n` +
        `🤖 <b>Bot:</b> @MeatCityBusinessAssistant_bot\n` +
        `👤 <b>Authorized Owner Chat:</b> <code>${authorizedChatId}</code>\n` +
        `📉 <b>Low Credit Alert Threshold:</b> 20% available\n` +
        `🚨 <b>Credit Exhausted Alert:</b> Immediate at ₹0\n` +
        `💬 <b>WhatsApp Messaging:</b> Click-to-Chat (₹0 recurring cost)\n` +
        `🔒 <b>Security:</b> Fresh Balance Verification Engine Enabled\n` +
        `📍 <b>Hub Location:</b> Turbhe, Navi Mumbai\n\n` +
        `Configure thresholds and templates directly in the Admin Panel:`
      );

      await sendTelegramReply(fromChatId, settingsText, {
        inline_keyboard: [
          [{ text: '⚙️ Open Telegram Settings in Admin', url: `${ADMIN_URL}?tab=telegram-assistant` }],
          [{ text: '📊 Business Summary', callback_data: '/summary' }],
        ],
      });
      return NextResponse.json({ ok: true });
    }

    if (command === '/help' || command === 'cmd_help') {
      const helpText = (
        `📖 <b>MEATCITY BUSINESS ASSISTANT COMMANDS</b>\n\n` +
        `/start — Main Menu & Quick Actions\n` +
        `/summary — Real-time Business & Financial Summary\n` +
        `/applications — Pending B2B registration queue\n` +
        `/customers — Active wholesale customer directory\n` +
        `/outstanding — Ranked customer outstanding balances\n` +
        `/lowcredit — Accounts with ≤20% available credit\n` +
        `/due — Wholesale payments due today\n` +
        `/overdue — Overdue customer payment list\n` +
        `/collections — Active cash collection requests\n` +
        `/rates — Today's published wholesale product rates\n` +
        `/followups — Unconverted accounts awaiting first order\n` +
        `/settings — Bot connection & threshold settings\n` +
        `/help — This command guide`
      );
      await sendTelegramReply(fromChatId, helpText);
      return NextResponse.json({ ok: true });
    }

    // Default response for unrecognized messages
    await sendTelegramReply(fromChatId, `Tap /start to open the MeatCity Business Assistant main menu.`);
    return NextResponse.json({ ok: true });
  } catch (err: any) {
    console.error('[API /api/telegram/business-webhook] Error:', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
