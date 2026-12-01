"use client";

import React, { useState, useEffect } from 'react';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { createClient } from '@/lib/supabase/client';
import { WhatsAppMessageDialog, CustomerForWhatsApp, WhatsAppMessageType } from '@/components/admin/WhatsAppMessageDialog';

interface UserProfile {
  id: string;
  email: string;
  full_name: string;
  name?: string;
  phone: string;
  mobile?: string;
  user_type: string;
  status: string;
  business_name?: string;
  gst_number?: string;
  fssai_license?: string;
  shop_address?: string;
  pincode?: string;
  credit_limit?: number;
  credit_used?: number;
  credit_available?: number;
  outstanding_balance?: number;
  payment_due_date?: string;
  last_payment_date?: string;
  ledger?: any[];
  created_at: string;
}

interface Order {
  id: string;
  created_at: string;
  total: number;
  subtotal: number;
  status: string;
  payment_method: string;
  payment_status: string;
  delivery_status?: string;
  delivery_address: string;
  items: any[];
}

interface CashRequest {
  id: string;
  amount: number;
  preferred_date: string;
  status: string;
  remarks?: string;
  created_at: string;
}

export default function CustomerDetailPage() {
  const params = useParams();
  const searchParams = useSearchParams();
  const router = useRouter();
  const customerId = params?.id as string;

  const initialTab = (searchParams?.get('tab') as 'overview' | 'orders' | 'ledger' | 'collection') || 'overview';
  const [activeTab, setActiveTab] = useState<'overview' | 'orders' | 'ledger' | 'collection'>(initialTab);

  const [customer, setCustomer] = useState<UserProfile | null>(null);
  const [orders, setOrders] = useState<Order[]>([]);
  const [collectionRequests, setCollectionRequests] = useState<CashRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Credit limit adjustment modal
  const [showLimitModal, setShowLimitModal] = useState(false);
  const [newLimit, setNewLimit] = useState<number>(2500);
  const [isUpdatingLimit, setIsUpdatingLimit] = useState(false);

  // Unified WhatsApp Dialog state
  const [whatsAppModalOpen, setWhatsAppModalOpen] = useState(false);
  const [whatsAppType, setWhatsAppType] = useState<WhatsAppMessageType>('welcome');
  const [selectedCashForWhatsApp, setSelectedCashForWhatsApp] = useState<any | null>(null);

  // Record payment modal
  const [showPaymentModal, setShowPaymentModal] = useState(false);
  const [payAmount, setPayAmount] = useState<number>(0);
  const [payType, setPayType] = useState<'cash' | 'online'>('cash');
  const [payRemarks, setPayRemarks] = useState('');
  const [payUtr, setPayUtr] = useState('');
  const [isSubmittingPay, setIsSubmittingPay] = useState(false);

  const supabase = createClient();

  // Helper for IST Date formatting
  const formatIST = (dateStr?: string) => {
    if (!dateStr) return '—';
    try {
      const d = new Date(dateStr);
      return d.toLocaleString('en-IN', {
        timeZone: 'Asia/Kolkata',
        day: 'numeric',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        hour12: true,
      }) + ' IST';
    } catch {
      return dateStr;
    }
  };

  const loadCustomerData = async () => {
    if (!customerId) return;
    setLoading(true);
    setError(null);

    try {
      // 1. Fetch user
      const { data: userData, error: userErr } = await supabase
        .from('users')
        .select('*')
        .eq('id', customerId)
        .single();

      if (userErr || !userData) {
        throw new Error(userErr?.message || 'Customer profile not found.');
      }
      setCustomer(userData);
      setNewLimit(userData.credit_limit || 2500);

      // 2. Fetch customer orders
      const { data: ordersData } = await supabase
        .from('orders')
        .select('*')
        .eq('user_id', customerId)
        .order('created_at', { ascending: false });
      setOrders(ordersData || []);

      // 3. Fetch collection requests
      const { data: reqData } = await supabase
        .from('cash_collection_requests')
        .select('*')
        .eq('user_id', customerId)
        .order('created_at', { ascending: false });
      setCollectionRequests(reqData || []);
    } catch (err: any) {
      console.error('Failed to load customer details:', err);
      setError(err.message || 'Error loading customer data.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadCustomerData();
  }, [customerId]);

  const handleUpdateCreditLimit = async () => {
    if (!customer) return;
    setIsUpdatingLimit(true);
    try {
      const outstanding = customer.outstanding_balance || 0;
      const newAvail = newLimit - outstanding;

      const { error: updErr } = await supabase
        .from('users')
        .update({
          credit_limit: newLimit,
          credit_available: newAvail,
        })
        .eq('id', customer.id);

      if (updErr) throw updErr;

      setCustomer(prev => prev ? { ...prev, credit_limit: newLimit, credit_available: newAvail } : null);
      setShowLimitModal(false);
      alert('Credit limit updated successfully!');
    } catch (err: any) {
      alert('Failed to update credit limit: ' + err.message);
    } finally {
      setIsUpdatingLimit(false);
    }
  };

  const handleToggleHold = async () => {
    if (!customer) return;
    const nextStatus = customer.status === 'suspended' ? 'active' : 'suspended';
    try {
      const { error: updErr } = await supabase
        .from('users')
        .update({ status: nextStatus })
        .eq('id', customer.id);

      if (updErr) throw updErr;
      setCustomer(prev => prev ? { ...prev, status: nextStatus } : null);
      alert(`Customer account status updated to ${nextStatus}.`);
    } catch (err: any) {
      alert('Failed to update status: ' + err.message);
    }
  };

  const handleRecordPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!customer || isSubmittingPay) return;
    if (payAmount <= 0) {
      alert('Please enter a valid payment amount.');
      return;
    }

    setIsSubmittingPay(true);
    try {
      const newOutstanding = Math.max(0, (customer.outstanding_balance || 0) - payAmount);
      const newUsed = Math.max(0, (customer.credit_used || 0) - payAmount);
      const newAvailable = Math.max(0, (customer.credit_limit || 2500) - newOutstanding);

      const desc = payType === 'cash' 
        ? `Cash Collection - ${payRemarks || 'Received by Admin'}`
        : `Online Repayment - UTR: ${payUtr || 'N/A'}`;

      const newEntry = {
        date: new Date().toISOString(),
        description: desc,
        debit: 0,
        credit: payAmount,
        balance: newOutstanding,
        reference: `col-${Date.now()}`
      };

      const updatedLedger = [...(customer.ledger || []), newEntry];

      const { error: updErr } = await supabase
        .from('users')
        .update({
          outstanding_balance: newOutstanding,
          credit_used: newUsed,
          credit_available: newAvailable,
          last_payment_date: new Date().toISOString(),
          ledger: updatedLedger
        })
        .eq('id', customer.id);

      if (updErr) throw updErr;

      setShowPaymentModal(false);
      setPayAmount(0);
      setPayRemarks('');
      setPayUtr('');
      alert('Payment recorded and ledger updated successfully!');
      loadCustomerData();
    } catch (err: any) {
      alert('Failed to record payment: ' + err.message);
    } finally {
      setIsSubmittingPay(false);
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-[#050505] text-white flex items-center justify-center p-6">
        <div className="text-center flex flex-col items-center gap-3">
          <span className="text-3xl animate-spin">⏳</span>
          <p className="text-sm font-bold text-gray-400">Loading Customer Profile & Ledger...</p>
        </div>
      </div>
    );
  }

  if (error || !customer) {
    return (
      <div className="min-h-screen bg-[#050505] text-white flex items-center justify-center p-6">
        <div className="max-w-md w-full bg-[#111] border border-white/10 rounded-2xl p-6 text-center">
          <span className="text-3xl block mb-2">⚠️</span>
          <h2 className="text-lg font-black text-white mb-2">Customer Not Found</h2>
          <p className="text-xs text-gray-400 mb-6">{error || 'Could not locate customer with this ID.'}</p>
          <Link 
            href="/admin?tab=customers" 
            className="inline-block px-5 py-2.5 bg-[#D4AF37] text-black font-black text-xs uppercase tracking-wider rounded-xl hover:bg-[#c49f2f]"
          >
            ← Back to Customer Directory
          </Link>
        </div>
      </div>
    );
  }

  const totalPurchases = orders.reduce((sum, o) => sum + (o.total || 0), 0);
  const ledgerEntries = customer.ledger || [];
  const totalCollections = ledgerEntries.reduce((sum, e) => sum + (Number(e.credit) || 0), 0);

  return (
    <div className="min-h-screen bg-[#050505] text-white font-sans pb-16">
      {/* Top Header Bar */}
      <header className="sticky top-0 z-40 bg-[#111111]/95 backdrop-blur-md border-b border-white/10 px-3 sm:px-8 py-3 flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <button 
            onClick={() => router.push('/admin?tab=customers')}
            className="flex items-center gap-1.5 px-3 py-2 min-h-[40px] bg-white/5 hover:bg-white/10 border border-white/10 text-white text-xs font-bold rounded-lg transition-colors"
          >
            ← Back to Directory
          </button>
          <div className="h-4 w-px bg-white/10 hidden sm:block" />
          <h1 className="text-sm sm:text-base font-black text-white truncate max-w-[200px] sm:max-w-md">
            {customer.business_name || customer.full_name}
          </h1>
          <span className={`text-[10px] font-black uppercase px-2 py-0.5 rounded-full ${
            customer.status === 'active' || customer.status === 'approved'
              ? 'bg-emerald-950 text-emerald-400 border border-emerald-500/30'
              : customer.status === 'suspended'
              ? 'bg-red-950 text-red-400 border border-red-500/30'
              : 'bg-amber-950 text-amber-400 border border-amber-500/30'
          }`}>
            {customer.status || 'Active'}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
          <button
            onClick={() => {
              setWhatsAppType((customer.outstanding_balance || 0) > 0 ? 'balance_statement' : 'account_approval');
              setSelectedCashForWhatsApp(null);
              setWhatsAppModalOpen(true);
            }}
            className="flex-1 sm:flex-initial justify-center px-3 py-2 min-h-[40px] bg-[#25D366] hover:bg-[#20ba59] text-black font-black text-xs uppercase tracking-wider rounded-lg shadow-sm flex items-center gap-1.5 transition-transform active:scale-95"
            title="Send WhatsApp Message (11 Types)"
          >
            <span>💬</span> Send WhatsApp
          </button>
          <button
            onClick={() => {
              setPayAmount(customer.outstanding_balance || 0);
              setShowPaymentModal(true);
            }}
            className="flex-1 sm:flex-initial justify-center px-3 py-2 min-h-[40px] bg-emerald-600 hover:bg-emerald-500 text-white font-black text-xs uppercase tracking-wider rounded-lg shadow-sm"
          >
            💵 Record Collection
          </button>
          <button
            onClick={() => setShowLimitModal(true)}
            className="flex-1 sm:flex-initial justify-center px-3 py-2 min-h-[40px] bg-white/10 hover:bg-white/15 text-white font-bold text-xs rounded-lg border border-white/10"
          >
            ⚙️ Adjust Limit
          </button>
        </div>
      </header>

      <main className="max-w-6xl mx-auto px-4 sm:px-8 py-6 space-y-6">
        {/* Customer Profile Banner */}
        <div className="bg-[#111111] border border-white/10 rounded-2xl p-5 sm:p-6 shadow-xl">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            {/* Col 1: Business Details */}
            <div className="space-y-2">
              <span className="text-[11px] font-extrabold uppercase text-[#D4AF37] tracking-wider">Business Profile</span>
              <h2 className="text-xl font-black text-white">{customer.business_name || 'Individual B2B Partner'}</h2>
              <p className="text-xs text-gray-300">👤 <strong>Contact:</strong> {customer.full_name || customer.name}</p>
              <p className="text-xs text-gray-300">📞 <strong>Phone:</strong> {customer.phone || customer.mobile || 'N/A'}</p>
              <p className="text-xs text-gray-300">✉️ <strong>Email:</strong> {customer.email}</p>
              <p className="text-[11px] text-gray-400">📅 <strong>Registered:</strong> {formatIST(customer.created_at)}</p>
            </div>

            {/* Col 2: Address & Legal */}
            <div className="space-y-2">
              <span className="text-[11px] font-extrabold uppercase text-[#D4AF37] tracking-wider">Address & Licences</span>
              <p className="text-xs text-gray-300">
                📍 <strong>Shop Address:</strong><br/>
                <span className="text-gray-400">{customer.shop_address || 'No registered shop address'}</span>
              </p>
              {customer.pincode && (
                <p className="text-xs text-gray-300">📮 <strong>PIN Code:</strong> {customer.pincode}</p>
              )}
              <div className="pt-1 text-[11px] text-gray-400 flex flex-wrap gap-x-4">
                <span>GST: <strong className="text-gray-200">{customer.gst_number || 'N/A'}</strong></span>
                <span>FSSAI: <strong className="text-gray-200">{customer.fssai_license || 'N/A'}</strong></span>
              </div>
            </div>

            {/* Col 3: Actions */}
            <div className="flex flex-col justify-between space-y-3 bg-black/30 border border-white/5 p-4 rounded-xl">
              <div>
                <span className="text-[11px] font-extrabold uppercase text-gray-400">Quick Actions</span>
                <p className="text-xs text-gray-400 mt-1">Manage wholesale access & account standing</p>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  onClick={handleToggleHold}
                  className={`px-3 py-1.5 text-xs font-bold rounded-lg border transition-all ${
                    customer.status === 'suspended'
                      ? 'bg-emerald-950 text-emerald-300 border-emerald-500/30 hover:bg-emerald-900'
                      : 'bg-red-950/60 text-red-300 border-red-500/30 hover:bg-red-900'
                  }`}
                >
                  {customer.status === 'suspended' ? '✓ Unhold Account' : '✋ Put On Hold'}
                </button>
                <button
                  onClick={() => {
                    setWhatsAppType('balance_statement');
                    setSelectedCashForWhatsApp(null);
                    setWhatsAppModalOpen(true);
                  }}
                  disabled={(customer.outstanding_balance || 0) <= 0}
                  className="px-3 py-2 min-h-[40px] bg-white/5 hover:bg-white/10 text-white text-xs font-bold rounded-lg border border-white/10 disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  🔔 Remind Dues
                </button>
              </div>
            </div>
          </div>
        </div>

        {/* Financial KPI Summary Cards */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
          <div className="bg-[#111111] border border-white/10 p-3.5 rounded-xl">
            <span className="text-[10px] font-bold text-gray-400 uppercase tracking-wider block">Credit Limit</span>
            <strong className="text-base sm:text-lg text-white font-black mt-0.5 block">
              ₹{(customer.credit_limit || 0).toLocaleString('en-IN')}
            </strong>
          </div>
          <div className="bg-[#111111] border border-white/10 p-3.5 rounded-xl">
            <span className="text-[10px] font-bold text-gray-400 uppercase tracking-wider block">Outstanding Due</span>
            <strong className={`text-base sm:text-lg font-black mt-0.5 block ${
              (customer.outstanding_balance || 0) > 0 ? 'text-red-400' : 'text-gray-300'
            }`}>
              ₹{(customer.outstanding_balance || 0).toLocaleString('en-IN')}
            </strong>
          </div>
          <div className="bg-[#111111] border border-white/10 p-3.5 rounded-xl">
            <span className="text-[10px] font-bold text-gray-400 uppercase tracking-wider block">Available Credit</span>
            <strong className="text-base sm:text-lg text-emerald-400 font-black mt-0.5 block">
              ₹{(customer.credit_available || 0).toLocaleString('en-IN')}
            </strong>
          </div>
          <div className="bg-[#111111] border border-white/10 p-3.5 rounded-xl">
            <span className="text-[10px] font-bold text-gray-400 uppercase tracking-wider block">Credit Used</span>
            <strong className="text-base sm:text-lg text-amber-400 font-black mt-0.5 block">
              ₹{(customer.credit_used || 0).toLocaleString('en-IN')}
            </strong>
          </div>
          <div className="bg-[#111111] border border-white/10 p-3.5 rounded-xl">
            <span className="text-[10px] font-bold text-gray-400 uppercase tracking-wider block">Total Purchases</span>
            <strong className="text-base sm:text-lg text-white font-black mt-0.5 block">
              ₹{totalPurchases.toLocaleString('en-IN')}
            </strong>
            <span className="text-[10px] text-gray-500">{orders.length} orders</span>
          </div>
          <div className="bg-[#111111] border border-white/10 p-3.5 rounded-xl">
            <span className="text-[10px] font-bold text-gray-400 uppercase tracking-wider block">Total Collections</span>
            <strong className="text-base sm:text-lg text-emerald-300 font-black mt-0.5 block">
              ₹{totalCollections.toLocaleString('en-IN')}
            </strong>
            <span className="text-[10px] text-gray-500">{ledgerEntries.length} entries</span>
          </div>
        </div>

        {/* Tab Navigation Navigation Bar */}
        <div className="flex border-b border-white/10 gap-2 overflow-x-auto no-scrollbar">
          <button
            onClick={() => setActiveTab('overview')}
            className={`px-4 py-3 font-black text-xs uppercase tracking-wider border-b-2 transition-all whitespace-nowrap ${
              activeTab === 'overview'
                ? 'border-[#D4AF37] text-[#D4AF37] bg-white/5'
                : 'border-transparent text-gray-400 hover:text-white'
            }`}
          >
            📋 Overview & Summary
          </button>
          <button
            onClick={() => setActiveTab('orders')}
            className={`px-4 py-3 font-black text-xs uppercase tracking-wider border-b-2 transition-all whitespace-nowrap ${
              activeTab === 'orders'
                ? 'border-[#D4AF37] text-[#D4AF37] bg-white/5'
                : 'border-transparent text-gray-400 hover:text-white'
            }`}
          >
            📦 Orders History ({orders.length})
          </button>
          <button
            onClick={() => setActiveTab('ledger')}
            className={`px-4 py-3 font-black text-xs uppercase tracking-wider border-b-2 transition-all whitespace-nowrap ${
              activeTab === 'ledger'
                ? 'border-[#D4AF37] text-[#D4AF37] bg-white/5'
                : 'border-transparent text-gray-400 hover:text-white'
            }`}
          >
            📊 Accounting Ledger ({ledgerEntries.length})
          </button>
          <button
            onClick={() => setActiveTab('collection')}
            className={`px-4 py-3 font-black text-xs uppercase tracking-wider border-b-2 transition-all whitespace-nowrap ${
              activeTab === 'collection'
                ? 'border-[#D4AF37] text-[#D4AF37] bg-white/5'
                : 'border-transparent text-gray-400 hover:text-white'
            }`}
          >
            💵 Cash Collection Requests ({collectionRequests.length})
          </button>
        </div>

        {/* Tab 1: Overview */}
        {activeTab === 'overview' && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <div className="bg-[#111111] border border-white/10 rounded-2xl p-5 space-y-4">
              <h3 className="text-sm font-black text-white uppercase tracking-wider border-b border-white/10 pb-2">
                Credit Standing & Terms
              </h3>
              <div className="space-y-2 text-xs">
                <div className="flex justify-between py-1 border-b border-white/5">
                  <span className="text-gray-400">Approved Credit Limit:</span>
                  <strong className="text-white">₹{(customer.credit_limit || 0).toLocaleString('en-IN')}</strong>
                </div>
                <div className="flex justify-between py-1 border-b border-white/5">
                  <span className="text-gray-400">Current Outstanding Balance:</span>
                  <strong className="text-red-400">₹{(customer.outstanding_balance || 0).toLocaleString('en-IN')}</strong>
                </div>
                <div className="flex justify-between py-1 border-b border-white/5">
                  <span className="text-gray-400">Credit Available for New Orders:</span>
                  <strong className="text-emerald-400">₹{(customer.credit_available || 0).toLocaleString('en-IN')}</strong>
                </div>
                <div className="flex justify-between py-1 border-b border-white/5">
                  <span className="text-gray-400">Payment Due Date:</span>
                  <span className="text-gray-200">{customer.payment_due_date ? formatIST(customer.payment_due_date) : 'Net 7 Days'}</span>
                </div>
                <div className="flex justify-between py-1 border-b border-white/5">
                  <span className="text-gray-400">Last Payment Recorded:</span>
                  <span className="text-gray-200">{customer.last_payment_date ? formatIST(customer.last_payment_date) : 'No payments yet'}</span>
                </div>
              </div>
            </div>

            <div className="bg-[#111111] border border-white/10 rounded-2xl p-5 space-y-4">
              <h3 className="text-sm font-black text-white uppercase tracking-wider border-b border-white/10 pb-2">
                Recent Activity Highlights
              </h3>
              <div className="space-y-3 text-xs">
                {orders.length > 0 ? (
                  <div className="bg-black/40 p-3 rounded-xl border border-white/5">
                    <span className="text-gray-400 block text-[11px]">Latest Order:</span>
                    <strong className="text-white text-sm">#{orders[0].id}</strong>
                    <div className="flex justify-between text-gray-400 mt-1">
                      <span>Total: ₹{orders[0].total}</span>
                      <span>{formatIST(orders[0].created_at)}</span>
                    </div>
                  </div>
                ) : (
                  <p className="text-gray-500">No orders placed yet.</p>
                )}

                {collectionRequests.length > 0 && (
                  <div className="bg-black/40 p-3 rounded-xl border border-white/5">
                    <span className="text-gray-400 block text-[11px]">Latest Cash Collection Request:</span>
                    <strong className="text-[#D4AF37] text-sm">#{collectionRequests[0].id}</strong>
                    <div className="flex justify-between text-gray-400 mt-1">
                      <span>Amount: ₹{collectionRequests[0].amount}</span>
                      <span className="capitalize">{collectionRequests[0].status}</span>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {/* Tab 2: Orders */}
        {activeTab === 'orders' && (
          <div className="bg-[#111111] border border-white/10 rounded-2xl overflow-hidden shadow-xl">
            <div className="p-4 border-b border-white/10 flex justify-between items-center">
              <h3 className="text-sm font-black text-white uppercase tracking-wider">
                Wholesale Orders ({orders.length})
              </h3>
              <span className="text-xs text-gray-400">Sorted: Newest First</span>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-black/50 text-gray-400 uppercase text-[10px] tracking-wider border-b border-white/10">
                  <tr>
                    <th className="p-3.5">Order ID</th>
                    <th className="p-3.5">Date & Time (IST)</th>
                    <th className="p-3.5">Items</th>
                    <th className="p-3.5">Total</th>
                    <th className="p-3.5">Payment</th>
                    <th className="p-3.5">Delivery Status</th>
                    <th className="p-3.5 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/5">
                  {orders.map(order => (
                    <tr key={order.id} className="hover:bg-white/[0.02] transition-colors">
                      <td className="p-3.5 font-bold text-white">#{order.id}</td>
                      <td className="p-3.5 text-gray-300">{formatIST(order.created_at)}</td>
                      <td className="p-3.5 text-gray-400 max-w-[200px] truncate">
                        {order.items?.map(i => `${i.name} (x${i.quantity})`).join(', ') || 'Wholesale cuts'}
                      </td>
                      <td className="p-3.5 font-black text-white">₹{order.total}</td>
                      <td className="p-3.5">
                        <span className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                          order.payment_status === 'Paid' ? 'bg-emerald-950 text-emerald-400 border border-emerald-500/20' : 'bg-amber-950 text-amber-400 border border-amber-500/20'
                        }`}>
                          {order.payment_method} ({order.payment_status || 'Pending'})
                        </span>
                      </td>
                      <td className="p-3.5">
                        <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-white/5 border border-white/10 text-gray-300">
                          {order.status}
                        </span>
                      </td>
                      <td className="p-3.5 text-right">
                        <Link 
                          href={`/invoice/${order.id}`} 
                          target="_blank"
                          className="px-2.5 py-1 bg-white/5 hover:bg-white/10 text-gray-200 border border-white/10 rounded font-bold text-[11px]"
                        >
                          Invoice 📄
                        </Link>
                      </td>
                    </tr>
                  ))}
                  {orders.length === 0 && (
                    <tr>
                      <td colSpan={7} className="p-8 text-center text-gray-500">
                        No orders placed by this customer yet.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* Tab 3: Ledger */}
        {activeTab === 'ledger' && (
          <div className="bg-[#111111] border border-white/10 rounded-2xl overflow-hidden shadow-xl">
            <div className="p-4 border-b border-white/10 flex justify-between items-center">
              <div>
                <h3 className="text-sm font-black text-white uppercase tracking-wider">
                  Chronological Accounting Ledger
                </h3>
                <p className="text-[11px] text-gray-400 mt-0.5">Authoritative audit trail of wholesale debits & payments</p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  onClick={() => {
                    setWhatsAppType('balance_statement');
                    setSelectedCashForWhatsApp(null);
                    setWhatsAppModalOpen(true);
                  }}
                  className="px-3 py-1.5 bg-[#25D366] hover:bg-[#20ba59] text-black font-bold text-xs rounded-lg flex items-center gap-1.5"
                >
                  <span>💬</span> Send Statement
                </button>
                <button
                  onClick={() => {
                    setPayAmount(customer.outstanding_balance || 0);
                    setShowPaymentModal(true);
                  }}
                  className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs rounded-lg"
                >
                  + Record Entry
                </button>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-black/50 text-gray-400 uppercase text-[10px] tracking-wider border-b border-white/10">
                  <tr>
                    <th className="p-3.5">Date & Time (IST)</th>
                    <th className="p-3.5">Description</th>
                    <th className="p-3.5">Reference</th>
                    <th className="p-3.5 text-right text-red-400">Debit (₹)</th>
                    <th className="p-3.5 text-right text-emerald-400">Credit (₹)</th>
                    <th className="p-3.5 text-right">Running Balance (₹)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/5">
                  {ledgerEntries.slice().reverse().map((entry: any, idx: number) => (
                    <tr key={idx} className="hover:bg-white/[0.02] transition-colors">
                      <td className="p-3.5 text-gray-300 font-mono text-[11px]">{formatIST(entry.date)}</td>
                      <td className="p-3.5 font-medium text-white">{entry.description}</td>
                      <td className="p-3.5 text-gray-400 font-mono text-[11px]">{entry.reference || '—'}</td>
                      <td className="p-3.5 text-right font-bold text-red-400">
                        {entry.debit > 0 ? `₹${entry.debit}` : '—'}
                      </td>
                      <td className="p-3.5 text-right font-bold text-emerald-400">
                        {entry.credit > 0 ? `₹${entry.credit}` : '—'}
                      </td>
                      <td className="p-3.5 text-right font-black text-white">
                        ₹{(entry.balance !== undefined ? entry.balance : 0).toLocaleString('en-IN')}
                      </td>
                    </tr>
                  ))}
                  {ledgerEntries.length === 0 && (
                    <tr>
                      <td colSpan={6} className="p-8 text-center text-gray-500">
                        No transactions recorded in ledger for this customer.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* Tab 4: Cash Collection */}
        {activeTab === 'collection' && (
          <div className="bg-[#111111] border border-white/10 rounded-2xl overflow-hidden shadow-xl">
            <div className="p-4 border-b border-white/10 flex justify-between items-center">
              <div>
                <h3 className="text-sm font-black text-white uppercase tracking-wider">
                  Cash Collection Pickup Requests ({collectionRequests.length})
                </h3>
                <p className="text-[11px] text-gray-400 mt-0.5">Physical cash pickup requests requested by this customer</p>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-black/50 text-gray-400 uppercase text-[10px] tracking-wider border-b border-white/10">
                  <tr>
                    <th className="p-3.5">Request ID</th>
                    <th className="p-3.5">Requested Date (IST)</th>
                    <th className="p-3.5">Preferred Pickup Date</th>
                    <th className="p-3.5">Amount</th>
                    <th className="p-3.5">Remarks / Notes</th>
                    <th className="p-3.5">Status</th>
                    <th className="p-3.5 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/5">
                  {collectionRequests.map(req => (
                    <tr key={req.id} className="hover:bg-white/[0.02] transition-colors">
                      <td className="p-3.5 font-bold text-white">#{req.id}</td>
                      <td className="p-3.5 text-gray-300 font-mono text-[11px]">{formatIST(req.created_at)}</td>
                      <td className="p-3.5 text-gray-200">{req.preferred_date || '—'}</td>
                      <td className="p-3.5 font-black text-white">₹{req.amount}</td>
                      <td className="p-3.5 text-gray-400 max-w-[200px] truncate">{req.remarks || '—'}</td>
                      <td className="p-3.5">
                        <span className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                          req.status === 'Processed' || req.status === 'Completed'
                            ? 'bg-emerald-950 text-emerald-400 border border-emerald-500/20'
                            : 'bg-amber-950 text-amber-400 border border-amber-500/20'
                        }`}>
                          {req.status}
                        </span>
                      </td>
                      <td className="p-3.5 text-right">
                        <div className="flex items-center justify-end gap-1.5">
                          <button
                            onClick={() => {
                              setSelectedCashForWhatsApp(req);
                              setWhatsAppType('cash_collection');
                              setWhatsAppModalOpen(true);
                            }}
                            className="px-2 py-1 bg-[#25D366] hover:bg-[#20ba59] text-black rounded font-bold text-[11px]"
                            title="Send WhatsApp update on this collection"
                          >
                            💬 Update
                          </button>
                          {req.status === 'Pending' ? (
                            <button
                              onClick={() => {
                                setPayAmount(req.amount);
                                setPayRemarks(`Settlement for Request #${req.id}`);
                                setShowPaymentModal(true);
                              }}
                              className="px-2.5 py-1 bg-emerald-600 hover:bg-emerald-500 text-white rounded font-bold text-[11px]"
                            >
                              Collect & Settle 💵
                            </button>
                          ) : (
                            <span className="text-gray-500 text-[11px]">Completed ✓</span>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                  {collectionRequests.length === 0 && (
                    <tr>
                      <td colSpan={7} className="p-8 text-center text-gray-500">
                        No cash collection requests submitted by this customer.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </main>

      {/* Modal: Adjust Credit Limit */}
      {showLimitModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm">
          <div className="bg-[#111] border border-white/10 p-6 rounded-2xl w-full max-w-sm space-y-4">
            <div className="flex justify-between items-center pb-2 border-b border-white/10">
              <h3 className="font-black text-white text-sm">Adjust B2B Credit Limit</h3>
              <button onClick={() => setShowLimitModal(false)} className="text-gray-400 hover:text-white">✕</button>
            </div>
            <div>
              <label className="block text-xs font-bold text-gray-400 uppercase tracking-wider mb-1">
                New Approved Limit (₹)
              </label>
              <input
                type="number"
                min={0}
                step={5000}
                value={newLimit}
                onChange={e => setNewLimit(Number(e.target.value))}
                className="w-full px-4 py-2.5 bg-black/50 border border-white/15 rounded-xl text-white font-bold"
              />
              <span className="text-[11px] text-gray-500 mt-1 block">
                Current outstanding: ₹{(customer.outstanding_balance || 0).toLocaleString('en-IN')}
              </span>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowLimitModal(false)}
                className="px-4 py-2 bg-white/5 hover:bg-white/10 text-gray-300 text-xs font-bold rounded-xl"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isUpdatingLimit}
                onClick={handleUpdateCreditLimit}
                className="px-4 py-2 bg-[#D4AF37] hover:bg-[#c49f2f] text-black text-xs font-black uppercase rounded-xl disabled:opacity-50"
              >
                {isUpdatingLimit ? 'Saving...' : 'Save Limit'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Record Collection Payment */}
      {showPaymentModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm">
          <div className="bg-[#111] border border-white/10 p-6 rounded-2xl w-full max-w-md space-y-4">
            <div className="flex justify-between items-center pb-2 border-b border-white/10">
              <h3 className="font-black text-white text-sm">Record Payment / Cash Collection</h3>
              <button onClick={() => setShowPaymentModal(false)} className="text-gray-400 hover:text-white">✕</button>
            </div>

            <form onSubmit={handleRecordPayment} className="space-y-3.5">
              <div>
                <label className="block text-xs font-bold text-gray-400 uppercase tracking-wider mb-1">
                  Payment Mode
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setPayType('cash')}
                    className={`py-2 text-xs font-black uppercase rounded-xl border ${
                      payType === 'cash' ? 'bg-[#D4AF37] text-black border-[#D4AF37]' : 'bg-black/50 text-gray-400 border-white/10'
                    }`}
                  >
                    💵 Physical Cash
                  </button>
                  <button
                    type="button"
                    onClick={() => setPayType('online')}
                    className={`py-2 text-xs font-black uppercase rounded-xl border ${
                      payType === 'online' ? 'bg-[#D4AF37] text-black border-[#D4AF37]' : 'bg-black/50 text-gray-400 border-white/10'
                    }`}
                  >
                    🏦 Online (UPI / Bank)
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-gray-400 uppercase tracking-wider mb-1">
                  Amount Received (₹)
                </label>
                <input
                  type="number"
                  required
                  min={1}
                  value={payAmount || ''}
                  onChange={e => setPayAmount(Number(e.target.value))}
                  className="w-full px-4 py-2.5 bg-black/50 border border-white/15 rounded-xl text-white font-bold"
                />
              </div>

              {payType === 'online' && (
                <div>
                  <label className="block text-xs font-bold text-gray-400 uppercase tracking-wider mb-1">
                    UTR / Transaction Reference
                  </label>
                  <input
                    type="text"
                    required
                    value={payUtr}
                    onChange={e => setPayUtr(e.target.value)}
                    placeholder="e.g. 432198765432"
                    className="w-full px-4 py-2.5 bg-black/50 border border-white/15 rounded-xl text-white"
                  />
                </div>
              )}

              <div>
                <label className="block text-xs font-bold text-gray-400 uppercase tracking-wider mb-1">
                  Remarks / Notes
                </label>
                <textarea
                  value={payRemarks}
                  onChange={e => setPayRemarks(e.target.value)}
                  placeholder="e.g. Collected by counter agent"
                  className="w-full px-4 py-2 bg-black/50 border border-white/15 rounded-xl text-white text-xs min-h-[60px]"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowPaymentModal(false)}
                  className="px-4 py-2 bg-white/5 hover:bg-white/10 text-gray-300 text-xs font-bold rounded-xl"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSubmittingPay}
                  className="px-4 py-2 bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-black uppercase rounded-xl disabled:opacity-50"
                >
                  {isSubmittingPay ? 'Recording...' : 'Confirm & Update Ledger'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Unified WhatsApp Dialog */}
      <WhatsAppMessageDialog
        isOpen={whatsAppModalOpen}
        onClose={() => {
          setWhatsAppModalOpen(false);
          setSelectedCashForWhatsApp(null);
        }}
        customer={customer ? {
          id: customer.id,
          full_name: customer.full_name || customer.name,
          business_name: customer.business_name,
          phone: customer.phone || customer.mobile,
          email: customer.email,
          status: customer.status,
          credit_limit: customer.credit_limit || 2500,
          credit_used: customer.credit_used,
          credit_available: customer.credit_available,
          outstanding_balance: customer.outstanding_balance || 0,
          payment_due_date: customer.payment_due_date,
          last_payment_date: customer.last_payment_date,
          last_payment_amount: ledgerEntries.filter((e: any) => Number(e.credit) > 0).slice().reverse()[0]?.credit,
          ledger: customer.ledger,
          order_count: orders.length,
          total_spend: totalPurchases,
          whatsapp_account_consent: (customer as any).whatsapp_account_consent,
          whatsapp_credit_consent: (customer as any).whatsapp_credit_consent,
          whatsapp_promo_consent: (customer as any).whatsapp_promo_consent,
          whatsapp_marketing_consent: (customer as any).whatsapp_marketing_consent,
          cash_collection_request: selectedCashForWhatsApp ? {
            id: selectedCashForWhatsApp.id,
            amount: selectedCashForWhatsApp.amount,
            status: selectedCashForWhatsApp.status,
            preferred_date: selectedCashForWhatsApp.preferred_date,
            remarks: selectedCashForWhatsApp.remarks,
          } : (collectionRequests[0] ? {
            id: collectionRequests[0].id,
            amount: collectionRequests[0].amount,
            status: collectionRequests[0].status,
            preferred_date: collectionRequests[0].preferred_date,
            remarks: collectionRequests[0].remarks,
          } : undefined),
        } : null}
        initialMessageType={whatsAppType}
      />
    </div>
  );
}
