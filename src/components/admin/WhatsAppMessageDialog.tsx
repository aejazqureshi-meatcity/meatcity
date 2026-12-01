"use client";

import React, { useState, useEffect } from 'react';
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
import { MEATCITY_CONFIG } from '@/lib/config/business';

export interface ConfirmedPaymentTx {
  id: string;
  amount: number;
  date?: string;
  description?: string;
  reference?: string;
}

export interface CustomerForWhatsApp {
  id: string;
  full_name?: string;
  business_name?: string;
  hotel_name?: string;
  phone?: string;
  email?: string;
  status?: string;
  credit_limit?: number;
  credit_used?: number;
  credit_available?: number;
  outstanding_balance?: number;
  payment_due_date?: string;
  last_payment_date?: string;
  last_payment_amount?: number;
  last_payment_reference?: string;
  confirmed_payments?: ConfirmedPaymentTx[];
  ledger?: any[];
  order_count?: number;
  total_spend?: number;
  whatsapp_account_consent?: boolean;
  whatsapp_credit_consent?: boolean;
  whatsapp_promo_consent?: boolean;
  whatsapp_marketing_consent?: boolean;
  cash_collection_request?: {
    id: string;
    amount: number;
    status: string;
    preferred_date?: string;
    remarks?: string;
  };
}

export type WhatsAppMessageType =
  | 'welcome'
  | 'account_approval'
  | 'low_credit'
  | 'credit_exhausted'
  | 'balance_statement'
  | 'payment_received'
  | 'first_order'
  | 'payment_due'
  | 'payment_overdue'
  | 'wholesale_rates'
  | 'cash_collection';

interface WhatsAppMessageDialogProps {
  isOpen: boolean;
  onClose: () => void;
  customer: CustomerForWhatsApp | null;
  initialMessageType?: WhatsAppMessageType;
  ratesSummaryText?: string;
  onMessageSentNotice?: (type: WhatsAppMessageType, customerName: string) => void;
}

interface MessageOptionConfig {
  type: WhatsAppMessageType;
  label: string;
  icon: string;
  category: 'onboarding' | 'financial' | 'orders' | 'broadcast';
  description: string;
  checkEligibility: (cust: CustomerForWhatsApp, rateText?: string) => {
    isEligible: boolean;
    reason?: string;
    notice?: string;
  };
}

function getConfirmedPayments(cust: CustomerForWhatsApp): ConfirmedPaymentTx[] {
  if (Array.isArray(cust.confirmed_payments) && cust.confirmed_payments.length > 0) {
    return cust.confirmed_payments;
  }
  if (Array.isArray(cust.ledger)) {
    const txs = cust.ledger
      .filter((e: any) => Number(e.credit) > 0)
      .slice()
      .reverse()
      .map((e: any, idx: number) => ({
        id: e.reference || `LEDGER-${idx}`,
        amount: Number(e.credit),
        date: e.date,
        description: e.description || 'Confirmed Payment',
        reference:
          e.reference ||
          e.description?.match(/Ref[:\s]+([^\s]+)/i)?.[1] ||
          e.description?.match(/UTR[:\s]+([^\s]+)/i)?.[1] ||
          'Settlement Receipt',
      }));
    if (txs.length > 0) return txs;
  }
  if ((Number(cust.last_payment_amount) || 0) > 0) {
    return [
      {
        id: 'LAST-PAY',
        amount: Number(cust.last_payment_amount),
        date: cust.last_payment_date,
        description: 'Latest Recorded Payment',
        reference: cust.last_payment_reference || 'Settlement Receipt',
      },
    ];
  }
  return [];
}

const MESSAGE_CONFIGS: MessageOptionConfig[] = [
  {
    type: 'welcome',
    label: '1. Welcome Message',
    icon: '👋',
    category: 'onboarding',
    description: 'Greet new applicant & acknowledge wholesale review at Turbhe Hub.',
    checkEligibility: (cust) => {
      const notice =
        cust.whatsapp_account_consent === false
          ? 'Customer did not enable account updates. Send only upon customer inquiry.'
          : undefined;
      return { isEligible: true, notice };
    },
  },
  {
    type: 'account_approval',
    label: '2. Account Approval',
    icon: '✅',
    category: 'onboarding',
    description: 'Confirm wholesale access is unlocked with direct catalogue link.',
    checkEligibility: (cust) => {
      const isApproved = cust.status === 'active' || cust.status === 'approved';
      if (!isApproved) {
        return { isEligible: false, reason: 'Account is pending review or on hold (must be Approved/Active).' };
      }
      return { isEligible: true };
    },
  },
  {
    type: 'low_credit',
    label: '3. Low Credit Reminder',
    icon: '⚠️',
    category: 'financial',
    description: 'Reminder when available credit drops to ≤20% of approved limit.',
    checkEligibility: (cust) => {
      const isApproved = cust.status === 'active' || cust.status === 'approved';
      if (!isApproved) return { isEligible: false, reason: 'Account not approved yet.' };
      const limit = Number(cust.credit_limit) || MEATCITY_CONFIG.defaultB2BCreditLimit;
      const avail =
        cust.credit_available !== undefined && cust.credit_available !== null
          ? Number(cust.credit_available)
          : Math.max(0, limit - (Number(cust.outstanding_balance) || 0));

      if (avail <= 0) {
        return { isEligible: false, reason: 'Credit is 100% exhausted. Use "Credit Exhausted" instead.' };
      }
      if (limit > 0 && avail / limit > MEATCITY_CONFIG.lowCreditThresholdRatio) {
        const threshold = Math.round(limit * MEATCITY_CONFIG.lowCreditThresholdRatio);
        return {
          isEligible: false,
          reason: `Credit is healthy (₹${avail.toLocaleString('en-IN')} available; low-credit threshold is ≤₹${threshold.toLocaleString('en-IN')}).`,
        };
      }
      const notice =
        cust.whatsapp_credit_consent === false
          ? 'Customer disabled optional credit alerts; transactional settlement reminder allowed when balance is low.'
          : undefined;
      return { isEligible: true, notice };
    },
  },
  {
    type: 'credit_exhausted',
    label: '4. Credit Exhausted',
    icon: '🚨',
    category: 'financial',
    description: 'Urgent notice that credit line is fully utilized; settlement needed.',
    checkEligibility: (cust) => {
      const isApproved = cust.status === 'active' || cust.status === 'approved';
      if (!isApproved) return { isEligible: false, reason: 'Account not approved yet.' };
      const limit = Number(cust.credit_limit) || MEATCITY_CONFIG.defaultB2BCreditLimit;
      const avail =
        cust.credit_available !== undefined && cust.credit_available !== null
          ? Number(cust.credit_available)
          : Math.max(0, limit - (Number(cust.outstanding_balance) || 0));
      const balance = Number(cust.outstanding_balance) || 0;

      if (avail > 0 && balance < limit) {
        return {
          isEligible: false,
          reason: `Credit is not exhausted (₹${avail.toLocaleString('en-IN')} credit still available).`,
        };
      }
      return { isEligible: true };
    },
  },
  {
    type: 'balance_statement',
    label: '5. Balance Statement',
    icon: '🧾',
    category: 'financial',
    description: 'Authoritative account summary with outstanding dues, credit & last payment.',
    checkEligibility: (cust) => {
      const isApproved = cust.status === 'active' || cust.status === 'approved';
      if (!isApproved) return { isEligible: false, reason: 'Account not approved yet.' };
      const balance = Number(cust.outstanding_balance) || 0;
      const notice =
        balance === 0
          ? 'Account is currently settled (₹0 outstanding). Informational summary only.'
          : undefined;
      return { isEligible: true, notice };
    },
  },
  {
    type: 'payment_received',
    label: '6. Payment Received',
    icon: '💵',
    category: 'financial',
    description: 'Confirmed payment receipt acknowledgement with updated credit.',
    checkEligibility: (cust) => {
      const payments = getConfirmedPayments(cust);
      if (payments.length === 0) {
        return { isEligible: false, reason: 'No confirmed payment transactions recorded in ledger or payments history.' };
      }
      return { isEligible: true };
    },
  },
  {
    type: 'first_order',
    label: '7. First Order Follow-up',
    icon: '🍗',
    category: 'orders',
    description: 'Encourage approved partner with 0 completed orders to place trial order.',
    checkEligibility: (cust) => {
      const isApproved = cust.status === 'active' || cust.status === 'approved';
      if (!isApproved) return { isEligible: false, reason: 'Account not approved yet.' };
      if ((cust.order_count || 0) > 0) {
        return { isEligible: false, reason: `Customer has already placed ${cust.order_count} order(s).` };
      }
      if (cust.whatsapp_marketing_consent !== true && cust.whatsapp_promo_consent !== true) {
        return {
          isEligible: false,
          reason: 'Promotional/follow-up consent not enabled by customer.',
        };
      }
      return { isEligible: true };
    },
  },
  {
    type: 'payment_due',
    label: '8. Payment Due Reminder',
    icon: '📅',
    category: 'financial',
    description: 'Friendly reminder for wholesale balance due today or on agreed schedule.',
    checkEligibility: (cust) => {
      const isApproved = cust.status === 'active' || cust.status === 'approved';
      if (!isApproved) return { isEligible: false, reason: 'Account not approved yet.' };
      const balance = Number(cust.outstanding_balance) || 0;
      if (balance <= 0) {
        return { isEligible: false, reason: 'Account is settled with ₹0 outstanding balance.' };
      }
      return { isEligible: true };
    },
  },
  {
    type: 'payment_overdue',
    label: '9. Overdue Payment Reminder',
    icon: '🔴',
    category: 'financial',
    description: 'Firm payment reminder for accounts past their agreed settlement date.',
    checkEligibility: (cust) => {
      const balance = Number(cust.outstanding_balance) || 0;
      if (balance <= 0) {
        return { isEligible: false, reason: 'Account is settled with ₹0 balance.' };
      }
      const todayIST = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
      if (!cust.payment_due_date) {
        return { isEligible: false, reason: 'No payment due date recorded for this account.' };
      }
      if (cust.payment_due_date >= todayIST) {
        return { isEligible: false, reason: `Account is not overdue yet (Due Date: ${cust.payment_due_date}).` };
      }
      return { isEligible: true };
    },
  },
  {
    type: 'wholesale_rates',
    label: '10. Latest Wholesale Rates',
    icon: '📈',
    category: 'broadcast',
    description: "Share today's published product rates (Whole, Boneless, Curry cut).",
    checkEligibility: (cust, rateText) => {
      const isApproved = cust.status === 'active' || cust.status === 'approved';
      if (!isApproved) return { isEligible: false, reason: 'Account not approved yet.' };
      if (!rateText || rateText.trim().length === 0) {
        return { isEligible: false, reason: 'No published wholesale rates loaded yet.' };
      }
      if (cust.whatsapp_promo_consent !== true) {
        return {
          isEligible: false,
          reason: 'Customer has not opted into Daily Wholesale Product Rates (promotional opt-out respected).',
        };
      }
      return { isEligible: true };
    },
  },
  {
    type: 'cash_collection',
    label: '11. Cash Collection Update',
    icon: '🛵',
    category: 'financial',
    description: 'Pickup confirmation or completion notice for cash collection requests.',
    checkEligibility: (cust) => {
      if (!cust.cash_collection_request) {
        return { isEligible: false, reason: 'No active or recent cash collection request found.' };
      }
      return { isEligible: true };
    },
  },
];

export function WhatsAppMessageDialog({
  isOpen,
  onClose,
  customer,
  initialMessageType = 'welcome',
  ratesSummaryText = '',
  onMessageSentNotice,
}: WhatsAppMessageDialogProps) {
  const [selectedType, setSelectedType] = useState<WhatsAppMessageType>(initialMessageType);
  const [editableMessage, setEditableMessage] = useState('');
  const [copied, setCopied] = useState(false);
  const [activeCategory, setActiveCategory] = useState<'all' | 'onboarding' | 'financial' | 'orders' | 'broadcast'>('all');
  const [liveCustomer, setLiveCustomer] = useState<CustomerForWhatsApp | null>(customer);
  const [liveRateText, setLiveRateText] = useState<string>(ratesSummaryText);
  const [refreshingLive, setRefreshingLive] = useState(false);
  const [selectedPaymentId, setSelectedPaymentId] = useState<string>('');
  const [actionFeedback, setActionFeedback] = useState<string | null>(null);

  useEffect(() => {
    if (initialMessageType) {
      setSelectedType(initialMessageType);
    }
  }, [initialMessageType]);

  // Sync customer prop immediately and fetch authoritative live snapshot when dialog opens
  useEffect(() => {
    setLiveCustomer(customer);
    setLiveRateText(ratesSummaryText);
    setActionFeedback(null);

    if (!isOpen || !customer?.id || customer.id === 'sample-b2b') return;

    let cancelled = false;
    setRefreshingLive(true);

    fetch(`/api/admin/b2b/customer-snapshot?userId=${encodeURIComponent(customer.id)}`, {
      cache: 'no-store',
    })
      .then(r => (r.ok ? r.json() : null))
      .then(data => {
        if (cancelled || !data?.success || !data.customer) return;
        setLiveCustomer(prev => ({
          ...data.customer,
          // Preserve cash_collection_request if opened from a specific row that differs
          cash_collection_request: customer.cash_collection_request || data.customer.cash_collection_request,
          credit_limit: data.customer.credit_limit ?? prev?.credit_limit,
        }));
        if (data.rateListText) {
          setLiveRateText(data.rateListText);
        }
      })
      .catch(() => {
        // Keep passed customer prop if offline
      })
      .finally(() => {
        if (!cancelled) setRefreshingLive(false);
      });

    return () => {
      cancelled = true;
    };
  }, [isOpen, customer, ratesSummaryText]);

  const activeCustomer = liveCustomer || customer;
  const confirmedPayments = activeCustomer ? getConfirmedPayments(activeCustomer) : [];

  useEffect(() => {
    if (confirmedPayments.length > 0 && !confirmedPayments.some(p => p.id === selectedPaymentId)) {
      setSelectedPaymentId(confirmedPayments[0].id);
    }
  }, [confirmedPayments, selectedPaymentId]);

  // Generate message text whenever customer, selectedType, payment, or rates change
  useEffect(() => {
    if (!activeCustomer) return;

    const ownerName = activeCustomer.full_name || 'Partner';
    const bizName = activeCustomer.business_name || activeCustomer.hotel_name || 'Food Business';
    const limit = Number(activeCustomer.credit_limit) || MEATCITY_CONFIG.defaultB2BCreditLimit;
    const balance = Number(activeCustomer.outstanding_balance) || 0;
    const avail =
      activeCustomer.credit_available !== undefined && activeCustomer.credit_available !== null
        ? Number(activeCustomer.credit_available)
        : Math.max(0, limit - balance);
    const used =
      activeCustomer.credit_used !== undefined && activeCustomer.credit_used !== null
        ? Number(activeCustomer.credit_used)
        : balance;
    const catUrl = MEATCITY_CONFIG.catalogueUrl;

    const payments = getConfirmedPayments(activeCustomer);
    const chosenPayment = payments.find(p => p.id === selectedPaymentId) || payments[0];

    let text = '';

    switch (selectedType) {
      case 'welcome':
        text = buildWelcomeWhatsAppMessage({ ownerName, businessName: bizName });
        break;

      case 'account_approval':
        text = buildApprovalWhatsAppMessage({ ownerName, businessName: bizName, catalogueUrl: catUrl });
        break;

      case 'low_credit':
        text = buildLowCreditWhatsAppMessage({
          ownerName,
          creditLimit: limit,
          usedCredit: used,
          availableCredit: avail,
          outstandingBalance: balance,
        });
        break;

      case 'credit_exhausted':
        text = buildCreditExhaustedWhatsAppMessage({
          ownerName,
          businessName: bizName,
          creditLimit: limit,
          outstandingBalance: balance,
        });
        break;

      case 'balance_statement':
        text = buildBalanceStatementWhatsAppMessage({
          ownerName,
          businessName: bizName,
          outstandingBalance: balance,
          lastPayment: chosenPayment?.amount ?? activeCustomer.last_payment_amount,
          lastPaymentDate:
            chosenPayment?.date
              ? new Date(chosenPayment.date).toLocaleDateString('en-IN')
              : activeCustomer.last_payment_date,
        });
        break;

      case 'payment_received':
        text = buildPaymentReceivedWhatsAppMessage({
          ownerName,
          businessName: bizName,
          amount: chosenPayment ? Number(chosenPayment.amount) : 0,
          updatedBalance: balance,
          updatedCredit: avail,
          reference: chosenPayment?.reference || 'Confirmed Payment',
          paymentDate: chosenPayment?.date
            ? new Date(chosenPayment.date).toLocaleDateString('en-IN')
            : activeCustomer.last_payment_date,
        });
        break;

      case 'first_order':
        text = buildFirstOrderWhatsAppMessage({ ownerName, catalogueUrl: catUrl });
        break;

      case 'payment_due':
        text = buildPaymentDueWhatsAppMessage({
          ownerName,
          amountDue: balance,
          dueDate: activeCustomer.payment_due_date || 'Today',
        });
        break;

      case 'payment_overdue':
        text = buildPaymentOverdueWhatsAppMessage({
          ownerName,
          businessName: bizName,
          amountOverdue: balance,
          dueDate: activeCustomer.payment_due_date || 'Agreed Schedule',
        });
        break;

      case 'wholesale_rates':
        text = buildWholesaleRatesWhatsAppMessage({
          ownerName,
          businessName: bizName,
          effectiveDate: new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }),
          rateListText: liveRateText || 'Please publish today’s wholesale rates first in Dynamic Daily Rate Manager.',
        });
        break;

      case 'cash_collection':
        text = buildCashCollectionWhatsAppMessage({
          ownerName,
          businessName: bizName,
          amount: Number(activeCustomer.cash_collection_request?.amount) || balance,
          status: activeCustomer.cash_collection_request?.status || 'Scheduled',
          preferredDate: activeCustomer.cash_collection_request?.preferred_date,
          requestId: activeCustomer.cash_collection_request?.id,
        });
        break;

      default:
        text = buildWelcomeWhatsAppMessage({ ownerName, businessName: bizName });
        break;
    }

    setEditableMessage(text);
    setCopied(false);
  }, [activeCustomer, selectedType, liveRateText, selectedPaymentId]);

  if (!isOpen || !activeCustomer) return null;

  const currentConfig = MESSAGE_CONFIGS.find(c => c.type === selectedType) || MESSAGE_CONFIGS[0];
  const eligibility = currentConfig.checkEligibility(activeCustomer, liveRateText);

  const cleanPhone = normalizeIndianPhone(activeCustomer.phone);
  const isValidPhone = cleanPhone.length === 12 && cleanPhone.startsWith('91');
  const whatsappUrl = isValidPhone ? buildWhatsAppClickUrl(activeCustomer.phone || '', editableMessage) : '#';

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(editableMessage);
      setCopied(true);
      setActionFeedback('Message text copied to clipboard for manual review.');
      setTimeout(() => setCopied(false), 2500);
    } catch {
      setActionFeedback('Please select text above and copy manually.');
    }
  };

  const handleOpenWhatsApp = () => {
    if (!isValidPhone) {
      setActionFeedback('Cannot open WhatsApp: customer mobile number is missing or invalid.');
      return;
    }
    if (!eligibility.isEligible) {
      setActionFeedback(`Blocked: ${eligibility.reason || 'This message is not eligible for this customer.'}`);
      return;
    }

    if (onMessageSentNotice) {
      onMessageSentNotice(selectedType, activeCustomer.business_name || activeCustomer.full_name || 'Partner');
    }

    setActionFeedback('Opened WhatsApp Click-to-Chat for manual review. Confirm and press Send inside WhatsApp.');
    window.open(whatsappUrl, '_blank', 'noopener,noreferrer');
  };

  const filteredConfigs =
    activeCategory === 'all' ? MESSAGE_CONFIGS : MESSAGE_CONFIGS.filter(c => c.category === activeCategory);

  const limitVal = Number(activeCustomer.credit_limit) || MEATCITY_CONFIG.defaultB2BCreditLimit;
  const balVal = Number(activeCustomer.outstanding_balance) || 0;
  const availVal =
    activeCustomer.credit_available !== undefined && activeCustomer.credit_available !== null
      ? Number(activeCustomer.credit_available)
      : Math.max(0, limitVal - balVal);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Send WhatsApp Message"
      className="fixed inset-0 z-[9999] bg-black/80 backdrop-blur-sm flex items-end lg:items-center justify-center p-0 lg:p-4 overflow-hidden"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full h-[100dvh] lg:h-[88dvh] lg:max-w-[980px] bg-white dark:bg-[#121212] text-gray-900 dark:text-white border-0 lg:border lg:border-white/15 lg:rounded-2xl flex flex-col overflow-hidden shadow-2xl">
        {/* 1. Sticky Header */}
        <div className="shrink-0 px-4 py-3 lg:px-6 lg:py-4 border-b border-gray-200 dark:border-white/10 bg-gray-50 dark:bg-[#181818] flex items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2 mb-1">
              <span className="text-lg">💬</span>
              <h2 className="text-base lg:text-lg font-black text-gray-900 dark:text-white leading-tight m-0">
                Send WhatsApp Message
              </h2>
              <span className="text-[11px] font-bold bg-[#25D366]/15 text-[#15803d] dark:text-[#25D366] px-2 py-0.5 rounded-full border border-[#25D366]/30">
                ₹0 Cost • Manual Review
              </span>
              {refreshingLive && (
                <span className="text-[11px] font-semibold text-amber-600 dark:text-amber-400">
                  Syncing live balance...
                </span>
              )}
            </div>
            <div className="text-xs lg:text-sm text-gray-600 dark:text-gray-300 break-words">
              Customer:{' '}
              <strong className="text-[#b45309] dark:text-[#D4AF37]">
                {activeCustomer.business_name || activeCustomer.full_name}
              </strong>
              {activeCustomer.full_name && activeCustomer.business_name ? ` (${activeCustomer.full_name})` : ''}
              <span className="inline-block ml-1.5 font-semibold text-gray-700 dark:text-gray-200">
                • 📞 {activeCustomer.phone || 'No Phone'}
              </span>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close WhatsApp Message Dialog"
            className="shrink-0 min-w-[44px] min-h-[44px] rounded-xl bg-gray-200/70 dark:bg-white/10 hover:bg-gray-300 dark:hover:bg-white/20 text-gray-800 dark:text-white text-lg font-bold flex items-center justify-center transition-colors"
          >
            ✕
          </button>
        </div>

        {/* Single Responsive Scroll Body on Mobile; Two-Column Split on Desktop (>= lg) */}
        <div className="flex-1 min-h-0 overflow-y-auto lg:overflow-hidden flex flex-col lg:grid lg:grid-cols-[350px_minmax(0,1fr)] overscroll-contain">
          {/* Left / Top Section: Account Summary (Mobile top), Categories & Message Selector */}
          <div className="lg:border-r lg:border-gray-200 lg:dark:border-white/10 lg:overflow-y-auto bg-gray-50/70 dark:bg-[#141414] min-w-0 flex flex-col">
            {/* 2. Compact Customer Account Summary */}
            <div className="p-3 lg:p-4 bg-white dark:bg-[#0E0E0E] border-b border-gray-200 dark:border-white/10 space-y-2 text-xs">
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                <div className="bg-gray-50 dark:bg-white/5 rounded-lg px-2.5 py-1.5 border border-gray-200/80 dark:border-white/10">
                  <span className="text-[10px] uppercase text-gray-500 dark:text-gray-400 block font-bold">Status</span>
                  <strong
                    className={
                      activeCustomer.status === 'active' || activeCustomer.status === 'approved'
                        ? 'text-emerald-600 dark:text-emerald-400 capitalize'
                        : 'text-amber-600 dark:text-amber-400 capitalize'
                    }
                  >
                    {activeCustomer.status || 'Pending'}
                  </strong>
                </div>
                <div className="bg-gray-50 dark:bg-white/5 rounded-lg px-2.5 py-1.5 border border-gray-200/80 dark:border-white/10">
                  <span className="text-[10px] uppercase text-gray-500 dark:text-gray-400 block font-bold">Credit Limit</span>
                  <strong className="text-gray-900 dark:text-white">₹{limitVal.toLocaleString('en-IN')}</strong>
                </div>
                <div className="bg-gray-50 dark:bg-white/5 rounded-lg px-2.5 py-1.5 border border-gray-200/80 dark:border-white/10">
                  <span className="text-[10px] uppercase text-gray-500 dark:text-gray-400 block font-bold">Outstanding</span>
                  <strong className={balVal > 0 ? 'text-red-600 dark:text-red-400' : 'text-emerald-600 dark:text-emerald-400'}>
                    ₹{balVal.toLocaleString('en-IN')}
                  </strong>
                </div>
                <div className="bg-gray-50 dark:bg-white/5 rounded-lg px-2.5 py-1.5 border border-gray-200/80 dark:border-white/10">
                  <span className="text-[10px] uppercase text-gray-500 dark:text-gray-400 block font-bold">Available Credit</span>
                  <strong className="text-emerald-600 dark:text-emerald-400">₹{availVal.toLocaleString('en-IN')}</strong>
                </div>
                <div className="bg-gray-50 dark:bg-white/5 rounded-lg px-2.5 py-1.5 border border-gray-200/80 dark:border-white/10">
                  <span className="text-[10px] uppercase text-gray-500 dark:text-gray-400 block font-bold">Orders</span>
                  <strong className="text-gray-900 dark:text-white">{activeCustomer.order_count || 0}</strong>
                </div>
                <div className="bg-gray-50 dark:bg-white/5 rounded-lg px-2.5 py-1.5 border border-gray-200/80 dark:border-white/10">
                  <span className="text-[10px] uppercase text-gray-500 dark:text-gray-400 block font-bold">Due Date</span>
                  <strong className="text-gray-900 dark:text-white">{activeCustomer.payment_due_date || '—'}</strong>
                </div>
              </div>

              <div className="flex flex-wrap gap-x-3 gap-y-1 pt-1 text-[11px]">
                <span className={activeCustomer.whatsapp_account_consent !== false ? 'text-emerald-600 dark:text-emerald-400 font-semibold' : 'text-gray-500'}>
                  {activeCustomer.whatsapp_account_consent !== false ? '🟢' : '⚪'} Account
                </span>
                <span className={activeCustomer.whatsapp_credit_consent !== false ? 'text-emerald-600 dark:text-emerald-400 font-semibold' : 'text-gray-500'}>
                  {activeCustomer.whatsapp_credit_consent !== false ? '🟢' : '⚪'} Credit
                </span>
                <span className={activeCustomer.whatsapp_promo_consent === true ? 'text-amber-600 dark:text-amber-400 font-semibold' : 'text-gray-500'}>
                  {activeCustomer.whatsapp_promo_consent === true ? '🟡' : '⚪'} Daily Rates
                </span>
                <span className={activeCustomer.whatsapp_marketing_consent === true ? 'text-amber-600 dark:text-amber-400 font-semibold' : 'text-gray-500'}>
                  {activeCustomer.whatsapp_marketing_consent === true ? '🟡' : '⚪'} Offers
                </span>
              </div>
            </div>

            {/* 3. Message Category Selection */}
            <div className="p-3 border-b border-gray-200 dark:border-white/10 flex flex-wrap gap-1.5">
              {[
                { id: 'all', label: 'All (11)' },
                { id: 'onboarding', label: 'Onboarding' },
                { id: 'financial', label: 'Financial' },
                { id: 'orders', label: 'Orders' },
                { id: 'broadcast', label: 'Rates' },
              ].map(cat => (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => setActiveCategory(cat.id as any)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors min-h-[36px] ${
                    activeCategory === cat.id
                      ? 'bg-[#D60000] text-white shadow-sm'
                      : 'bg-gray-200 dark:bg-[#222] text-gray-700 dark:text-gray-300 hover:bg-gray-300 dark:hover:bg-[#2c2c2c]'
                  }`}
                >
                  {cat.label}
                </button>
              ))}
            </div>

            {/* 4. Message Type Selection */}
            <div className="p-3 space-y-2">
              <div className="text-[11px] font-extrabold uppercase tracking-wider text-gray-500 dark:text-gray-400 px-1">
                Select Message Type
              </div>
              {filteredConfigs.map(cfg => {
                const isSelected = selectedType === cfg.type;
                const status = cfg.checkEligibility(activeCustomer, liveRateText);

                return (
                  <button
                    key={cfg.type}
                    type="button"
                    onClick={() => {
                      setSelectedType(cfg.type);
                      setActionFeedback(null);
                    }}
                    className={`w-full text-left p-3 rounded-xl border transition-all min-h-[44px] ${
                      isSelected
                        ? 'bg-red-50 dark:bg-red-950/30 border-[#D60000] shadow-sm'
                        : 'bg-white dark:bg-[#1A1A1A] border-gray-200 dark:border-white/10 hover:border-gray-300 dark:hover:border-white/20'
                    } ${status.isEligible ? 'opacity-100' : 'opacity-75'}`}
                  >
                    <div className="flex items-start justify-between gap-2 mb-1">
                      <div className="font-extrabold text-sm text-gray-900 dark:text-white flex items-center gap-1.5 break-words">
                        <span>{cfg.icon}</span>
                        <span>{cfg.label}</span>
                      </div>
                      <span
                        className={`shrink-0 text-[11px] font-bold px-2 py-0.5 rounded ${
                          status.isEligible
                            ? 'bg-emerald-100 dark:bg-emerald-500/20 text-emerald-700 dark:text-emerald-400'
                            : 'bg-red-100 dark:bg-red-500/20 text-red-700 dark:text-red-400'
                        }`}
                      >
                        {status.isEligible ? '✓ Eligible' : 'Ineligible'}
                      </span>
                    </div>

                    <p className="text-xs text-gray-600 dark:text-gray-400 m-0 leading-snug break-words">
                      {cfg.description}
                    </p>

                    {!status.isEligible && status.reason && (
                      <div className="text-xs text-red-600 dark:text-red-400 mt-1.5 font-medium break-words">
                        ⚠️ {status.reason}
                      </div>
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Right / Bottom Section: 5. Full-width Editable Message Preview + 6. Eligibility/Consent Banner */}
          <div className="p-3 lg:p-5 bg-white dark:bg-[#111111] lg:overflow-y-auto flex flex-col min-w-0 space-y-3">
            {/* Payment Selector when Payment Received chosen */}
            {selectedType === 'payment_received' && confirmedPayments.length > 0 && (
              <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/20 border border-emerald-200 dark:border-emerald-500/30">
                <label className="block text-xs font-extrabold uppercase text-emerald-800 dark:text-emerald-300 mb-1.5">
                  Confirmed Payment Transaction
                </label>
                <select
                  value={selectedPaymentId}
                  onChange={(e) => setSelectedPaymentId(e.target.value)}
                  className="w-full rounded-lg border border-emerald-300 dark:border-emerald-500/30 bg-white dark:bg-[#0A0A0A] text-gray-900 dark:text-white px-3 py-2 text-xs font-semibold"
                >
                  {confirmedPayments.map(p => (
                    <option key={p.id} value={p.id}>
                      ₹{Number(p.amount).toLocaleString('en-IN')} — {p.reference || p.description} (
                      {p.date ? new Date(p.date).toLocaleDateString('en-IN') : 'Recent'})
                    </option>
                  ))}
                </select>
              </div>
            )}

            {/* 6. Eligibility or Consent Information */}
            {!eligibility.isEligible && (
              <div className="bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-500/40 rounded-xl p-3 text-xs text-red-800 dark:text-red-200 break-words leading-relaxed">
                <strong>⛔ Ineligible Action:</strong> {eligibility.reason}
              </div>
            )}

            {eligibility.isEligible && eligibility.notice && (
              <div className="bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-500/40 rounded-xl p-3 text-xs text-amber-800 dark:text-amber-200 break-words leading-relaxed">
                <strong>ℹ️ Notice:</strong> {eligibility.notice}
              </div>
            )}

            {!isValidPhone && (
              <div className="bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-500/40 rounded-xl p-3 text-xs text-red-800 dark:text-red-200 break-words">
                <strong>⚠️ Invalid WhatsApp Number:</strong> Customer phone &ldquo;{activeCustomer.phone || 'empty'}&rdquo; could not be normalized to +91 format.
              </div>
            )}

            {/* Preview Label & Recipient */}
            <div className="flex flex-wrap justify-between items-center gap-2">
              <label
                htmlFor="whatsapp-message-editor"
                className="text-xs font-extrabold uppercase tracking-wider text-gray-600 dark:text-gray-300"
              >
                Message Preview (Editable):
              </label>
              <span className="text-xs text-gray-600 dark:text-gray-300 break-all">
                Recipient: <strong className="text-gray-900 dark:text-white">+{cleanPhone || 'No Phone'}</strong>
              </span>
            </div>

            {/* 5. Full-width Editable Message Preview */}
            <textarea
              id="whatsapp-message-editor"
              rows={10}
              value={editableMessage}
              onChange={(e) => setEditableMessage(e.target.value)}
              className="w-full min-h-[210px] lg:flex-1 bg-gray-50 dark:bg-[#0A0A0A] border border-gray-300 dark:border-white/15 rounded-xl p-3.5 text-gray-900 dark:text-gray-100 text-sm font-sans leading-relaxed resize-y break-words focus:outline-none focus:ring-2 focus:ring-[#D60000]/50"
            />

            {actionFeedback && (
              <div className="p-2.5 rounded-lg bg-blue-50 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-500/30 text-xs text-blue-800 dark:text-blue-200 break-words">
                {actionFeedback}
              </div>
            )}

            <p className="text-[11px] text-gray-500 dark:text-gray-400 m-0 leading-relaxed">
              Opening WhatsApp loads this message in WhatsApp for your manual review. Messages are never auto-marked as sent until you press Send inside WhatsApp.
            </p>
          </div>
        </div>

        {/* 7 & 8. Sticky Bottom Action Area with Safe-Area Padding */}
        <div className="shrink-0 px-3 py-3 lg:px-6 lg:py-3.5 border-t border-gray-200 dark:border-white/10 bg-gray-50 dark:bg-[#161616] pb-[max(0.75rem,env(safe-area-inset-bottom))] flex flex-col sm:flex-row gap-2.5">
          <button
            type="button"
            onClick={handleCopy}
            className="w-full sm:w-auto sm:flex-1 min-h-[44px] px-4 py-2.5 rounded-xl bg-gray-200 dark:bg-[#242424] hover:bg-gray-300 dark:hover:bg-[#303030] text-gray-900 dark:text-white border border-gray-300 dark:border-white/15 text-sm font-bold flex items-center justify-center gap-2 transition-colors"
          >
            <span>{copied ? '✓' : '📋'}</span>
            <span>{copied ? 'Copied!' : 'Copy Message'}</span>
          </button>

          <button
            type="button"
            onClick={handleOpenWhatsApp}
            disabled={!isValidPhone || !eligibility.isEligible}
            className="w-full sm:w-auto sm:flex-[2] min-h-[44px] px-5 py-2.5 rounded-xl bg-[#25D366] hover:bg-[#20ba59] disabled:bg-gray-300 disabled:dark:bg-gray-700 disabled:text-gray-500 disabled:dark:text-gray-400 text-black text-sm font-black flex items-center justify-center gap-2 shadow-md transition-colors disabled:cursor-not-allowed"
          >
            <span>📲</span>
            <span>Open WhatsApp & Review</span>
          </button>
        </div>
      </div>
    </div>
  );
}
