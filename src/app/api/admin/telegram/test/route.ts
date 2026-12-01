import { NextResponse } from 'next/server';
import { verifyAdminSession } from '@/lib/auth-server';
import { sendBusinessTelegramMessage } from '@/lib/telegram/business-assistant';

export const dynamic = 'force-dynamic';
export const fetchCache = 'force-no-store';

export async function POST(request: Request) {
  try {
    const auth = await verifyAdminSession(request);
    if (!auth.authorized) {
      return NextResponse.json({ error: auth.error || 'Admin authorization required' }, { status: auth.status || 401 });
    }

    const istTime = new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' });

    const result = await sendBusinessTelegramMessage(
      `🔔 <b>MeatCity Business Assistant Test Alert</b>\n\n` +
      `Your Telegram Business Assistant is actively connected to MeatCity Turbhe Hub.\n` +
      `⏱️ <b>Timestamp:</b> ${istTime} IST\n` +
      `🛡️ <b>Status:</b> Operational & Authorized`,
      {
        replyMarkup: {
          inline_keyboard: [
            [
              { text: '📊 Open Admin Panel', url: 'https://www.meatcity.in/admin' },
              { text: '🍗 Live Catalogue', url: 'https://www.meatcity.in/login?redirect=/' },
            ],
          ],
        },
      }
    );

    if (!result.success) {
      return NextResponse.json({ error: result.error || 'Failed to dispatch test notification' }, { status: 500 });
    }

    return NextResponse.json({
      success: true,
      message: 'Test notification sent to owner Telegram chat successfully!',
      messageId: result.messageId,
      timestamp: istTime,
    });
  } catch (err: any) {
    console.error('[API /api/admin/telegram/test] Error:', err);
    return NextResponse.json({ error: err.message || 'Internal server error' }, { status: 500 });
  }
}
