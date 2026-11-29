"use client";

import { useEffect, useState, Suspense } from 'react';
import { useSearchParams, useRouter } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';
import Link from 'next/link';
import {
  normalizeIndianPhone,
  buildWhatsAppClickUrl,
  buildWelcomeWhatsAppMessage,
  buildApprovalWhatsAppMessage,
  buildLowCreditWhatsAppMessage,
  buildCreditExhaustedWhatsAppMessage,
  buildBalanceStatementWhatsAppMessage,
  buildPaymentReceivedWhatsAppMessage,
  buildFirstOrderWhatsAppMessage,
  buildPaymentDueWhatsAppMessage,
  buildPaymentOverdueWhatsAppMessage,
  buildWholesaleRatesWhatsAppMessage,
  buildCashCollectionWhatsAppMessage,
} from '@/lib/telegram/business-assistant';
import { WhatsAppMessageType } from '@/components/admin/WhatsAppMessageDialog';

interface CustomerProfile {
  id: string;
  full_name: string;
  business_name: string;
  hotel_name?: string;
  phone: string;
  email: string;
  status: string;
  credit_limit: number;
  credit_used: number;
  credit_available: number;
  outstanding_balance: number;
  payment_due_date?: string;
  last_payment_date?: string;
  last_payment_amount?: number;
  order_count?: number;
  whatsapp_account_consent?: boolean;
  whatsapp_credit_consent?: boolean;
  whatsapp_promo_consent?: boolean;
  whatsapp_marketing_consent?: boolean;
}

const MESSAGE_TYPES: { id: WhatsAppMessageType; label: string; icon: string }[] = [
  { id: 'balance_statement', label: 'Balance Statement', icon: '🧾' },
  { id: 'low_credit', label: 'Low Credit (≤20%)', icon: '⚠️' },
  { id: 'credit_exhausted', label: 'Credit Exhausted (0)', icon: '🚨' },
  { id: 'payment_due', label: 'Payment Due Today', icon: '📅' },
  { id: 'payment_overdue', label: 'Payment Overdue', icon: '🔴' },
  { id: 'payment_received', label: 'Payment Received', icon: '💵' },
  { id: 'account_approval', label: 'Account Approval', icon: '✅' },
  { id: 'welcome', label: 'Welcome Message', icon: '👋' },
  { id: 'first_order', label: 'First-Order Follow-up', icon: '🍗' },
  { id: 'wholesale_rates', label: 'Latest Product Rates', icon: '📈' },
  { id: 'cash_collection', label: 'Cash Collection Update', icon: '🛵' },
];

function WhatsAppSendContent() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const supabase = createClient();

  const userId = searchParams.get('userId');
  const initialType = (searchParams.get('type') as WhatsAppMessageType) || 'balance_statement';
  const customAmountParam = searchParams.get('amount');

  const [loading, setLoading] = useState(true);
  const [authorized, setAuthorized] = useState(false);
  const [customer, setCustomer] = useState<CustomerProfile | null>(null);
  const [selectedType, setSelectedType] = useState<WhatsAppMessageType>(initialType);
  const [editableMessage, setEditableMessage] = useState('');
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const [recentPayments, setRecentPayments] = useState<any[]>([]);
  const [selectedPayment, setSelectedPayment] = useState<any | null>(null);
  const [recentCashRequest, setRecentCashRequest] = useState<any | null>(null);
  const [rateText, setRateText] = useState<string>('');
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    async function loadData() {
      try {
        const { data: { user } } = await supabase.auth.getUser();
        if (!user) {
          router.push('/login?redirect=' + encodeURIComponent(window.location.pathname + window.location.search));
          return;
        }

        const { data: adminProfile } = await supabase
          .from('users')
          .select('user_type')
          .eq('id', user.id)
          .single();

        if (adminProfile?.user_type !== 'admin' && user.user_metadata?.user_type !== 'admin') {
          router.push('/');
          return;
        }

        setAuthorized(true);

        if (!userId) {
          setStatusNotice('No customer selected.');
          setLoading(false);
          return;
        }

        // 1. Authoritative live balance and profile re-check from database
        const { data: cust, error } = await supabase
          .from('users')
          .select('*')
          .eq('id', userId)
          .single();

        if (error || !cust) {
          setStatusNotice('Customer not found in database.');
          setLoading(false);
          return;
        }

        // 2. Load order count
        const { count: orderCount } = await supabase
          .from('orders')
          .select('*', { count: 'exact', head: true })
          .eq('customer_id', userId);

        // 3. Load latest cash collection request
        const { data: cashReqs } = await supabase
          .from('cash_collection_requests')
          .select('*')
          .eq('user_id', userId)
          .order('created_at', { ascending: false })
          .limit(1);

        const latestCash = cashReqs && cashReqs.length > 0 ? cashReqs[0] : null;
        setRecentCashRequest(latestCash);

        // 4. Load confirmed payments from ledger or transactions
        let confirmedPayments: any[] = [];
        if (Array.isArray(cust.ledger)) {
          confirmedPayments = cust.ledger
            .filter((e: any) => Number(e.credit) > 0)
            .map((e: any, idx: number) => ({
              id: `LEDGER-${idx}`,
              amount: Number(e.credit),
              date: e.date,
              description: e.description || 'Payment Credit',
              reference: e.description?.match(/Ref[:\s]+([^\s]+)/i)?.[1] || 'Cash / Online Transfer',
            }));
        }

        // If custom amount was passed in query, match or prepend it
        if (customAmountParam && Number(customAmountParam) > 0) {
          const amt = Number(customAmountParam);
          const customEntry = {
            id: 'REC-NOW',
            amount: amt,
            date: new Date().toISOString(),
            description: `Payment recorded via Admin`,
            reference: 'Confirmed Settlement',
          };
          confirmedPayments = [customEntry, ...confirmedPayments];
          setSelectedPayment(customEntry);
        } else if (confirmedPayments.length > 0) {
          setSelectedPayment(confirmedPayments[0]);
        }

        setRecentPayments(confirmedPayments);

        // 5. Load today's wholesale rate broadcast text
        try {
          const rateRes = await fetch('/api/b2b/rate-list').then(r => r.json());
          if (rateRes?.rateListText) {
            setRateText(rateRes.rateListText);
          }
        } catch {
          // fallback rates
        }

        const enrichedProfile: CustomerProfile = {
          ...cust,
          credit_limit: Number(cust.credit_limit) || 2500,
          credit_available: cust.credit_available !== undefined && cust.credit_available !== null
            ? Number(cust.credit_available)
            : Math.max(0, (Number(cust.credit_limit) || 2500) - (Number(cust.outstanding_balance) || 0)),
          credit_used: cust.credit_used !== undefined && cust.credit_used !== null
            ? Number(cust.credit_used)
            : Math.max(0, (Number(cust.credit_limit) || 2500) - Number(cust.credit_available || 0)),
          outstanding_balance: Number(cust.outstanding_balance) || 0,
          order_count: orderCount || 0,
          last_payment_amount: confirmedPayments[0]?.amount || cust.last_payment_amount,
          last_payment_date: confirmedPayments[0]?.date ? new Date(confirmedPayments[0].date).toLocaleDateString('en-IN') : cust.last_payment_date,
        };

        setCustomer(enrichedProfile);
      } catch (err: any) {
        setStatusNotice('Error loading fresh data: ' + err.message);
      } finally {
        setLoading(false);
      }
    }

    loadData();
  }, [supabase, router, userId, customAmountParam]);

  // Generate dynamic message whenever customer, selectedType, or selectedPayment changes
  useEffect(() => {
    if (!customer) return;

    const ownerName = customer.full_name || 'Partner';
    const bizName = customer.business_name || customer.hotel_name || 'your restaurant';
    const limit = customer.credit_limit || 2500;
    const balance = customer.outstanding_balance || 0;
    const avail = customer.credit_available !== undefined ? customer.credit_available : Math.max(0, limit - balance);
    const used = customer.credit_used !== undefined ? customer.credit_used : Math.max(0, limit - avail);
    const catUrl = 'https://www.meatcity.in/login?redirect=/';

    let msg = '';

    switch (selectedType) {
      case 'low_credit':
        msg = buildLowCreditWhatsAppMessage({
          ownerName,
          creditLimit: limit,
          usedCredit: used,
          availableCredit: avail,
          outstandingBalance: balance,
        });
        break;

      case 'credit_exhausted':
        msg = buildCreditExhaustedWhatsAppMessage({
          ownerName,
          businessName: bizName,
          creditLimit: limit,
          outstandingBalance: balance,
        });
        break;

      case 'payment_received':
        msg = buildPaymentReceivedWhatsAppMessage({
          ownerName,
          businessName: bizName,
          amount: selectedPayment ? Number(selectedPayment.amount) : (Number(customer.last_payment_amount) || 0),
          updatedBalance: balance,
          updatedCredit: avail,
          reference: selectedPayment?.reference || 'Settlement Receipt',
          paymentDate: selectedPayment?.date ? new Date(selectedPayment.date).toLocaleDateString('en-IN') : customer.last_payment_date,
        });
        break;

      case 'payment_due':
        msg = buildPaymentDueWhatsAppMessage({
          ownerName,
          amountDue: balance,
          dueDate: customer.payment_due_date || 'Today',
        });
        break;

      case 'payment_overdue':
        msg = buildPaymentOverdueWhatsAppMessage({
          ownerName,
          businessName: bizName,
          amountOverdue: balance,
          dueDate: customer.payment_due_date || 'Agreed Schedule',
        });
        break;

      case 'first_order':
        msg = buildFirstOrderWhatsAppMessage({ ownerName, catalogueUrl: catUrl });
        break;

      case 'account_approval':
        msg = buildApprovalWhatsAppMessage({ ownerName, businessName: bizName, catalogueUrl: catUrl });
        break;

      case 'welcome':
        msg = buildWelcomeWhatsAppMessage({ ownerName, businessName: bizName });
        break;

      case 'wholesale_rates':
        msg = buildWholesaleRatesWhatsAppMessage({
          ownerName,
          businessName: bizName,
          effectiveDate: new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }),
          rateListText: rateText || 'Whole Chicken: ₹145/kg\nBreast Boneless: ₹280/kg\nCurry Cut: ₹165/kg',
        });
        break;

      case 'cash_collection':
        msg = buildCashCollectionWhatsAppMessage({
          ownerName,
          businessName: bizName,
          amount: recentCashRequest ? Number(recentCashRequest.amount) : balance,
          status: recentCashRequest?.status || 'Scheduled',
          preferredDate: recentCashRequest?.preferred_date,
          requestId: recentCashRequest?.id,
        });
        break;

      case 'balance_statement':
      default:
        msg = buildBalanceStatementWhatsAppMessage({
          ownerName,
          businessName: bizName,
          outstandingBalance: balance,
          lastPayment: selectedPayment ? selectedPayment.amount : customer.last_payment_amount,
          lastPaymentDate: selectedPayment?.date ? new Date(selectedPayment.date).toLocaleDateString('en-IN') : customer.last_payment_date,
        });
        break;
    }

    setEditableMessage(msg);
    setCopied(false);
  }, [customer, selectedType, selectedPayment, rateText]);

  if (loading) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[60vh] gap-3 text-white">
        <div className="w-8 h-8 border-2 border-red-500 border-t-transparent rounded-full animate-spin" />
        <span className="text-xs font-bold text-gray-400">Verifying authoritative live balance from Supabase...</span>
      </div>
    );
  }

  if (!authorized) return null;

  if (statusNotice || !customer) {
    return (
      <div className="max-w-md mx-auto p-6 text-center text-white">
        <div className="bg-red-500/10 border border-red-500/20 rounded-xl p-4 text-xs font-bold text-red-400 mb-4">
          {statusNotice || 'Unable to prepare message.'}
        </div>
        <Link href="/admin?tab=customers" className="px-4 py-2 bg-white/10 hover:bg-white/20 text-white font-bold text-xs rounded-lg inline-block">
          ← Return to Customer Directory
        </Link>
      </div>
    );
  }

  const isApproved = customer.status === 'active' || customer.status === 'approved';
  const isSettled = customer.outstanding_balance <= 0;
  const isFinancialReminder = selectedType === 'low_credit' || selectedType === 'credit_exhausted' || selectedType === 'payment_due' || selectedType === 'payment_overdue';
  const cleanPhone = normalizeIndianPhone(customer.phone);
  const isValidPhone = cleanPhone.length === 12 && cleanPhone.startsWith('91');
  const whatsappUrl = isValidPhone ? buildWhatsAppClickUrl(customer.phone || '', editableMessage) : '#';

  // Eligibility evaluation
  let isEligible = true;
  let eligibilityReason = '';

  if (selectedType === 'account_approval' && !isApproved) {
    isEligible = false;
    eligibilityReason = 'Account is still pending approval or on hold.';
  } else if (selectedType === 'low_credit') {
    const limit = customer.credit_limit || 2500;
    const avail = customer.credit_available || 0;
    if (avail <= 0) {
      isEligible = false;
      eligibilityReason = 'Credit is fully exhausted (₹0 available). Use "Credit Exhausted" message instead.';
    } else if (limit > 0 && (avail / limit) > 0.20) {
      isEligible = false;
      eligibilityReason = `Credit is healthy (₹${avail.toLocaleString('en-IN')} available, >20% threshold of ₹${Math.round(limit * 0.20).toLocaleString('en-IN')}).`;
    }
  } else if (selectedType === 'credit_exhausted') {
    const avail = customer.credit_available || 0;
    if (avail > 0) {
      isEligible = false;
      eligibilityReason = `Credit is not exhausted (₹${avail.toLocaleString('en-IN')} credit still available).`;
    }
  } else if (selectedType === 'payment_received' && recentPayments.length === 0) {
    isEligible = false;
    eligibilityReason = 'No confirmed payment transactions found for this customer.';
  } else if (selectedType === 'first_order' && (customer.order_count || 0) > 0) {
    isEligible = false;
    eligibilityReason = `Customer has already placed ${customer.order_count} order(s).`;
  } else if ((selectedType === 'payment_due' || selectedType === 'payment_overdue') && isSettled) {
    isEligible = false;
    eligibilityReason = 'Customer currently has ₹0 outstanding balance (account is fully settled).';
  } else if (selectedType === 'cash_collection' && !recentCashRequest) {
    isEligible = false;
    eligibilityReason = 'No active or recent cash collection request found for this customer.';
  }

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(editableMessage);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch {
      alert('Message copied to clipboard.');
    }
  };

  const handleOpenWhatsApp = () => {
    if (!isValidPhone) {
      alert('Invalid customer phone number.');
      return;
    }
    if (!isEligible) {
      const confirmSend = window.confirm(
        `This message is marked as ineligible:\n"${eligibilityReason}"\n\nDo you still wish to open WhatsApp and review manually?`
      );
      if (!confirmSend) return;
    }
    window.open(whatsappUrl, '_blank', 'noopener,noreferrer');
  };

  return (
    <div className="max-w-4xl mx-auto p-4 sm:p-6 text-white font-sans space-y-5">
      {/* Top Header */}
      <div className="flex items-center justify-between pb-4 border-b border-white/10">
        <div>
          <div className="flex items-center gap-2">
            <span className="text-[10px] uppercase font-black tracking-wider text-red-500">
              MeatCity Fresh Financial Message Engine
            </span>
            <span className="text-[10px] font-bold bg-emerald-950 text-emerald-400 border border-emerald-500/30 px-2 py-0.5 rounded-full">
              ₹0 Cost • Click-to-Chat
            </span>
          </div>
          <h1 className="text-xl font-black text-white mt-0.5">
            Customer: <span className="text-[#D4AF37]">{customer.business_name || customer.full_name}</span>
          </h1>
        </div>
        <Link
          href="/admin?tab=customers"
          className="px-3 py-1.5 bg-white/5 hover:bg-white/10 text-gray-400 hover:text-white text-xs font-bold rounded-lg border border-white/10"
        >
          ✕ Close
        </Link>
      </div>

      {/* Fresh Balance Snapshot Card */}
      <div className="bg-[#111111] border border-white/10 rounded-2xl p-4 grid grid-cols-2 sm:grid-cols-5 gap-3 text-xs">
        <div>
          <span className="text-gray-400 block text-[11px]">Outstanding Balance:</span>
          <strong className={`text-base font-black ${isSettled ? 'text-emerald-400' : 'text-red-500'}`}>
            ₹{Number(customer.outstanding_balance).toLocaleString('en-IN')}
          </strong>
        </div>
        <div>
          <span className="text-gray-400 block text-[11px]">Available Credit:</span>
          <strong className="text-base font-black text-emerald-400">
            ₹{Number(customer.credit_available).toLocaleString('en-IN')}
          </strong>
        </div>
        <div>
          <span className="text-gray-400 block text-[11px]">Credit Limit:</span>
          <strong className="text-base font-black text-white">
            ₹{Number(customer.credit_limit).toLocaleString('en-IN')}
          </strong>
        </div>
        <div>
          <span className="text-gray-400 block text-[11px]">Payment Due Date:</span>
          <strong className="text-sm font-bold text-gray-200">
            {customer.payment_due_date || '—'}
          </strong>
        </div>
        <div>
          <span className="text-gray-400 block text-[11px]">Verified Phone:</span>
          <strong className="text-sm font-bold text-gray-200">
            {customer.phone || 'No phone'}
          </strong>
        </div>
      </div>

      {/* Consent Status Strip */}
      <div className="bg-[#0A0A0A] border border-white/5 rounded-xl px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs text-gray-400">
        <span className="font-bold text-gray-300">WhatsApp Preferences:</span>
        <div className="flex items-center gap-4 text-[11px]">
          <span style={{ color: customer.whatsapp_account_consent !== false ? '#10B981' : '#666' }}>
            {customer.whatsapp_account_consent !== false ? '🟢' : '⚪'} Account Alerts
          </span>
          <span style={{ color: customer.whatsapp_credit_consent !== false ? '#10B981' : '#666' }}>
            {customer.whatsapp_credit_consent !== false ? '🟢' : '⚪'} Credit Reminders
          </span>
          <span style={{ color: customer.whatsapp_promo_consent === true ? '#F59E0B' : '#666' }}>
            {customer.whatsapp_promo_consent === true ? '🟡' : '⚪'} Daily Wholesale Rates
          </span>
          <span style={{ color: customer.whatsapp_marketing_consent === true ? '#F59E0B' : '#666' }}>
            {customer.whatsapp_marketing_consent === true ? '🟡' : '⚪'} Marketing Offers
          </span>
        </div>
      </div>

      {/* Message Type Selector Buttons */}
      <div className="space-y-1.5">
        <label className="text-xs font-extrabold uppercase text-gray-400 tracking-wider">
          Select WhatsApp Message Action (11 Types Available):
        </label>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
          {MESSAGE_TYPES.map(t => {
            const isSelected = selectedType === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setSelectedType(t.id)}
                className={`flex items-center gap-2 p-2.5 rounded-xl text-left text-xs font-bold border transition-all ${
                  isSelected
                    ? 'bg-red-600/20 border-red-500 text-white shadow-md'
                    : 'bg-[#141414] border-white/5 hover:border-white/20 text-gray-300'
                }`}
              >
                <span className="text-base">{t.icon}</span>
                <span className="truncate">{t.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Payment Selection Dropdown (if payment_received selected) */}
      {selectedType === 'payment_received' && recentPayments.length > 0 && (
        <div className="bg-[#141414] border border-white/10 rounded-xl p-3 text-xs space-y-2">
          <label className="font-bold text-gray-300 block">Select Confirmed Payment Transaction:</label>
          <div className="flex flex-wrap gap-2">
            {recentPayments.map(p => (
              <button
                key={p.id}
                type="button"
                onClick={() => setSelectedPayment(p)}
                className={`px-3 py-2 rounded-lg text-xs font-bold border ${
                  selectedPayment?.id === p.id
                    ? 'bg-emerald-600/30 border-emerald-500 text-emerald-300'
                    : 'bg-[#0E0E0E] border-white/5 text-gray-400 hover:text-white'
                }`}
              >
                ₹{Number(p.amount).toLocaleString('en-IN')} • {new Date(p.date).toLocaleDateString()} ({p.reference || 'Ref'})
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Safety / Ineligibility Warning */}
      {!isEligible && (
        <div className="p-3.5 bg-red-500/10 border border-red-500/30 rounded-xl text-xs text-red-400">
          <strong>⚠️ Ineligible Condition:</strong> {eligibilityReason}
        </div>
      )}

      {/* Settlement Warning */}
      {isSettled && isFinancialReminder && isEligible && (
        <div className="p-3.5 bg-emerald-500/10 border border-emerald-500/30 rounded-xl text-xs text-emerald-400">
          <strong>✓ Balance Settled!</strong> This customer currently has ₹0 outstanding balance.
        </div>
      )}

      {/* Editable Message Box */}
      <div className="space-y-2">
        <div className="flex justify-between items-center text-xs font-bold text-gray-400">
          <span>Personalized Message (Editable):</span>
          <span>Recipient: +{cleanPhone}</span>
        </div>
        <textarea
          rows={11}
          value={editableMessage}
          onChange={(e) => setEditableMessage(e.target.value)}
          className="w-full bg-[#0A0A0A] border border-white/15 rounded-xl p-3.5 text-xs font-mono text-gray-100 focus:outline-none focus:border-red-500"
        />
      </div>

      {/* Action Buttons */}
      <div className="flex flex-col sm:flex-row gap-3 pt-2">
        <button
          type="button"
          onClick={handleOpenWhatsApp}
          disabled={!isValidPhone}
          className="flex-1 py-3.5 bg-[#25D366] hover:bg-[#20ba59] disabled:opacity-50 text-black font-black text-xs uppercase tracking-wider rounded-xl text-center flex items-center justify-center gap-2 shadow-lg transition-transform active:scale-[0.98]"
        >
          <span>📲</span> Open WhatsApp & Send Message
        </button>

        <button
          type="button"
          onClick={handleCopy}
          className="py-3.5 px-5 bg-white/10 hover:bg-white/15 text-white border border-white/10 text-xs font-bold rounded-xl transition-colors"
        >
          {copied ? '✓ Copied' : '📋 Copy Text'}
        </button>

        <Link
          href="/admin?tab=customers"
          className="py-3.5 px-4 bg-transparent hover:bg-white/5 text-gray-400 border border-white/10 text-xs font-bold rounded-xl text-center"
        >
          Cancel
        </Link>
      </div>

      <p className="text-[11px] text-gray-500 text-center">
        Opening WhatsApp loads the verified message in your native WhatsApp application for manual confirmation. Target recurring cost: ₹0.
      </p>
    </div>
  );
}

export default function WhatsAppSendPage() {
  return (
    <Suspense fallback={
      <div className="flex items-center justify-center min-h-screen bg-black">
        <div className="w-8 h-8 border-2 border-red-500 border-t-transparent rounded-full animate-spin" />
      </div>
    }>
      <WhatsAppSendContent />
    </Suspense>
  );
}
