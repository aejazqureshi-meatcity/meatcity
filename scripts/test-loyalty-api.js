const fs = require('fs');
const env = fs.readFileSync('.env.local', 'utf8');
const envVars = {};
env.split('\n').forEach(line => {
  const parts = line.split('=');
  if (parts.length >= 2) {
    const key = parts[0].trim();
    const val = parts.slice(1).join('=').trim().replace(/^["']|["']$/g, '');
    envVars[key] = val;
  }
});

const { createClient } = require('@supabase/supabase-js');
const supabase = createClient(envVars['NEXT_PUBLIC_SUPABASE_URL'], envVars['SUPABASE_SERVICE_ROLE_KEY'] || envVars['NEXT_PUBLIC_SUPABASE_ANON_KEY']);

async function testOverview() {
  console.log('Testing loyalty tables:');
  try {
    const { data: accounts, error: accErr } = await supabase
      .from('loyalty_accounts')
      .select('tier_id, points_balance, lifetime_points_earned, lifetime_points_redeemed, lifetime_spend, total_orders_completed, is_suspended');
    console.log('loyalty_accounts error:', accErr, 'count:', accounts?.length);

    const { count: completedStampCards, error: stampErr } = await supabase
      .from('loyalty_stamp_cards')
      .select('*', { count: 'exact', head: true })
      .eq('status', 'completed');
    console.log('loyalty_stamp_cards error:', stampErr, 'count:', completedStampCards);

    const { count: totalReferrals, error: refErr } = await supabase
      .from('loyalty_referrals')
      .select('*', { count: 'exact', head: true });
    console.log('loyalty_referrals error:', refErr, 'count:', totalReferrals);

    const { data: settings, error: settErr } = await supabase
      .from('loyalty_settings')
      .select('*');
    console.log('loyalty_settings error:', settErr, 'data:', settings);
  } catch (e) {
    console.error('Fatal error:', e);
  }
}

testOverview();
