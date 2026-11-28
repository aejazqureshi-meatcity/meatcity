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
const supabaseAnon = createClient(envVars['NEXT_PUBLIC_SUPABASE_URL'], envVars['NEXT_PUBLIC_SUPABASE_ANON_KEY']);
const supabaseAdmin = createClient(envVars['NEXT_PUBLIC_SUPABASE_URL'], envVars['SUPABASE_SERVICE_ROLE_KEY']);

async function runAudit() {
  console.log('========================================');
  console.log('MEATCITY PRE-LAUNCH INTEGRATION AUDIT');
  console.log('========================================\n');

  let passed = 0;
  let failed = 0;

  // Test 1: Admin Login with 'adminpassword'
  try {
    const { data, error } = await supabaseAnon.auth.signInWithPassword({
      email: 'admin@meatcity.com',
      password: 'adminpassword'
    });
    if (!error && data?.user) {
      console.log('✅ TEST 1 PASSED: Admin login with "adminpassword" succeeded.');
      passed++;
    } else {
      console.error('❌ TEST 1 FAILED: Admin login with "adminpassword" failed:', error?.message);
      failed++;
    }
  } catch (e) {
    console.error('❌ TEST 1 EXCEPTION:', e.message);
    failed++;
  }

  // Test 2: Users ordering (created_at DESC)
  try {
    const { data: users, error } = await supabaseAdmin
      .from('users')
      .select('id, full_name, user_type, created_at')
      .order('created_at', { ascending: false });

    if (!error && users.length > 0) {
      let isSorted = true;
      for (let i = 0; i < users.length - 1; i++) {
        const t1 = new Date(users[i].created_at).getTime();
        const t2 = new Date(users[i+1].created_at).getTime();
        if (t1 < t2) { isSorted = false; break; }
      }
      if (isSorted) {
        console.log(`✅ TEST 2 PASSED: Users query strictly ordered newest first (${users.length} users).`);
        passed++;
      } else {
        console.error('❌ TEST 2 FAILED: Users query not in created_at DESC order.');
        failed++;
      }
    } else {
      console.error('❌ TEST 2 FAILED:', error?.message);
      failed++;
    }
  } catch (e) {
    console.error('❌ TEST 2 EXCEPTION:', e.message);
    failed++;
  }

  // Test 3: Orders ordering (created_at DESC, id DESC)
  try {
    const { data: orders, error } = await supabaseAdmin
      .from('orders')
      .select('id, total, status, created_at')
      .order('created_at', { ascending: false })
      .order('id', { ascending: false });

    if (!error && orders.length > 0) {
      let isSorted = true;
      for (let i = 0; i < orders.length - 1; i++) {
        const t1 = new Date(orders[i].created_at).getTime();
        const t2 = new Date(orders[i+1].created_at).getTime();
        if (t1 < t2) { isSorted = false; break; }
      }
      if (isSorted) {
        console.log(`✅ TEST 3 PASSED: Orders query strictly ordered newest first (${orders.length} orders). Latest: ${orders[0].id} at ${orders[0].created_at}`);
        passed++;
      } else {
        console.error('❌ TEST 3 FAILED: Orders query not sorted correctly.');
        failed++;
      }
    } else {
      console.error('❌ TEST 3 FAILED:', error?.message);
      failed++;
    }
  } catch (e) {
    console.error('❌ TEST 3 EXCEPTION:', e.message);
    failed++;
  }

  // Test 4: Cash Collection Requests table
  try {
    const { data: requests, error } = await supabaseAdmin
      .from('cash_collection_requests')
      .select('*')
      .order('created_at', { ascending: false });

    if (!error) {
      console.log(`✅ TEST 4 PASSED: Cash collection requests verified (${requests.length} records, ${requests.filter(r => r.status === 'Pending').length} pending).`);
      passed++;
    } else {
      console.error('❌ TEST 4 FAILED:', error.message);
      failed++;
    }
  } catch (e) {
    console.error('❌ TEST 4 EXCEPTION:', e.message);
    failed++;
  }

  // Test 5: Loyalty settings & accounts
  try {
    const { data: loyaltyAccounts, error: accErr } = await supabaseAdmin
      .from('loyalty_accounts')
      .select('*');
    const { data: loyaltySettings, error: settErr } = await supabaseAdmin
      .from('loyalty_settings')
      .select('*')
      .single();

    if (!accErr && !settErr && loyaltySettings) {
      console.log(`✅ TEST 5 PASSED: Loyalty system live (${loyaltyAccounts.length} enrolled accounts, points_per_rupee: ${loyaltySettings.points_per_rupee}).`);
      passed++;
    } else {
      console.error('❌ TEST 5 FAILED:', accErr?.message || settErr?.message);
      failed++;
    }
  } catch (e) {
    console.error('❌ TEST 5 EXCEPTION:', e.message);
    failed++;
  }

  console.log('\n========================================');
  console.log(`AUDIT COMPLETE: ${passed} PASSED, ${failed} FAILED`);
  console.log('========================================');
}

runAudit();
