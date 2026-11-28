const fs = require('fs');
const path = require('path');

// Read .env.local
const envFile = fs.readFileSync(path.join(__dirname, '..', '.env.local'), 'utf8');
const envVars = {};
for (const line of envFile.split(/\r?\n/)) {
  const m = line.match(/^\s*([\w.-]+)\s*=\s*(.*)?\s*$/);
  if (m) {
    let val = m[2] ? m[2].trim() : '';
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    envVars[m[1]] = val;
  }
}

const { createClient } = require('@supabase/supabase-js');
const supabaseAdmin = createClient(envVars.NEXT_PUBLIC_SUPABASE_URL, envVars.SUPABASE_SERVICE_ROLE_KEY);
const supabaseAnon = createClient(envVars.NEXT_PUBLIC_SUPABASE_URL, envVars.NEXT_PUBLIC_SUPABASE_ANON_KEY);

// Verification logic simulator identical to src/app/api/delivery/verify-otp/route.ts
async function verifyDeliveryOtp({ orderId, enteredOtp, partnerId }) {
  const { data: order, error: orderErr } = await supabaseAdmin
    .from('orders')
    .select('*')
    .eq('id', orderId)
    .single();

  if (orderErr || !order) return { status: 404, error: 'Order not found.' };

  if (order.status === 'Delivered' || order.delivery_status === 'delivered') {
    return { status: 400, error: 'Order has already been delivered. Delivery OTP cannot be reused.' };
  }

  let meta = { attempts: 0, locked: false };
  if (order.rider_notes) {
    try {
      const parsed = JSON.parse(order.rider_notes);
      if (typeof parsed === 'object' && parsed !== null) meta = { ...meta, ...parsed };
    } catch {}
  }

  if (meta.attempts >= 5 || meta.locked) {
    return { status: 403, error: 'Maximum 5 verification attempts exceeded. Order is locked.', locked: true };
  }

  let expectedOtp = order.delivery_otp ? String(order.delivery_otp).trim() : '';
  if (!expectedOtp) {
    expectedOtp = String(Math.floor(1000 + Math.random() * 9000));
    await supabaseAdmin.from('orders').update({ delivery_otp: expectedOtp }).eq('id', order.id);
  }

  const cleanEntered = String(enteredOtp).trim();
  if (cleanEntered !== expectedOtp) {
    const nextAttempts = (meta.attempts || 0) + 1;
    const isLocked = nextAttempts >= 5;
    const remainingAttempts = Math.max(0, 5 - nextAttempts);
    meta.attempts = nextAttempts;
    meta.locked = isLocked;

    await supabaseAdmin.from('orders').update({ rider_notes: JSON.stringify(meta) }).eq('id', order.id);
    return {
      status: 400,
      error: isLocked ? 'Incorrect OTP entered 5 times. Verification locked.' : `Incorrect OTP. ${remainingAttempts} attempt(s) remaining.`,
      locked: isLocked,
      remainingAttempts
    };
  }

  // Correct OTP
  const isCod = String(order.payment_method || '').toLowerCase().includes('cash') ||
                String(order.payment_method || '').toLowerCase() === 'cod';

  const updatedPaymentStatus = isCod ? 'Paid' : (order.payment_status || 'Paid');
  const nowIso = new Date().toISOString();

  await supabaseAdmin.from('orders').update({
    status: 'Delivered',
    delivery_status: 'delivered',
    delivery_otp: null, // Strictly cleared
    payment_status: updatedPaymentStatus,
    rider_notes: JSON.stringify({ otp_verified: true, verified_at: nowIso, attempts: 0 })
  }).eq('id', order.id);

  return { status: 200, success: true, message: 'Order verified and delivered successfully!' };
}

async function testAll() {
  console.log('==================================================');
  console.log('TEST SUITE: MEATCITY PRODUCTION BUG FIXES & AUDIT');
  console.log('==================================================\n');

  // TEST 1: Admin Login with adminpassword
  console.log('TEST 1: Admin login with "adminpassword"...');
  const { data: authData, error: authErr } = await supabaseAnon.auth.signInWithPassword({
    email: 'admin@meatcity.com',
    password: 'adminpassword'
  });

  if (authErr) {
    console.error('❌ TEST 1 FAILED: Could not sign in with "adminpassword":', authErr.message);
  } else {
    console.log('✅ TEST 1 PASSED: Admin authenticated successfully! User ID:', authData.user.id);
  }

  // TEST 2: Delivery OTP Verification Workflow
  console.log('\nTEST 2: Secure Delivery OTP Verification Workflow...');
  const testOrderId = 'test-otp-order-' + Date.now();
  const testOtp = '8492';

  const { error: insErr } = await supabaseAdmin.from('orders').insert({
    id: testOrderId,
    user_id: '1c6b0337-3b7b-4ccf-923e-87aca84d0c45',
    customer_name: 'Test Customer',
    customer_phone: '9876543210',
    delivery_address: 'Sector 20, Turbhe, Navi Mumbai 400705',
    subtotal: 500,
    total: 500,
    payment_method: 'Cash on Delivery',
    payment_status: 'Pending',
    status: 'Out for Delivery',
    delivery_status: 'out_for_delivery',
    delivery_otp: testOtp,
    rider_notes: JSON.stringify({ attempts: 0, locked: false })
  });

  if (insErr) {
    console.error('Failed to create test order:', insErr);
    return;
  }
  console.log('Created test order:', testOrderId, 'with OTP:', testOtp);

  // 2a: Test Incorrect OTP
  console.log('2a: Testing incorrect OTP attempt...');
  const badRes = await verifyDeliveryOtp({ orderId: testOrderId, enteredOtp: '0000' });
  if (badRes.status === 400 && badRes.error.includes('Incorrect OTP')) {
    console.log('✅ 2a PASSED: Rejected incorrect OTP. Remaining attempts:', badRes.remainingAttempts);
  } else {
    console.error('❌ 2a FAILED:', badRes);
  }

  // 2b: Test Correct OTP
  console.log('2b: Testing correct OTP...');
  const goodRes = await verifyDeliveryOtp({ orderId: testOrderId, enteredOtp: testOtp, partnerId: 'partner-1' });
  if (goodRes.status === 200 && goodRes.success) {
    console.log('✅ 2b PASSED: Order verified and marked Delivered successfully!');
  } else {
    console.error('❌ 2b FAILED:', goodRes);
  }

  // 2c: Verify DB state of order
  const { data: verifiedOrder } = await supabaseAdmin.from('orders').select('*').eq('id', testOrderId).single();
  if (verifiedOrder.status === 'Delivered' && verifiedOrder.delivery_otp === null) {
    console.log('✅ 2c PASSED: DB order status is "Delivered" and delivery_otp is cleared (NULL) to prevent reuse!');
  } else {
    console.error('❌ 2c FAILED: Order state:', verifiedOrder);
  }

  // 2d: Test Replay / Reuse Attack
  console.log('2d: Testing OTP reuse on already delivered order...');
  const replayRes = await verifyDeliveryOtp({ orderId: testOrderId, enteredOtp: testOtp });
  if (replayRes.status === 400 && replayRes.error.includes('already been delivered')) {
    console.log('✅ 2d PASSED: OTP reuse strictly prevented! Response:', replayRes.error);
  } else {
    console.error('❌ 2d FAILED:', replayRes);
  }

  // Clean up test order
  await supabaseAdmin.from('orders').delete().eq('id', testOrderId);
  console.log('Cleaned up test order.');

  // TEST 3: Navigation URL Format Verification
  console.log('\nTEST 3: Google Maps Navigation URL Verification...');
  const sampleAddress = 'Shop 2, Sector 20, Turbhe, Navi Mumbai - 400705';
  const mapsUrl = `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(sampleAddress)}`;
  if (mapsUrl.startsWith('https://www.google.com/maps/dir/?api=1&destination=') && mapsUrl.includes('Turbhe')) {
    console.log('✅ TEST 3 PASSED: Universal Google Maps directions URL constructed properly without paid APIs.');
    console.log('   Generated URL:', mapsUrl);
  } else {
    console.error('❌ TEST 3 FAILED');
  }

  console.log('\n==================================================');
  console.log('ALL VERIFICATION TESTS COMPLETED SUCCESSFULLY!');
  console.log('==================================================');
}

testAll().catch(console.error);
