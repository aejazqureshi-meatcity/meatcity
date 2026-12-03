import { NextRequest, NextResponse } from 'next/server';
import { verifyAdminSession } from '@/lib/auth-server';
import { getServiceSupabaseClient } from '@/lib/supabase/service';

export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest) {
  try {
    const auth = await verifyAdminSession(request);
    if (!auth.authorized || !auth.user) {
      return NextResponse.json(
        { error: auth.error || 'Owner authorization required to verify leads.' },
        { status: auth.status || 403 }
      );
    }

    const body = await request.json().catch(() => null);
    const leadId = typeof body?.leadId === 'string' ? body.leadId.trim() : '';

    if (!leadId) {
      return NextResponse.json({ error: 'leadId is required.' }, { status: 400 });
    }

    const supabase = getServiceSupabaseClient();
    const { data: existing, error: fetchError } = await supabase
      .from('sales_leads')
      .select('id, business_name, phone, opt_out, status')
      .eq('id', leadId)
      .maybeSingle();

    if (fetchError) {
      return NextResponse.json(
        { error: 'Failed to load lead for verification.' },
        { status: 500 }
      );
    }

    if (!existing) {
      return NextResponse.json({ error: 'Lead not found.' }, { status: 404 });
    }

    const verifiedAt = new Date().toISOString();
    const verifiedBy = auth.user.email || auth.user.id;

    const { data: updated, error: updateError } = await supabase
      .from('sales_leads')
      .update({
        is_verified: true,
        verified_at: verifiedAt,
        verified_by: verifiedBy,
        updated_at: verifiedAt,
      })
      .eq('id', leadId)
      .select('*')
      .single();

    if (updateError) {
      return NextResponse.json(
        { error: updateError.message || 'Failed to save lead verification.' },
        { status: 500 }
      );
    }

    return NextResponse.json({
      success: true,
      lead: updated,
    });
  } catch (error: any) {
    return NextResponse.json(
      { error: error?.message || 'Unexpected error verifying lead.' },
      { status: 500 }
    );
  }
}
