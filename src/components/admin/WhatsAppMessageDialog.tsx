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

const MESSAGE_CONFIGS: MessageOptionConfig[] = [
  {
    type: 'welcome',
    label: '1. Welcome Message',
    icon: '👋',
    category: 'onboarding',
    description: 'Greet new applicant & acknowledge wholesale review at Turbhe Hub.',
    checkEligibility: (cust) => {
      const notice = cust.whatsapp_account_consent === false
        ? 'Customer unchecked account alerts. Send only upon manual customer request.'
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
    description: 'Polite reminder when available credit drops to ≤20% of approved limit.',
    checkEligibility: (cust) => {
      const isApproved = cust.status === 'active' || cust.status === 'approved';
      if (!isApproved) return { isEligible: false, reason: 'Account not approved yet.' };
      const limit = Number(cust.credit_limit) || 2500;
      const avail = cust.credit_available !== undefined && cust.credit_available !== null
        ? Number(cust.credit_available)
        : Math.max(0, limit - (Number(cust.outstanding_balance) || 0));

      if (avail <= 0) {
        return { isEligible: false, reason: 'Credit is 100% exhausted. Use "Credit Exhausted" message instead.' };
      }
      if (limit > 0 && (avail / limit) > 0.20) {
        const threshold = Math.round(limit * 0.20);
        return { isEligible: false, reason: `Credit is healthy (₹${avail.toLocaleString('en-IN')} available, threshold is ₹${threshold.toLocaleString('en-IN')}).` };
      }
      return { isEligible: true };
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
      const limit = Number(cust.credit_limit) || 2500;
      const avail = cust.credit_available !== undefined && cust.credit_available !== null
        ? Number(cust.credit_available)
        : Math.max(0, limit - (Number(cust.outstanding_balance) || 0));
      const balance = Number(cust.outstanding_balance) || 0;

      if (avail > 0 && balance < limit) {
        return { isEligible: false, reason: `Credit is not exhausted (₹${avail.toLocaleString('en-IN')} credit still available).` };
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
      return { isEligible: true };
    },
  },
  {
    type: 'payment_received',
    label: '6. Payment Received',
    icon: '💵',
    category: 'financial',
    description: 'Receipt acknowledgement with updated balance & restored credit.',
    checkEligibility: (cust) => {
      const hasPayment = (Number(cust.last_payment_amount) || 0) > 0 || (cust.last_payment_date && cust.last_payment_date !== '—');
      if (!hasPayment) {
        return { isEligible: false, reason: 'No confirmed payment transactions recorded for this customer.' };
      }
      return { isEligible: true };
    },
  },
  {
    type: 'first_order',
    label: '7. First Order Follow-up',
    icon: '🍗',
    category: 'orders',
    description: 'Encourage approved partner with 0 completed orders to try their first cut.',
    checkEligibility: (cust) => {
      const isApproved = cust.status === 'active' || cust.status === 'approved';
      if (!isApproved) return { isEligible: false, reason: 'Account not approved yet.' };
      if ((cust.order_count || 0) > 0) {
        return { isEligible: false, reason: `Customer has already placed ${cust.order_count} order(s).` };
      }
      const notice = (cust.whatsapp_promo_consent !== true && cust.whatsapp_marketing_consent !== true)
        ? 'Customer has not opted into marketing messages. Ensure manual approval before dispatch.'
        : undefined;
      return { isEligible: true, notice };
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
    description: 'Firm payment reminder for accounts that have passed their agreed due date.',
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
        return { isEligible: false, reason: `Account is not overdue (Due Date: ${cust.payment_due_date}).` };
      }
      return { isEligible: true };
    },
  },
  {
    type: 'wholesale_rates',
    label: '10. Latest Wholesale Rates',
    icon: '📈',
    category: 'broadcast',
    description: 'Share today\'s published product rates (Whole, Boneless, Curry cut).',
    checkEligibility: (cust, rateText) => {
      const isApproved = cust.status === 'active' || cust.status === 'approved';
      if (!isApproved) return { isEligible: false, reason: 'Account not approved yet.' };
      if (!rateText || rateText.trim().length === 0) {
        return { isEligible: false, reason: 'No wholesale rates published for today.' };
      }
      const notice = cust.whatsapp_promo_consent !== true
        ? 'Customer has not opted into Daily Wholesale Product Rates broadcast.'
        : undefined;
      return { isEligible: true, notice };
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

  useEffect(() => {
    if (initialMessageType) {
      setSelectedType(initialMessageType);
    }
  }, [initialMessageType]);

  // Generate message text whenever customer or selectedType changes
  useEffect(() => {
    if (!customer) return;

    const ownerName = customer.full_name || 'Partner';
    const bizName = customer.business_name || customer.hotel_name || 'Food Business';
    const limit = Number(customer.credit_limit) || 2500;
    const balance = Number(customer.outstanding_balance) || 0;
    const avail = customer.credit_available !== undefined && customer.credit_available !== null
      ? Number(customer.credit_available)
      : Math.max(0, limit - balance);
    const used = customer.credit_used !== undefined && customer.credit_used !== null
      ? Number(customer.credit_used)
      : Math.max(0, limit - avail);
    const catUrl = 'https://www.meatcity.in/login?redirect=/';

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
          lastPayment: customer.last_payment_amount,
          lastPaymentDate: customer.last_payment_date,
        });
        break;

      case 'payment_received':
        text = buildPaymentReceivedWhatsAppMessage({
          ownerName,
          businessName: bizName,
          amount: Number(customer.last_payment_amount) || 0,
          updatedBalance: balance,
          updatedCredit: avail,
          reference: 'Settlement Receipt',
          paymentDate: customer.last_payment_date,
        });
        break;

      case 'first_order':
        text = buildFirstOrderWhatsAppMessage({ ownerName, catalogueUrl: catUrl });
        break;

      case 'payment_due':
        text = buildPaymentDueWhatsAppMessage({
          ownerName,
          amountDue: balance,
          dueDate: customer.payment_due_date || 'Today',
        });
        break;

      case 'payment_overdue':
        text = buildPaymentOverdueWhatsAppMessage({
          ownerName,
          businessName: bizName,
          amountOverdue: balance,
          dueDate: customer.payment_due_date || 'Agreed Schedule',
        });
        break;

      case 'wholesale_rates':
        text = buildWholesaleRatesWhatsAppMessage({
          ownerName,
          businessName: bizName,
          effectiveDate: new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }),
          rateListText: ratesSummaryText || 'Whole Chicken: ₹145/kg\nBreast Boneless: ₹280/kg\nCurry Cut: ₹165/kg',
        });
        break;

      case 'cash_collection':
        text = buildCashCollectionWhatsAppMessage({
          ownerName,
          businessName: bizName,
          amount: Number(customer.cash_collection_request?.amount) || balance,
          status: customer.cash_collection_request?.status || 'Scheduled',
          preferredDate: customer.cash_collection_request?.preferred_date,
          requestId: customer.cash_collection_request?.id,
        });
        break;

      default:
        text = buildWelcomeWhatsAppMessage({ ownerName, businessName: bizName });
        break;
    }

    setEditableMessage(text);
    setCopied(false);
  }, [customer, selectedType, ratesSummaryText]);

  if (!isOpen || !customer) return null;

  const currentConfig = MESSAGE_CONFIGS.find(c => c.type === selectedType) || MESSAGE_CONFIGS[0];
  const eligibility = currentConfig.checkEligibility(customer, ratesSummaryText);

  const cleanPhone = normalizeIndianPhone(customer.phone);
  const isValidPhone = cleanPhone.length === 12 && cleanPhone.startsWith('91');
  const whatsappUrl = isValidPhone ? buildWhatsAppClickUrl(customer.phone || '', editableMessage) : '#';

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(editableMessage);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch (e) {
      alert('Message copied to clipboard.');
    }
  };

  const handleOpenWhatsApp = () => {
    if (!isValidPhone) {
      alert('Invalid or missing customer phone number.');
      return;
    }
    if (!eligibility.isEligible) {
      const confirmSend = window.confirm(
        `This message is flagged as ineligible for this customer:\n"${eligibility.reason}"\n\nDo you still wish to open WhatsApp and review manually?`
      );
      if (!confirmSend) return;
    }

    if (onMessageSentNotice) {
      onMessageSentNotice(selectedType, customer.business_name || customer.full_name || 'Partner');
    }

    window.open(whatsappUrl, '_blank', 'noopener,noreferrer');
  };

  const filteredConfigs = activeCategory === 'all'
    ? MESSAGE_CONFIGS
    : MESSAGE_CONFIGS.filter(c => c.category === activeCategory);

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 9999,
        backgroundColor: 'rgba(0, 0, 0, 0.85)',
        backdropFilter: 'blur(6px)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '1rem',
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        style={{
          width: '100%',
          maxWidth: '960px',
          maxHeight: '92vh',
          backgroundColor: '#121212',
          border: '1px solid rgba(255, 255, 255, 0.15)',
          borderRadius: '16px',
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
          boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.75)',
        }}
      >
        {/* Header */}
        <div
          style={{
            padding: '1.25rem 1.5rem',
            borderBottom: '1px solid rgba(255, 255, 255, 0.1)',
            backgroundColor: '#181818',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '1rem',
          }}
        >
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.25rem' }}>
              <span style={{ fontSize: '1.25rem' }}>💬</span>
              <h2 style={{ fontSize: '1.15rem', fontWeight: 800, color: '#FFFFFF', margin: 0 }}>
                Send WhatsApp Message
              </h2>
              <span
                style={{
                  fontSize: '0.7rem',
                  fontWeight: 700,
                  backgroundColor: 'rgba(37, 211, 102, 0.15)',
                  color: '#25D366',
                  padding: '2px 8px',
                  borderRadius: '999px',
                  border: '1px solid rgba(37, 211, 102, 0.3)',
                }}
              >
                ₹0 Recurring Cost • Manual Review
              </span>
            </div>
            <div style={{ fontSize: '0.85rem', color: '#AAA' }}>
              Customer: <strong style={{ color: 'var(--color-gold)' }}>{customer.business_name || customer.full_name}</strong>
              {customer.full_name && customer.business_name && ` (${customer.full_name})`}
              {' • '}
              <span>📞 {customer.phone || 'No Phone'}</span>
            </div>
          </div>

          <button
            onClick={onClose}
            style={{
              background: 'none',
              border: 'none',
              color: '#888',
              fontSize: '1.5rem',
              cursor: 'pointer',
              padding: '0.25rem',
              lineHeight: 1,
            }}
          >
            ✕
          </button>
        </div>

        {/* Customer Account Snapshot & Consent Strip */}
        <div
          style={{
            padding: '0.75rem 1.5rem',
            backgroundColor: '#0E0E0E',
            borderBottom: '1px solid rgba(255, 255, 255, 0.08)',
            display: 'flex',
            flexWrap: 'wrap',
            gap: '1.25rem',
            fontSize: '0.75rem',
            color: '#888',
          }}
        >
          <div>
            Status:{' '}
            <strong
              style={{
                color: (customer.status === 'active' || customer.status === 'approved') ? '#10B981' : '#F59E0B',
              }}
            >
              {customer.status || 'Pending'}
            </strong>
          </div>
          <div>
            Credit Limit:{' '}
            <strong style={{ color: '#FFF' }}>
              ₹{Number(customer.credit_limit || 2500).toLocaleString('en-IN')}
            </strong>
          </div>
          <div>
            Outstanding:{' '}
            <strong
              style={{
                color: (customer.outstanding_balance || 0) > 0 ? 'var(--color-red)' : '#10B981',
              }}
            >
              ₹{Number(customer.outstanding_balance || 0).toLocaleString('en-IN')}
            </strong>
          </div>
          <div>
            Available Credit:{' '}
            <strong style={{ color: '#10B981' }}>
              ₹{Number(customer.credit_available !== undefined ? customer.credit_available : ((customer.credit_limit || 2500) - (customer.outstanding_balance || 0))).toLocaleString('en-IN')}
            </strong>
          </div>
          <div>
            Orders Placed: <strong style={{ color: '#FFF' }}>{customer.order_count || 0}</strong>
          </div>

          <div style={{ marginLeft: 'auto', display: 'flex', gap: '0.6rem' }}>
            <span title="Account & Order Updates" style={{ color: customer.whatsapp_account_consent !== false ? '#10B981' : '#666' }}>
              {customer.whatsapp_account_consent !== false ? '🟢' : '⚪'} Account
            </span>
            <span title="Credit & Payment Reminders" style={{ color: customer.whatsapp_credit_consent !== false ? '#10B981' : '#666' }}>
              {customer.whatsapp_credit_consent !== false ? '🟢' : '⚪'} Credit
            </span>
            <span title="Daily Wholesale Rates" style={{ color: customer.whatsapp_promo_consent === true ? '#F59E0B' : '#666' }}>
              {customer.whatsapp_promo_consent === true ? '🟡' : '⚪'} Rates
            </span>
            <span title="Marketing Offers" style={{ color: customer.whatsapp_marketing_consent === true ? '#F59E0B' : '#666' }}>
              {customer.whatsapp_marketing_consent === true ? '🟡' : '⚪'} Offers
            </span>
          </div>
        </div>

        {/* Main Body: Category Tabs, List & Message Preview */}
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'minmax(280px, 360px) 1fr',
            flex: 1,
            overflow: 'hidden',
          }}
          className="admin-dialog-split"
        >
          {/* Left Column: Message Selector */}
          <div
            style={{
              borderRight: '1px solid rgba(255, 255, 255, 0.08)',
              display: 'flex',
              flexDirection: 'column',
              backgroundColor: '#141414',
              overflowY: 'auto',
            }}
          >
            {/* Category Filter Pills */}
            <div
              style={{
                padding: '0.75rem',
                borderBottom: '1px solid rgba(255, 255, 255, 0.06)',
                display: 'flex',
                gap: '0.35rem',
                flexWrap: 'wrap',
              }}
            >
              {[
                { id: 'all', label: 'All (11)' },
                { id: 'onboarding', label: 'Onboarding' },
                { id: 'financial', label: 'Financial' },
                { id: 'orders', label: 'Orders' },
                { id: 'broadcast', label: 'Rates' },
              ].map(cat => (
                <button
                  key={cat.id}
                  onClick={() => setActiveCategory(cat.id as any)}
                  style={{
                    backgroundColor: activeCategory === cat.id ? 'var(--color-red)' : '#222',
                    color: activeCategory === cat.id ? '#FFF' : '#AAA',
                    border: 'none',
                    borderRadius: '6px',
                    padding: '3px 8px',
                    fontSize: '0.7rem',
                    fontWeight: 700,
                    cursor: 'pointer',
                  }}
                >
                  {cat.label}
                </button>
              ))}
            </div>

            {/* List of 11 Message Types */}
            <div style={{ flex: 1, overflowY: 'auto', padding: '0.5rem' }}>
              {filteredConfigs.map(cfg => {
                const isSelected = selectedType === cfg.type;
                const status = cfg.checkEligibility(customer, ratesSummaryText);

                return (
                  <div
                    key={cfg.type}
                    onClick={() => setSelectedType(cfg.type)}
                    style={{
                      padding: '0.75rem',
                      marginBottom: '0.4rem',
                      borderRadius: '10px',
                      cursor: 'pointer',
                      backgroundColor: isSelected ? 'rgba(220, 38, 38, 0.15)' : '#1A1A1A',
                      border: isSelected
                        ? '1px solid var(--color-red)'
                        : '1px solid rgba(255, 255, 255, 0.05)',
                      opacity: status.isEligible ? 1 : 0.65,
                      transition: 'all 0.15s ease',
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '0.2rem' }}>
                      <div style={{ fontWeight: 800, fontSize: '0.85rem', color: isSelected ? '#FFF' : '#DDD', display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                        <span>{cfg.icon}</span>
                        <span>{cfg.label}</span>
                      </div>
                      <span
                        style={{
                          fontSize: '0.65rem',
                          fontWeight: 700,
                          padding: '1px 6px',
                          borderRadius: '4px',
                          backgroundColor: status.isEligible ? 'rgba(16, 185, 129, 0.2)' : 'rgba(239, 68, 68, 0.2)',
                          color: status.isEligible ? '#10B981' : '#EF4444',
                        }}
                      >
                        {status.isEligible ? '✓ Eligible' : 'Ineligible'}
                      </span>
                    </div>

                    <p style={{ fontSize: '0.72rem', color: '#888', margin: 0, lineHeight: 1.3 }}>
                      {cfg.description}
                    </p>

                    {!status.isEligible && status.reason && (
                      <div style={{ fontSize: '0.68rem', color: '#F87171', marginTop: '0.35rem', fontStyle: 'italic' }}>
                        ⚠️ {status.reason}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Right Column: Message Preview & Actions */}
          <div
            style={{
              padding: '1.25rem',
              display: 'flex',
              flexDirection: 'column',
              backgroundColor: '#111111',
              overflowY: 'auto',
            }}
          >
            {/* Status / Notice Banner */}
            {!eligibility.isEligible && (
              <div
                style={{
                  backgroundColor: 'rgba(239, 68, 68, 0.15)',
                  border: '1px solid rgba(239, 68, 68, 0.3)',
                  borderRadius: '10px',
                  padding: '0.75rem 1rem',
                  fontSize: '0.8rem',
                  color: '#FCA5A5',
                  marginBottom: '1rem',
                }}
              >
                <strong>⚠️ Note on Eligibility:</strong> {eligibility.reason}
              </div>
            )}

            {eligibility.isEligible && eligibility.notice && (
              <div
                style={{
                  backgroundColor: 'rgba(245, 158, 11, 0.15)',
                  border: '1px solid rgba(245, 158, 11, 0.3)',
                  borderRadius: '10px',
                  padding: '0.75rem 1rem',
                  fontSize: '0.8rem',
                  color: '#FCD34D',
                  marginBottom: '1rem',
                }}
              >
                <strong>ℹ️ Preference Notice:</strong> {eligibility.notice}
              </div>
            )}

            {/* Editable Text Area */}
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.4rem' }}>
              <label style={{ fontSize: '0.75rem', fontWeight: 800, color: '#AAA', textTransform: 'uppercase' }}>
                Message Preview (Editable Before Dispatch):
              </label>
              <span style={{ fontSize: '0.75rem', color: '#777' }}>
                Recipient: <strong>+{cleanPhone || 'No Phone'}</strong>
              </span>
            </div>

            <textarea
              rows={12}
              value={editableMessage}
              onChange={(e) => setEditableMessage(e.target.value)}
              style={{
                width: '100%',
                flex: 1,
                minHeight: '220px',
                backgroundColor: '#0A0A0A',
                border: '1px solid rgba(255, 255, 255, 0.15)',
                borderRadius: '12px',
                padding: '1rem',
                color: '#EEE',
                fontSize: '0.85rem',
                fontFamily: 'monospace',
                lineHeight: 1.5,
                resize: 'vertical',
                marginBottom: '1rem',
              }}
            />

            {/* Bottom Actions */}
            <div style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap' }}>
              <button
                type="button"
                onClick={handleOpenWhatsApp}
                disabled={!isValidPhone}
                style={{
                  flex: '2 1 200px',
                  backgroundColor: '#25D366',
                  color: '#000000',
                  border: 'none',
                  borderRadius: '10px',
                  padding: '0.85rem 1.25rem',
                  fontSize: '0.85rem',
                  fontWeight: 900,
                  cursor: isValidPhone ? 'pointer' : 'not-allowed',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: '0.5rem',
                  boxShadow: '0 4px 14px rgba(37, 211, 102, 0.35)',
                  opacity: isValidPhone ? 1 : 0.5,
                }}
              >
                <span>📲</span>
                <span>Open WhatsApp & Review Message</span>
              </button>

              <button
                type="button"
                onClick={handleCopy}
                style={{
                  flex: '1 1 120px',
                  backgroundColor: '#222',
                  color: copied ? '#10B981' : '#FFF',
                  border: '1px solid rgba(255, 255, 255, 0.15)',
                  borderRadius: '10px',
                  padding: '0.85rem 1rem',
                  fontSize: '0.85rem',
                  fontWeight: 700,
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: '0.4rem',
                }}
              >
                <span>{copied ? '✓' : '📋'}</span>
                <span>{copied ? 'Copied!' : 'Copy Text'}</span>
              </button>

              <button
                type="button"
                onClick={onClose}
                style={{
                  backgroundColor: 'transparent',
                  color: '#888',
                  border: '1px solid rgba(255, 255, 255, 0.1)',
                  borderRadius: '10px',
                  padding: '0.85rem 1rem',
                  fontSize: '0.85rem',
                  fontWeight: 700,
                  cursor: 'pointer',
                }}
              >
                Cancel
              </button>
            </div>

            <p style={{ fontSize: '0.7rem', color: '#666', textAlign: 'center', marginTop: '0.75rem', marginBottom: 0 }}>
              Opening WhatsApp loads the pre-filled message in your native WhatsApp app for your final manual review. No automated messages are dispatched.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
