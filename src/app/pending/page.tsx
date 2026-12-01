"use client";

import { useEffect, useState, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';
import Link from 'next/link';
import { buildOnboardingSupportWhatsAppUrl } from '@/lib/config/business';

interface UserProfile {
  id: string;
  email: string;
  full_name?: string;
  business_name?: string;
  phone?: string;
  gst_number?: string;
  fssai_license?: string;
  user_type?: string;
  status?: string;
  whatsapp_account_consent?: boolean;
  whatsapp_credit_consent?: boolean;
  whatsapp_promo_consent?: boolean;
  whatsapp_marketing_consent?: boolean;
}

export default function PendingApproval() {
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [isApproved, setIsApproved] = useState(false);
  const [statusMessage, setStatusMessage] = useState('Checking approval status...');
  const router = useRouter();
  const supabase = createClient();

  const checkStatus = useCallback(async (isManual = false) => {
    if (isManual) setRefreshing(true);
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) {
        setStatusMessage('Not signed in. Please log in.');
        setLoading(false);
        if (isManual) setRefreshing(false);
        return;
      }

      const { data: dbProfile, error } = await supabase
        .from('users')
        .select('*')
        .eq('id', user.id)
        .single();

      if (error && error.code !== 'PGRST116') {
        console.error('Error fetching profile:', error);
      }

      const currentProfile: UserProfile = {
        id: user.id,
        email: user.email || '',
        full_name: dbProfile?.full_name || user.user_metadata?.full_name || '',
        business_name: dbProfile?.business_name || user.user_metadata?.business_name || '',
        phone: dbProfile?.phone || user.user_metadata?.phone || '',
        gst_number: dbProfile?.gst_number || user.user_metadata?.gst_number || '',
        fssai_license: dbProfile?.fssai_license || user.user_metadata?.fssai_license || '',
        user_type: dbProfile?.user_type || user.user_metadata?.user_type || 'b2b',
        status: dbProfile?.status || user.user_metadata?.status || 'pending',
        whatsapp_account_consent: dbProfile?.whatsapp_account_consent ?? (user.user_metadata?.whatsapp_account_consent ?? false),
        whatsapp_credit_consent: dbProfile?.whatsapp_credit_consent ?? (user.user_metadata?.whatsapp_credit_consent ?? false),
        whatsapp_promo_consent: dbProfile?.whatsapp_promo_consent ?? (user.user_metadata?.whatsapp_promo_consent ?? false),
        whatsapp_marketing_consent: dbProfile?.whatsapp_marketing_consent ?? (user.user_metadata?.whatsapp_marketing_consent ?? false),
      };

      setProfile(currentProfile);

      // Ensure registration acknowledgement & Telegram notification ran even if mobile redirect closed early
      if (currentProfile.user_type === 'b2b' && currentProfile.status === 'pending') {
        const ackKey = `meatcity_reg_ack_${currentProfile.id}`;
        if (typeof window !== 'undefined' && !sessionStorage.getItem(ackKey)) {
          sessionStorage.setItem(ackKey, '1');
          fetch('/api/b2b/registration-ack', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ userId: currentProfile.id }),
          }).catch(() => {});
        }
      }

      const isUserApproved = currentProfile.status === 'active' || currentProfile.status === 'approved';
      if (isUserApproved) {
        setIsApproved(true);
        setStatusMessage('Approved! Unlocking wholesale catalogue...');

        // Refresh mock session cookie if in mock DB mode
        try {
          await fetch('/api/mock/auth', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              action: 'login',
              user: {
                ...currentProfile,
                user_metadata: {
                  user_type: currentProfile.user_type,
                  status: currentProfile.status,
                  full_name: currentProfile.full_name,
                  business_name: currentProfile.business_name,
                },
              },
            }),
          });
        } catch {
          // Non-blocking
        }

        localStorage.setItem('meatcity_user_status', currentProfile.status || 'active');

        // Redirect seamlessly to wholesale store
        setTimeout(() => {
          router.push('/');
        }, 1200);
      } else {
        setStatusMessage('Under Review. Waiting for onboarding admin confirmation.');
      }
    } catch (err: any) {
      console.error('Error checking B2B status:', err);
      setStatusMessage('Network issue checking status.');
    } finally {
      setLoading(false);
      if (isManual) setRefreshing(false);
    }
  }, [supabase, router]);

  useEffect(() => {
    checkStatus();

    // Auto-poll status every 3 seconds
    const interval = setInterval(() => {
      checkStatus();
    }, 3000);

    return () => clearInterval(interval);
  }, [checkStatus]);

  return (
    <div className="flex flex-col items-center justify-between min-h-screen text-center px-4 py-8 bg-background text-text-primary font-primary max-w-md mx-auto">
      {/* Brand Header */}
      <div className="flex flex-col items-center mt-4 select-none">
        <div className="w-14 h-14 mb-2 flex items-center justify-center">
          <img
            src="/images/brand/meatcity-icon.png"
            alt="MeatCity Icon"
            className="w-full h-full object-contain dark:hidden"
          />
          <img
            src="/images/brand/meatcity-icon-dark.png"
            alt="MeatCity Icon"
            className="w-full h-full object-contain hidden dark:block"
          />
        </div>
        <div className="h-6 flex items-center justify-center">
          <img
            src="/images/brand/meatcity-wordmark.png"
            alt="MeatCity"
            className="h-full object-contain dark:hidden"
          />
          <img
            src="/images/brand/meatcity-wordmark-dark.png"
            alt="MeatCity"
            className="h-full object-contain hidden dark:block"
          />
        </div>
        <span className="text-[10px] font-black tracking-widest text-[#B80000] dark:text-[#E63946] uppercase mt-1">
          Meat that matters.
        </span>
      </div>

      {/* Main Status Card */}
      <div className="w-full bg-card/60 border border-border rounded-2xl p-6 my-6 shadow-xl backdrop-blur-xs text-left">
        <div className="flex items-center justify-between mb-4">
          <div className="flex items-center gap-2">
            <span className={`w-3 h-3 rounded-full ${isApproved ? 'bg-emerald-500 animate-pulse' : 'bg-amber-400 animate-ping'}`} />
            <span className="text-xs font-black uppercase tracking-wider text-text-secondary">
              Application Status
            </span>
          </div>
          <span
            className={`text-[11px] font-black uppercase px-2.5 py-1 rounded-full border ${
              isApproved
                ? 'bg-emerald-500/10 text-emerald-500 border-emerald-500/30'
                : 'bg-amber-500/10 text-amber-500 border-amber-500/30'
            }`}
          >
            {isApproved ? 'Approved & Active' : 'Under Review'}
          </span>
        </div>

        <h2 className="text-lg font-black text-text-primary mb-1">
          {isApproved ? '🎉 Congratulations! Your Wholesale Account is Approved.' : 'B2B Partner Registration Received'}
        </h2>
        <p className="text-xs text-text-secondary leading-relaxed mb-4">
          {isApproved
            ? 'Your wholesale credentials have been unlocked! You can now explore daily dynamic chicken rates and place bulk orders.'
            : 'Your wholesale account has been queued for admin verification. Once verified, you will receive full access to daily dynamic wholesale chicken rates and tiered pricing.'}
        </p>

        {/* Business summary pill */}
        {profile && (
          <div className="p-3.5 bg-surface rounded-xl border border-border/80 mb-4 space-y-1.5 text-xs">
            <div className="flex justify-between">
              <span className="text-text-secondary">Business:</span>
              <span className="font-bold text-text-primary">{profile.business_name || profile.full_name || 'Registered Partner'}</span>
            </div>
            {profile.phone && (
              <div className="flex justify-between">
                <span className="text-text-secondary">Registered Mobile:</span>
                <span className="font-bold text-text-primary">{profile.phone}</span>
              </div>
            )}
            {profile.gst_number && (
              <div className="flex justify-between">
                <span className="text-text-secondary">GSTIN:</span>
                <span className="font-bold text-text-primary">{profile.gst_number}</span>
              </div>
            )}
            <div className="flex justify-between">
              <span className="text-text-secondary">Account & Order Updates:</span>
              <span className={`font-bold ${profile.whatsapp_account_consent ? 'text-emerald-500' : 'text-text-secondary'}`}>
                {profile.whatsapp_account_consent ? '✓ Subscribed' : 'Off'}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-text-secondary">Credit & Payment Updates:</span>
              <span className={`font-bold ${profile.whatsapp_credit_consent ? 'text-emerald-500' : 'text-text-secondary'}`}>
                {profile.whatsapp_credit_consent ? '✓ Subscribed' : 'Off'}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-text-secondary">Daily Product Rates:</span>
              <span className={`font-bold ${profile.whatsapp_promo_consent ? 'text-gold' : 'text-text-secondary'}`}>
                {profile.whatsapp_promo_consent ? '✓ Subscribed' : 'Off'}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-text-secondary">Promotions & Offers:</span>
              <span className={`font-bold ${profile.whatsapp_marketing_consent ? 'text-gold' : 'text-text-secondary'}`}>
                {profile.whatsapp_marketing_consent ? '✓ Subscribed' : 'Off'}
              </span>
            </div>
          </div>
        )}

        {/* Action Button: Start Wholesale Ordering or Manual Refresh */}
        {isApproved ? (
          <Link
            href="/"
            className="w-full py-3.5 bg-primary hover:bg-[#B80000] text-white font-black text-xs uppercase tracking-wider rounded-xl shadow-lg shadow-primary/20 transition-transform active:scale-[0.98] text-center flex items-center justify-center gap-2"
          >
            🍗 START WHOLESALE ORDERING
          </Link>
        ) : (
          <button
            type="button"
            onClick={() => checkStatus(true)}
            disabled={refreshing}
            className="w-full py-3 px-4 rounded-xl bg-surface hover:bg-border/40 text-text-primary border border-border text-xs font-bold flex items-center justify-center gap-2 transition-all active:scale-[0.98]"
          >
            <span className={refreshing ? 'animate-spin' : ''}>🔄</span>
            <span>{refreshing ? 'Checking Approval...' : 'Refresh Status Now'}</span>
          </button>
        )}
      </div>

      {/* Footer Support Actions */}
      <div className="w-full space-y-3 pb-[env(safe-area-inset-bottom)]">
        <a
          href={buildOnboardingSupportWhatsAppUrl({
            businessName: profile?.business_name,
            referenceId: profile?.id,
          })}
          target="_blank"
          rel="noopener noreferrer"
          className="w-full py-3.5 px-4 bg-[#25D366]/15 hover:bg-[#25D366]/25 border border-[#25D366]/40 text-[#15803d] dark:text-[#25D366] text-xs font-black uppercase rounded-xl flex items-center justify-center gap-2 transition-colors min-h-[44px]"
        >
          <span>💬</span> Chat With Onboarding Team
        </a>

        <Link
          href="/"
          className="block py-2 text-xs font-bold text-text-secondary hover:text-text-primary transition-colors"
        >
          ← Return to MeatCity Home
        </Link>
      </div>
    </div>
  );
}
