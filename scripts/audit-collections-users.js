const fs = require('fs');
const backup = JSON.parse(fs.readFileSync('backups/db-backup-pre-launch-2026-11-28T17-04-10-787Z.json', 'utf8'));

console.log('--- CASH COLLECTION REQUESTS (5 rows) ---');
console.log(JSON.stringify(backup.tables.cash_collection_requests.rows, null, 2));

console.log('\n--- PAYMENTS (4 rows) ---');
console.log(JSON.stringify(backup.tables.payments.rows, null, 2));

console.log('\n--- B2B USERS ---');
const b2bUsers = backup.tables.users.rows.filter(u => u.user_type === 'b2b' || u.business_name);
console.log(b2bUsers.map(u => ({ id: u.id, name: u.name, full_name: u.full_name, business_name: u.business_name, email: u.email, created_at: u.created_at, outstanding_balance: u.outstanding_balance })));
