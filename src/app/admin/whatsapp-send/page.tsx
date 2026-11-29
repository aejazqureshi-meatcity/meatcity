"use client";

import { useEffect, useState, Suspense } from 'react';
import { useSearchParams, useRouter } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';
import Link from 'next/link';

interface CustomerProfile {
  id: string;
  full_name: string;
  business_name: string;
  phone: string;
  email: string;
  credit_limit: number;
  credit_used: number;
  credit_available: number;
  outstanding_balance: number;
  payment_due_date?: string;
  last_payment_date?: string;
  whatsapp_account_consent?: boolean;
  whatsapp_credit_consent?: boolean;
  whatsapp_promo_consent?: boolean;
  whatsapp_marketing_consent?: boolean;
}

function WhatsAppSendContent() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const supabase = createClient();

  const userId = searchParams.get('userId');
  const messageType = searchParams.get('type') || 'balance_statement';
  const customAmount = searchParams.get('amount');

  const [loading, setLoading] = useState(true);
  const [authorized, setAuthorized] = useState(false);
  const [customer, setCustomer] = useState<CustomerProfile | null>(null);
  const [editableMessage, setEditableMessage] = useState('');
  const [statusNotice, setStatusNotice] = useState<string | null>(null);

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

        // Authoritative live balance re-check from database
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

        setCustomer(cust);

        const ownerName = cust.full_name || 'Partner';
        const bizName = cust.business_name || 'your restaurant';
        const limit = Number(cust.credit_limit) || 0;
        const used = Number(cust.credit_used) || 0;
        const avail = Number(cust.credit_available) || 0;
        const balance = Number(cust.outstanding_balance) || 0;

        let template = '';

        if (messageType === 'low_credit') {
          template = (
            `Hello ${ownerName}!\n\n` +
            `Greetings from MeatCity.\n\n` +
            `This is a friendly update regarding your wholesale credit account for ${bizName}:\n\n` +
            `• Credit Limit: ₹${limit.toLocaleString('en-IN')}\n` +
            `• Utilized Credit: ₹${used.toLocaleString('en-IN')}\n` +
            `• Available Credit: ₹${avail.toLocaleString('en-IN')}\n` +
            `• Outstanding Balance: ₹${balance.toLocaleString('en-IN')}\n\n` +
            `We kindly request you to arrange a payment to maintain sufficient credit for your upcoming orders.\n\n` +
            `Thank you for your continued support.\n\n` +
            `Team MeatCity — Turbhe Hub: +91 79776 30912`
          );
        } else if (messageType === 'credit_exhausted') {
          template = (
            `Hello ${ownerName}!\n\n` +
            `Greetings from MeatCity.\n\n` +
            `This is an important update regarding your wholesale account for ${bizName}:\n\n` +
            `Your credit limit of ₹${limit.toLocaleString('en-IN')} is currently fully utilized with an outstanding balance of ₹${balance.toLocaleString('en-IN')}.\n\n` +
            `To ensure smooth delivery of your next order, please arrange a payment settlement today.\n\n` +
            `Pay online or check statement: https://www.meatcity.in/login?redirect=/\n\n` +
            `Thank you,\nTeam MeatCity`
          );
        } else if (messageType === 'payment_ack') {
          const paidAmt = Number(customAmount) || 0;
          template = (
            `Hello ${ownerName}!\n\n` +
            `Thank you for your payment of ₹${paidAmt > 0 ? paidAmt.toLocaleString('en-IN') : 'funds received'}.\n\n` +
            `Your payment has been successfully recorded in your MeatCity wholesale account for ${bizName}.\n\n` +
            `• Updated Outstanding Balance: ₹${balance.toLocaleString('en-IN')}\n` +
            `• Available Credit: ₹${avail.toLocaleString('en-IN')}\n\n` +
            `We appreciate your timely payment and continued business.\n\n` +
            `Team MeatCity`
          );
        } else if (messageType === 'payment_due') {
          template = (
            `Hello ${ownerName}!\n\n` +
            `Greetings from MeatCity.\n\n` +
            `This is a gentle reminder regarding your wholesale account settlement for ${bizName}.\n\n` +
            `• Amount Due: ₹${balance.toLocaleString('en-IN')}\n` +
            `• Settlement Due Date: ${cust.payment_due_date || 'Today'}\n\n` +
            `We kindly request you to arrange the pending payment as per our agreed settlement schedule.\n\n` +
            `If the payment has already been made, please let us know so we can verify and update our records.\n\n` +
            `Thank you for your cooperation.\n\n` +
            `Team MeatCity`
          );
        } else if (messageType === 'first_order') {
          template = (
            `Hello ${ownerName}!\n\n` +
            `Hope you are doing well.\n\n` +
            `Your MeatCity wholesale account for ${bizName} is ready with an approved ₹${limit.toLocaleString('en-IN')} credit line.\n\n` +
            `Have you had a chance to explore our latest wholesale cuts and prices?\n\n` +
            `You can start with your first trial order here:\n` +
            `https://www.meatcity.in/login?redirect=/\n\n` +
            `Looking forward to serving your business.\n\n` +
            `Team MeatCity — Turbhe Hub`
          );
        } else {
          // Default: Balance Statement
          const nowStr = new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' });
          template = (
            `Hello ${ownerName}!\n\n` +
            `Greetings from MeatCity.\n\n` +
            `Please find your current wholesale account summary:\n\n` +
            `• Business: ${bizName}\n` +
            `• Outstanding Balance: ₹${balance.toLocaleString('en-IN')}\n` +
            `• Available Credit: ₹${avail.toLocaleString('en-IN')}\n` +
            `• Statement Date: ${nowStr} IST\n\n` +
            `Kindly review your account and let us know if you require any clarification.\n\n` +
            `Thank you for your continued business.\n\n` +
            `Team MeatCity`
          );
        }

        setEditableMessage(template);
      } catch (err: any) {
        setStatusNotice('Error loading fresh data: ' + err.message);
      } finally {
        setLoading(false);
      }
    }

    loadData();
  }, [supabase, router, userId, messageType, customAmount]);

  if (loading) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[60vh] gap-3 text-text-primary">
        <div className="w-8 h-8 border-2 border-primary border-t-transparent rounded-full animate-spin" />
        <span className="text-xs font-bold text-text-secondary">Verifying authoritative balance and customer status...</span>
      </div>
    );
  }

  if (!authorized) {
    return null;
  }

  if (statusNotice || !customer) {
    return (
      <div className="max-w-md mx-auto p-6 text-center">
        <div className="bg-red-500/10 border border-red-500/20 rounded-xl p-4 text-xs font-bold text-primary mb-4">
          {statusNotice || 'Unable to prepare message.'}
        </div>
        <Link href="/admin?tab=customers" className="admin-btn admin-btn-secondary text-xs">
          ← Return to Customer Directory
        </Link>
      </div>
    );
  }

  const isSettled = customer.outstanding_balance <= 0;
  const isFinancialReminder = messageType === 'low_credit' || messageType === 'credit_exhausted' || messageType === 'payment_due';
  const cleanPhone = customer.phone?.replace(/\D/g, '') || '';
  const normalizedPhone = cleanPhone.length === 10 ? '91' + cleanPhone : cleanPhone;
  const whatsappUrl = `https://wa.me/${normalizedPhone}?text=${encodeURIComponent(editableMessage)}`;

  return (
    <div className="max-w-2xl mx-auto p-6 text-text-primary font-primary space-y-6">
      {/* Header */}
      <div className="flex items-center justify-between pb-4 border-b border-border">
        <div>
          <span className="text-[10px] uppercase font-black tracking-wider text-text-secondary">
            MeatCity Fresh Financial Message Engine
          </span>
          <h1 className="text-xl font-black text-text-primary">
            Review WhatsApp Message: <span className="text-primary">{customer.business_name}</span>
          </h1>
        </div>
        <Link href="/admin?tab=customers" className="text-xs text-text-secondary hover:text-text-primary">
          ✕ Close
        </Link>
      </div>

      {/* Fresh Balance Snapshot Card */}
      <div className="bg-card/70 border border-border rounded-xl p-4 grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
        <div>
          <span className="text-text-secondary block">Outstanding Balance:</span>
          <strong className={`text-sm ${isSettled ? 'text-emerald-500' : 'text-primary'}`}>
            ₹{Number(customer.outstanding_balance).toLocaleString('en-IN')}
          </strong>
        </div>
        <div>
          <span className="text-text-secondary block">Available Credit:</span>
          <strong className="text-sm text-text-primary">
            ₹{Number(customer.credit_available).toLocaleString('en-IN')}
          </strong>
        </div>
        <div>
          <span className="text-text-secondary block">Credit Limit:</span>
          <strong className="text-sm text-text-primary">
            ₹{Number(customer.credit_limit).toLocaleString('en-IN')}
          </strong>
        </div>
        <div>
          <span className="text-text-secondary block">Registered Phone:</span>
          <strong className="text-sm text-text-primary">
            {customer.phone || 'No phone'}
          </strong>
        </div>
      </div>

      {/* Freshness Safety Warning if already settled */}
      {isSettled && isFinancialReminder && (
        <div className="p-4 bg-emerald-500/10 border border-emerald-500/30 rounded-xl text-xs text-emerald-400">
          <strong>✓ Balance Settled!</strong> This customer currently has ₹0 outstanding balance. Sending a payment demand is unnecessary.
        </div>
      )}

      {/* Editable Message Box */}
      <div className="space-y-2">
        <label className="text-xs font-bold text-text-secondary flex justify-between">
          <span>Personalized Message (Editable):</span>
          <span>Target: +{normalizedPhone}</span>
        </label>
        <textarea
          rows={11}
          value={editableMessage}
          onChange={(e) => setEditableMessage(e.target.value)}
          className="w-full bg-surface border border-border rounded-xl p-3 text-xs font-mono text-text-primary focus:outline-none focus:border-primary"
        />
      </div>

      {/* Action Buttons */}
      <div className="flex flex-col sm:flex-row gap-3 pt-2">
        <a
          href={whatsappUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="flex-1 py-3.5 bg-[#25D366] hover:bg-[#20ba59] text-black font-black text-xs uppercase tracking-wider rounded-xl text-center flex items-center justify-center gap-2 shadow-lg transition-transform active:scale-[0.98]"
        >
          <span>📲</span> Open WhatsApp & Send Message
        </a>

        <button
          type="button"
          onClick={() => {
            navigator.clipboard.writeText(editableMessage);
            alert('Message copied to clipboard!');
          }}
          className="py-3.5 px-4 bg-surface hover:bg-border/30 text-text-primary border border-border text-xs font-bold rounded-xl text-center transition-colors"
        >
          📋 Copy Text
        </button>
      </div>

      <p className="text-[11px] text-text-secondary text-center">
        Opening WhatsApp allows you to review the text before tapping Send. No automated or third-party WhatsApp APIs are used.
      </p>
    </div>
  );
}

export default function WhatsAppSendPage() {
  return (
    <Suspense fallback={
      <div className="flex items-center justify-center min-h-screen bg-background">
        <div className="w-8 h-8 border-2 border-primary border-t-transparent rounded-full animate-spin" />
      </div>
    }>
      <WhatsAppSendContent />
    </Suspense>
  );
}
