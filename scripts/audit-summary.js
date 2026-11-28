const fs = require('fs');
const backup = JSON.parse(fs.readFileSync('backups/db-backup-pre-launch-2026-11-28T17-04-10-787Z.json', 'utf8'));

console.log('=== PRE-LAUNCH TEST DATA AUDIT ===');
console.log('Total Orders:', backup.tables.orders.count);
const orders = backup.tables.orders.rows;
const orderSummary = orders.map(o => ({
  id: o.id,
  customer_name: o.customer_name,
  customer_phone: o.customer_phone,
  total: o.total,
  payment_method: o.payment_method,
  status: o.status,
  created_at: o.created_at
}));
console.log('Sample 5 orders:', orderSummary.slice(0, 5));

console.log('\nTotal Users:', backup.tables.users.count);
const users = backup.tables.users.rows;
console.log('Users breakdown:');
const byType = {};
users.forEach(u => {
  byType[u.user_type] = (byType[u.user_type] || 0) + 1;
});
console.log(byType);

console.log('\nCash Collection Requests (5):');
console.log(backup.tables.cash_collection_requests.rows.map(r => ({
  id: r.id,
  user_id: r.user_id,
  business_name: r.business_name,
  amount: r.amount,
  status: r.status,
  created_at: r.created_at
})));

console.log('\nDelivery Partners (1):');
console.log(backup.tables.delivery_partners.rows);
