"use client";

import React, { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';

interface OrderItem {
  name: string;
  quantity: number;
  price: number;
}

interface Order {
  id: string;
  customer_name: string;
  customer_phone: string;
  delivery_address: string;
  subtotal: number;
  discount: number;
  delivery_fee: number;
  total: number;
  payment_method: string;
  payment_status: string;
  status: string;
  delivery_status?: string;
  delivery_partner_id?: string;
  delivery_partner_name?: string;
  delivery_otp?: string;
  items: OrderItem[];
  created_at: string;
}

export default function DeliveryDashboard() {
  const [partner, setPartner] = useState<any>(null);
  const [orders, setOrders] = useState<Order[]>([]);
  const [activeTab, setActiveTab] = useState<'active' | 'completed' | 'earnings' | 'profile'>('active');
  const [loading, setLoading] = useState(true);
  const [isSubmittingStatus, setIsSubmittingStatus] = useState(false);

  // OTP Modal State
  const [verifyingOrder, setVerifyingOrder] = useState<Order | null>(null);
  const [enteredOtp, setEnteredOtp] = useState('');
  const [otpError, setOtpError] = useState('');

  // Notification Log State
  const [notificationLog, setNotificationLog] = useState<string[]>([]);

  const supabase = createClient();
  const router = useRouter();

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

  const getISTDate = (isoStr?: string) => {
    if (!isoStr) return '';
    try {
      return new Date(isoStr).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata' });
    } catch {
      return '';
    }
  };

  const todayIST = new Date().toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata' });

  // Load Data
  const loadDashboardData = async () => {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) {
      router.push('/delivery/login');
      return;
    }
    setPartner(user);

    const { data: ordersData, error } = await supabase
      .from('orders')
      .select('*')
      .order('created_at', { ascending: false });

    if (!error && ordersData) {
      const assigned = ordersData.filter((o: Order) => o.delivery_partner_id === user.id);
      setOrders(assigned);
    }
    setLoading(false);
  };

  useEffect(() => {
    loadDashboardData();
  }, []);

  const handleLogout = async () => {
    await supabase.auth.signOut();
    router.push('/delivery/login');
  };

  const triggerNotification = (message: string) => {
    console.log(`[DELIVERY NOTIFICATION]: ${message}`);
    setNotificationLog(prev => [message, ...prev.slice(0, 4)]);
  };

  const partnerName = partner?.user_metadata?.full_name || partner?.email?.split('@')[0] || 'Partner';

  // Workflow Action Handlers
  const handleUpdateDeliveryStatus = async (orderId: string, nextStatus: string) => {
    if (isSubmittingStatus) return;
    setIsSubmittingStatus(true);

    try {
      const targetOrder = orders.find(o => o.id === orderId);
      if (!targetOrder) return;

      let updatePayload: Partial<Order> = { delivery_status: nextStatus };
      let orderStatus = targetOrder.status;

      if (nextStatus === 'accepted') {
        triggerNotification(`Order #${orderId} accepted by ${partnerName}. Customer notified.`);
      } else if (nextStatus === 'picked_up') {
        triggerNotification(`Order #${orderId} picked up by ${partnerName}. Dispatch en route.`);
      } else if (nextStatus === 'out_for_delivery') {
        orderStatus = 'Out for Delivery';
        triggerNotification(`Order #${orderId} is Out for Delivery! Live tracking enabled.`);
      } else if (nextStatus === 'delivered') {
        orderStatus = 'Delivered';
        updatePayload.payment_status = 'Paid';
        triggerNotification(`Order #${orderId} delivered successfully! Earning credited.`);
        try {
          fetch('/api/loyalty/award-order', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ orderId, action: 'award' }),
          }).catch(err => console.warn('Loyalty award notify skipped:', err));
        } catch (lErr) {
          console.warn('Loyalty trigger skipped:', lErr);
        }
      } else if (nextStatus === 'failed_delivery') {
        orderStatus = 'Processing';
        triggerNotification(`Delivery attempt failed for #${orderId}. Re-routed to Turbhe hub.`);
      } else if (nextStatus === 'rejected') {
        updatePayload = {
          delivery_partner_id: '',
          delivery_partner_name: '',
          delivery_status: '',
        };
        triggerNotification(`Order #${orderId} declined by ${partnerName}. Re-queued.`);
      }

      updatePayload.status = orderStatus;

      await supabase.from('orders').update(updatePayload).eq('id', orderId);
      await loadDashboardData();
    } catch (err: any) {
      alert('Failed to update delivery status: ' + err.message);
    } finally {
      setIsSubmittingStatus(false);
    }
  };

  // OTP Verification Submit
  const handleVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!verifyingOrder || isSubmittingStatus) return;

    setIsSubmittingStatus(true);
    setOtpError('');

    try {
      const partnerId = partner?.id || null;
      const res = await fetch('/api/delivery/verify-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          orderId: verifyingOrder.id,
          enteredOtp: enteredOtp.trim(),
          partnerId,
        }),
      });

      const json = await res.json();
      if (!res.ok || json.error) {
        setOtpError(json.error || 'Verification failed. Please check the code.');
        setIsSubmittingStatus(false);
        return;
      }

      triggerNotification(`Order #${verifyingOrder.id} verified and delivered successfully!`);
      setVerifyingOrder(null);
      setEnteredOtp('');
      setOtpError('');
      await loadDashboardData();
    } catch (err: any) {
      setOtpError('Network error verifying OTP: ' + err.message);
    } finally {
      setIsSubmittingStatus(false);
    }
  };

  // Financial Metrics Calculation strictly by IST calendar date
  const activeOrders = orders.filter(o => o.status !== 'Delivered' && o.status !== 'Cancelled');
  const completedOrders = orders.filter(o => o.status === 'Delivered');

  const assignedToday = orders.filter(o => getISTDate(o.created_at) === todayIST);
  const deliveredToday = completedOrders.filter(o => getISTDate(o.created_at) === todayIST);

  // COD Cash Calculations (Exclude Prepaid and B2B Credit)
  const isCodOrder = (o: Order) => {
    const m = (o.payment_method || '').toLowerCase();
    return m.includes('cod') || m.includes('cash on delivery');
  };

  const todayCodCollected = deliveredToday
    .filter(isCodOrder)
    .reduce((sum, o) => sum + (o.total || 0), 0);

  const pendingCashHandover = completedOrders
    .filter(o => isCodOrder(o) && o.payment_status !== 'Paid')
    .reduce((sum, o) => sum + (o.total || 0), 0);

  // Earnings: ₹50 per delivered order
  const PER_ORDER_INCENTIVE = 50;
  const todayEarnings = deliveredToday.length * PER_ORDER_INCENTIVE;
  const lifetimeDeliveries = completedOrders.length;
  const lifetimeEarnings = lifetimeDeliveries * PER_ORDER_INCENTIVE;

  if (loading) {
    return (
      <div className="min-h-screen bg-[#0B0B0B] text-white flex items-center justify-center p-6">
        <div className="text-center space-y-3">
          <span className="text-3xl animate-spin block">🛵</span>
          <p className="text-xs font-bold text-[#D4AF37] tracking-wider uppercase">Loading Delivery Portal...</p>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#0B0B0B] text-white font-sans max-w-lg mx-auto border-x border-white/10 shadow-2xl pb-20">
      {/* Top App Bar */}
      <header className="bg-[#141414] border-b border-white/10 px-4 py-3.5 sticky top-0 z-40 flex items-center justify-between">
        <div className="flex items-center gap-2.5">
          <div className="w-9 h-9 rounded-xl bg-[#D4AF37]/10 border border-[#D4AF37]/30 flex items-center justify-center text-lg">
            🛵
          </div>
          <div>
            <h1 className="text-sm font-black text-white leading-tight">MeatCity Courier</h1>
            <p className="text-[11px] text-gray-400">
              {partnerName} • <span className="text-emerald-400 font-bold">On Duty</span>
            </p>
          </div>
        </div>

        <button
          onClick={handleLogout}
          className="px-2.5 py-1.5 bg-white/5 hover:bg-white/10 border border-white/10 text-gray-300 text-xs font-bold rounded-lg transition-colors"
        >
          Logout 🚪
        </button>
      </header>

      {/* Navigation Tabs Bar */}
      <nav className="bg-[#141414] border-b border-white/10 grid grid-cols-4 text-center">
        <button
          onClick={() => setActiveTab('active')}
          className={`py-3 text-xs font-black uppercase tracking-wider border-b-2 transition-all ${
            activeTab === 'active'
              ? 'border-[#D4AF37] text-[#D4AF37] bg-white/[0.03]'
              : 'border-transparent text-gray-400 hover:text-white'
          }`}
        >
          📦 Active ({activeOrders.length})
        </button>
        <button
          onClick={() => setActiveTab('completed')}
          className={`py-3 text-xs font-black uppercase tracking-wider border-b-2 transition-all ${
            activeTab === 'completed'
              ? 'border-[#D4AF37] text-[#D4AF37] bg-white/[0.03]'
              : 'border-transparent text-gray-400 hover:text-white'
          }`}
        >
          ✅ Done ({completedOrders.length})
        </button>
        <button
          onClick={() => setActiveTab('earnings')}
          className={`py-3 text-xs font-black uppercase tracking-wider border-b-2 transition-all ${
            activeTab === 'earnings'
              ? 'border-[#D4AF37] text-[#D4AF37] bg-white/[0.03]'
              : 'border-transparent text-gray-400 hover:text-white'
          }`}
        >
          💰 Earnings
        </button>
        <button
          onClick={() => setActiveTab('profile')}
          className={`py-3 text-xs font-black uppercase tracking-wider border-b-2 transition-all ${
            activeTab === 'profile'
              ? 'border-[#D4AF37] text-[#D4AF37] bg-white/[0.03]'
              : 'border-transparent text-gray-400 hover:text-white'
          }`}
        >
          👤 Profile
        </button>
      </nav>

      {/* Notification Toast Bar */}
      {notificationLog.length > 0 && (
        <div className="bg-[#D4AF37]/10 border-b border-[#D4AF37]/20 px-4 py-2 text-xs text-[#D4AF37] flex items-center justify-between">
          <span className="truncate">🔔 {notificationLog[0]}</span>
          <button onClick={() => setNotificationLog([])} className="text-gray-400 hover:text-white ml-2 text-xs">✕</button>
        </div>
      )}

      {/* Today's KPI Metric Cards */}
      <div className="p-4">
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 mb-4">
          <div className="bg-[#141414] border border-white/10 p-3 rounded-xl">
            <span className="text-[10px] font-bold text-gray-400 uppercase tracking-wider block">Assigned Today</span>
            <strong className="text-lg font-black text-white mt-0.5 block">{assignedToday.length}</strong>
            <span className="text-[10px] text-gray-500">{activeOrders.length} active</span>
          </div>

          <div className="bg-[#141414] border border-white/10 p-3 rounded-xl">
            <span className="text-[10px] font-bold text-gray-400 uppercase tracking-wider block">Delivered Today</span>
            <strong className="text-lg font-black text-emerald-400 mt-0.5 block">{deliveredToday.length}</strong>
            <span className="text-[10px] text-gray-500">{lifetimeDeliveries} all-time</span>
          </div>

          <div className="bg-[#141414] border border-white/10 p-3 rounded-xl">
            <span className="text-[10px] font-bold text-gray-400 uppercase tracking-wider block">Today's COD Cash</span>
            <strong className="text-lg font-black text-[#D4AF37] mt-0.5 block">
              ₹{todayCodCollected.toLocaleString('en-IN')}
            </strong>
            <span className="text-[10px] text-gray-500">Collected</span>
          </div>

          <div className="bg-[#141414] border border-white/10 p-3 rounded-xl">
            <span className="text-[10px] font-bold text-gray-400 uppercase tracking-wider block">Today's Earnings</span>
            <strong className="text-lg font-black text-emerald-300 mt-0.5 block">
              ₹{todayEarnings.toLocaleString('en-IN')}
            </strong>
            <span className="text-[10px] text-gray-500">@ ₹50/order</span>
          </div>
        </div>

        {/* Tab 1: Active Deliveries */}
        {activeTab === 'active' && (
          <div className="space-y-3.5">
            <div className="flex justify-between items-center mb-1">
              <h2 className="text-xs font-black uppercase text-gray-400 tracking-wider">
                Active Delivery Queue ({activeOrders.length})
              </h2>
              <button 
                onClick={loadDashboardData}
                className="text-[11px] text-[#D4AF37] hover:underline font-bold"
              >
                🔄 Refresh
              </button>
            </div>

            {activeOrders.length === 0 ? (
              <div className="bg-[#141414] border border-white/10 rounded-2xl p-8 text-center space-y-2">
                <span className="text-4xl block mb-1">📭</span>
                <h3 className="text-sm font-black text-white">No pending deliveries at the moment.</h3>
                <p className="text-xs text-gray-400">
                  {completedOrders.length > 0 
                    ? `You have completed ${completedOrders.length} deliveries. New orders will appear here automatically.`
                    : 'Check back shortly or contact dispatch manager.'}
                </p>
              </div>
            ) : (
              activeOrders.map(order => {
                const isCod = isCodOrder(order);
                const step = order.delivery_status || 'assigned';

                return (
                  <div 
                    key={order.id}
                    className="bg-[#141414] border border-white/10 rounded-2xl p-4 space-y-3 shadow-lg relative overflow-hidden"
                  >
                    {/* Status accent bar */}
                    <div className={`absolute top-0 left-0 right-0 h-1 ${
                      step === 'out_for_delivery' ? 'bg-[#D4AF37]' :
                      step === 'picked_up' ? 'bg-amber-500' :
                      step === 'accepted' ? 'bg-blue-500' :
                      'bg-red-500'
                    }`} />

                    {/* Order Header */}
                    <div className="flex justify-between items-center pt-1">
                      <div>
                        <strong className="text-sm font-black text-white">#{order.id}</strong>
                        <span className="text-[11px] text-gray-400 block font-mono">{formatIST(order.created_at)}</span>
                      </div>
                      <span className={`px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase border ${
                        step === 'out_for_delivery'
                          ? 'bg-[#D4AF37]/20 text-[#D4AF37] border-[#D4AF37]/40'
                          : step === 'picked_up'
                          ? 'bg-amber-950 text-amber-300 border-amber-500/40'
                          : step === 'accepted'
                          ? 'bg-blue-950 text-blue-300 border-blue-500/40'
                          : 'bg-red-950 text-red-300 border-red-500/40'
                      }`}>
                        {step.replace('_', ' ')}
                      </span>
                    </div>

                    {/* Customer & Address Details */}
                    <div className="bg-black/40 border border-white/5 rounded-xl p-3 space-y-1.5 text-xs">
                      <div className="flex justify-between items-center">
                        <span className="font-bold text-white">👤 {order.customer_name}</span>
                        <div className="flex items-center gap-1.5">
                          <a 
                            href={`https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(order.delivery_address || 'Navi Mumbai')}`} 
                            target="_blank" 
                            rel="noopener noreferrer"
                            className="px-2.5 py-1 bg-blue-600 hover:bg-blue-500 text-white font-black text-[11px] rounded-lg flex items-center gap-1 transition-colors shadow-sm"
                          >
                            🗺️ Navigate
                          </a>
                          <a 
                            href={`tel:${order.customer_phone}`} 
                            className="px-2.5 py-1 bg-emerald-600 hover:bg-emerald-500 text-white font-black text-[11px] rounded-lg flex items-center gap-1 transition-colors shadow-sm"
                          >
                            📞 Call
                          </a>
                        </div>
                      </div>
                      <p className="text-gray-300 text-[11px] leading-relaxed">
                        📍 <strong>Delivery Address:</strong><br/>
                        <span className="text-gray-400">{order.delivery_address}</span>
                      </p>
                    </div>

                    {/* Items Summary */}
                    <div className="text-xs text-gray-400 space-y-1 bg-black/20 p-2.5 rounded-xl border border-white/5">
                      <span className="text-[10px] font-bold uppercase text-gray-500 block">Items in Order:</span>
                      {order.items?.map((item, idx) => (
                        <div key={idx} className="flex justify-between text-gray-300">
                          <span>• {item.name} (x{item.quantity})</span>
                          <span>₹{(item.price * item.quantity).toLocaleString('en-IN')}</span>
                        </div>
                      ))}
                    </div>

                    {/* Financial Summary */}
                    <div className="flex justify-between items-center text-xs pt-1 border-t border-white/5">
                      <div>
                        <span className="text-gray-400 text-[11px] block">Payment Mode:</span>
                        <strong className={isCod ? 'text-red-400 font-black' : 'text-emerald-400 font-black'}>
                          {order.payment_method} ({order.payment_status || 'Pending'})
                        </strong>
                      </div>
                      <div className="text-right">
                        <span className="text-gray-400 text-[11px] block">
                          {isCod ? 'Collect Cash:' : 'Order Total:'}
                        </span>
                        <strong className="text-base font-black text-white">
                          ₹{(order.total || 0).toLocaleString('en-IN')}
                        </strong>
                      </div>
                    </div>

                    {/* Action Step Workflow Buttons */}
                    <div className="pt-1">
                      {step === 'assigned' && (
                        <div className="grid grid-cols-2 gap-2">
                          <button
                            disabled={isSubmittingStatus}
                            onClick={() => handleUpdateDeliveryStatus(order.id, 'accepted')}
                            className="py-2.5 bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-black uppercase rounded-xl shadow-md disabled:opacity-50"
                          >
                            ✓ Accept Order
                          </button>
                          <button
                            disabled={isSubmittingStatus}
                            onClick={() => handleUpdateDeliveryStatus(order.id, 'rejected')}
                            className="py-2.5 bg-white/5 hover:bg-white/10 text-red-400 border border-red-500/30 text-xs font-bold uppercase rounded-xl disabled:opacity-50"
                          >
                            Decline
                          </button>
                        </div>
                      )}

                      {step === 'accepted' && (
                        <button
                          disabled={isSubmittingStatus}
                          onClick={() => handleUpdateDeliveryStatus(order.id, 'picked_up')}
                          className="w-full py-2.5 bg-amber-600 hover:bg-amber-500 text-white text-xs font-black uppercase rounded-xl shadow-md disabled:opacity-50"
                        >
                          📦 Confirm Pickup at Turbhe Hub
                        </button>
                      )}

                      {step === 'picked_up' && (
                        <button
                          disabled={isSubmittingStatus}
                          onClick={() => handleUpdateDeliveryStatus(order.id, 'out_for_delivery')}
                          className="w-full py-2.5 bg-[#D4AF37] hover:bg-[#c49f2f] text-black text-xs font-black uppercase rounded-xl shadow-md disabled:opacity-50"
                        >
                          🛵 Start Delivery Route
                        </button>
                      )}

                      {step === 'out_for_delivery' && (
                        <button
                          onClick={() => {
                            setVerifyingOrder(order);
                            setEnteredOtp('');
                            setOtpError('');
                          }}
                          className="w-full py-2.5 bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-black uppercase rounded-xl shadow-md flex items-center justify-center gap-1.5"
                        >
                          🔑 Enter Customer OTP & Complete Delivery
                        </button>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        )}

        {/* Tab 2: Completed Deliveries History */}
        {activeTab === 'completed' && (
          <div className="space-y-3">
            <h2 className="text-xs font-black uppercase text-gray-400 tracking-wider">
              Completed Deliveries History ({completedOrders.length})
            </h2>

            {completedOrders.length === 0 ? (
              <div className="bg-[#141414] border border-white/10 rounded-2xl p-8 text-center text-gray-400 text-xs">
                No completed deliveries yet. Completed orders will appear here with delivery timestamps and COD collection records.
              </div>
            ) : (
              completedOrders.map(order => {
                const isCod = isCodOrder(order);
                return (
                  <div key={order.id} className="bg-[#141414] border border-white/10 rounded-2xl p-4 space-y-2 text-xs">
                    <div className="flex justify-between items-center pb-2 border-b border-white/5">
                      <div>
                        <strong className="text-white text-sm">#{order.id}</strong>
                        <span className="text-[11px] text-gray-400 block font-mono">{formatIST(order.created_at)}</span>
                      </div>
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-emerald-950 text-emerald-300 border border-emerald-500/30 uppercase">
                        Delivered ✓
                      </span>
                    </div>

                    <div className="grid grid-cols-2 gap-2 text-gray-300 text-[11px]">
                      <div>
                        <span className="text-gray-500 block">Customer:</span>
                        <strong>{order.customer_name}</strong>
                      </div>
                      <div>
                        <span className="text-gray-500 block">Payment:</span>
                        <strong className={isCod ? 'text-red-400' : 'text-emerald-400'}>
                          {order.payment_method}
                        </strong>
                      </div>
                      <div>
                        <span className="text-gray-500 block">{isCod ? 'COD Amount:' : 'Order Total:'}</span>
                        <strong className="text-white text-xs">₹{order.total}</strong>
                      </div>
                      <div>
                        <span className="text-gray-500 block">Your Incentive:</span>
                        <strong className="text-emerald-400 text-xs">+₹50</strong>
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        )}

        {/* Tab 3: Earnings & COD Handover */}
        {activeTab === 'earnings' && (
          <div className="space-y-4">
            <div className="bg-[#141414] border border-white/10 rounded-2xl p-5 space-y-3">
              <h2 className="text-xs font-black uppercase text-[#D4AF37] tracking-wider">
                Financial Summary & COD Settlement
              </h2>

              <div className="space-y-2.5 text-xs divide-y divide-white/5">
                <div className="flex justify-between pt-1">
                  <span className="text-gray-400">Deliveries Completed Today:</span>
                  <strong className="text-white">{deliveredToday.length} orders</strong>
                </div>
                <div className="flex justify-between pt-2">
                  <span className="text-gray-400">Today's Earnings (@ ₹50/order):</span>
                  <strong className="text-emerald-400 font-black text-sm">₹{todayEarnings}</strong>
                </div>
                <div className="flex justify-between pt-2">
                  <span className="text-gray-400">Today's Cash COD Collected:</span>
                  <strong className="text-white font-black">₹{todayCodCollected.toLocaleString('en-IN')}</strong>
                </div>
                <div className="flex justify-between pt-2">
                  <span className="text-gray-400">Cash Pending Handover to Branch:</span>
                  <strong className="text-red-400 font-black">₹{pendingCashHandover.toLocaleString('en-IN')}</strong>
                </div>
                <div className="flex justify-between pt-2">
                  <span className="text-gray-400">All-Time Deliveries:</span>
                  <strong className="text-white">{lifetimeDeliveries} orders</strong>
                </div>
                <div className="flex justify-between pt-2">
                  <span className="text-gray-400">All-Time Total Earnings:</span>
                  <strong className="text-emerald-300 font-black text-base">₹{lifetimeEarnings.toLocaleString('en-IN')}</strong>
                </div>
              </div>
            </div>

            <div className="bg-black/40 border border-white/5 rounded-2xl p-4 text-xs text-gray-400 space-y-1.5">
              <h3 className="font-bold text-white text-[11px] uppercase tracking-wider">Cash Settlement Policy</h3>
              <p className="text-[11px] leading-relaxed">
                Physical COD cash collected from customers must be deposited at the Turbhe Hub branch counter by the end of each shift (8:00 PM). Partner delivery earnings are disbursed directly to your registered bank account every Monday.
              </p>
            </div>
          </div>
        )}

        {/* Tab 4: Profile */}
        {activeTab === 'profile' && (
          <div className="space-y-4">
            <div className="bg-[#141414] border border-white/10 rounded-2xl p-5 space-y-3 text-xs">
              <h2 className="text-xs font-black uppercase text-[#D4AF37] tracking-wider border-b border-white/10 pb-2">
                Partner Profile
              </h2>

              <div className="space-y-2 text-gray-300">
                <div className="flex justify-between">
                  <span className="text-gray-500">Full Name:</span>
                  <strong className="text-white">{partnerName}</strong>
                </div>
                <div className="flex justify-between">
                  <span className="text-gray-500">Email:</span>
                  <span className="text-gray-300">{partner?.email}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-gray-500">Partner Role:</span>
                  <span className="text-emerald-400 font-bold">Authorized MeatCity Courier</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-gray-500">Operating Branch:</span>
                  <span className="text-white">Turbhe Central Hub, Navi Mumbai</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-gray-500">Per-Order Earning Rate:</span>
                  <span className="text-emerald-400 font-bold">₹50 / Successful Delivery</span>
                </div>
              </div>
            </div>

            <button
              onClick={handleLogout}
              className="w-full py-3 bg-red-950/60 hover:bg-red-900 border border-red-500/30 text-red-300 text-xs font-black uppercase rounded-xl transition-all"
            >
              Sign Out of Courier Account
            </button>
          </div>
        )}
      </div>

      {/* OTP Delivery Verification Modal */}
      {verifyingOrder && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/85 backdrop-blur-sm">
          <div className="bg-[#141414] border border-white/15 p-6 rounded-2xl w-full max-w-sm space-y-4 shadow-2xl">
            <div className="flex justify-between items-center pb-2 border-b border-white/10">
              <h3 className="font-black text-white text-sm">Verify Delivery OTP</h3>
              <button 
                onClick={() => {
                  setVerifyingOrder(null);
                  setEnteredOtp('');
                  setOtpError('');
                }} 
                className="text-gray-400 hover:text-white"
              >
                ✕
              </button>
            </div>

            <div className="text-xs text-gray-300 space-y-1">
              <p>Order: <strong>#{verifyingOrder.id}</strong></p>
              <p>Customer: <strong>{verifyingOrder.customer_name}</strong></p>
              <p className="text-[11px] text-gray-400">Ask the customer for the 4-digit delivery PIN sent to their phone.</p>
            </div>

            {otpError && (
              <div className="p-2.5 bg-red-950/50 border border-red-500/40 rounded-xl text-red-300 text-xs font-semibold">
                ⚠️ {otpError}
              </div>
            )}

            <form onSubmit={handleVerifyOtp} className="space-y-4">
              <div>
                <label className="block text-xs font-bold text-gray-400 uppercase tracking-wider mb-1">
                  Enter 4-Digit OTP
                </label>
                <input
                  type="text"
                  maxLength={6}
                  required
                  autoFocus
                  value={enteredOtp}
                  onChange={e => setEnteredOtp(e.target.value)}
                  placeholder="e.g. 6482"
                  className="w-full px-4 py-3 bg-black/60 border border-white/15 rounded-xl text-white font-mono text-center text-lg tracking-widest focus:outline-none focus:border-[#D4AF37]"
                />
              </div>

              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => {
                    setVerifyingOrder(null);
                    setEnteredOtp('');
                    setOtpError('');
                  }}
                  className="px-4 py-2 bg-white/5 hover:bg-white/10 text-gray-300 text-xs font-bold rounded-xl"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSubmittingStatus || !enteredOtp.trim()}
                  className="px-4 py-2 bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-black uppercase rounded-xl disabled:opacity-50"
                >
                  {isSubmittingStatus ? 'Verifying...' : 'Complete Delivery ✓'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
