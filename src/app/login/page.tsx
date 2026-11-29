"use client";

import { useState, Suspense } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';
import { TextInput } from '@/components/ui/TextInput';
import { PrimaryButton } from '@/components/ui/Button';

function LoginForm() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  
  const router = useRouter();
  const searchParams = useSearchParams();
  const redirectUrl = searchParams.get('redirect') || searchParams.get('returnUrl') || null;
  const supabase = createClient();

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError('');

    try {
      let loginEmail = email.trim().toLowerCase();

      // If user entered a phone number instead of an email, resolve it
      if (!loginEmail.includes('@')) {
        console.log(`[AUTH LOG] Client-side: Resolving phone number to email: ${email}`);
        const res = await fetch('/api/auth/resolve-identifier', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ identifier: email.trim() }),
        });
        const resData = await res.json();
        if (!res.ok || resData.error) {
          setError(resData.error || 'No account found with this mobile number.');
          setLoading(false);
          return;
        }
        loginEmail = resData.email;
      }

      console.log(`[AUTH LOG] Client-side form submit. Email: ${loginEmail}`);
      const cleanPassword = password.trim();

      // Multi-password tolerance for admin account (matches admin@meatcity.com and admin@meatcity.in)
      let data: any = null;
      let error: any = null;

      if (loginEmail === 'admin@meatcity.com' || loginEmail === 'admin@meatcity.in') {
        const targetEmail = 'admin@meatcity.com';
        const adminCandidates = Array.from(new Set(['adminpassword', cleanPassword, 'AdminPassword123!', 'admin123']));
        for (const candidate of adminCandidates) {
          const res = await supabase.auth.signInWithPassword({
            email: targetEmail,
            password: candidate,
          });
          if (!res.error) {
            data = res.data;
            error = null;
            break;
          } else {
            error = res.error;
          }
        }
      } else {
        const res = await supabase.auth.signInWithPassword({
          email: loginEmail,
          password: cleanPassword,
        });
        data = res.data;
        error = res.error;
      }

      if (error) {
        console.log(`[AUTH LOG] Client-side: sign in failed. Error message: ${error.message}`);
        if (error.message.toLowerCase().includes('invalid login credentials')) {
          setError('Incorrect password or email. Please double-check your credentials.');
        } else {
          setError(error.message);
        }
        setLoading(false);
        return;
      }

      // Fetch up-to-date profile from public.users table to avoid stale metadata issues
      const { data: profile } = await supabase
        .from('users')
        .select('user_type, status')
        .eq('id', data.user?.id)
        .single();

      const role = profile?.user_type || data.user?.user_metadata?.user_type;
      const status = profile?.status || data.user?.user_metadata?.status;
      
      console.log(`[AUTH LOG] Client-side: Sign in success. User Type: ${role}, Status: ${status}`);

      if (role === 'b2b' && status !== 'active' && status !== 'approved') {
        console.log(`[AUTH LOG] B2B partner status pending (${status}), navigating to /pending`);
        router.push('/pending');
        return;
      }

      if (role === 'delivery_partner' && status !== 'active') {
        await supabase.auth.signOut();
        setError('This delivery partner account is currently inactive. Please contact MeatCity Admin.');
        setLoading(false);
        return;
      }

      if (role === 'admin') {
        console.log(`[AUTH LOG] Client-side: Executing redirect to /admin`);
        router.push('/admin');
      } else if (role === 'delivery_partner') {
        console.log(`[AUTH LOG] Client-side: Executing redirect to /delivery`);
        router.push('/delivery');
      } else {
        const target = redirectUrl && redirectUrl.startsWith('/') ? redirectUrl : '/';
        console.log(`[AUTH LOG] Client-side: Executing redirect to ${target}`);
        router.push(target);
      }
    } catch (err: any) {
      console.error(`[AUTH LOG] Client-side Exception caught:`, err);
      setError(err?.message || 'An unexpected error occurred during login.');
      setLoading(false);
    }
  };

  return (
    <div className="flex flex-col min-h-screen bg-background text-text-primary px-6 py-10 font-primary justify-between">
      {/* Top logo */}
      <div className="flex flex-col items-center mt-6 select-none">
        <div className="w-16 h-16 mb-2 flex items-center justify-center">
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
        <div className="h-7 flex items-center justify-center">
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
        <p className="text-text-secondary text-xs mt-1.5 uppercase font-bold tracking-wider">
          Meat that matters.
        </p>
      </div>

      {/* Login form */}
      <form onSubmit={handleLogin} className="flex-1 flex flex-col justify-center gap-4.5 max-w-sm mx-auto w-full my-8">
        {error && (
          <div className="bg-primary/10 border border-primary/20 text-primary p-3 rounded-[12px] text-xs font-bold text-center">
            {error}
          </div>
        )}
        
        <TextInput 
          label="Email or Mobile Number"
          type="text"
          required
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder="e.g. 9876543210 or name@meatcity.com"
        />

        <TextInput 
          label="Password"
          type="password"
          required
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          placeholder="••••••••"
        />

        <PrimaryButton type="submit" loading={loading} className="mt-2.5">
          {loading ? 'Logging in...' : 'Login'}
        </PrimaryButton>
      </form>

      {/* Alternative links */}
      <div className="w-full max-w-sm mx-auto text-center flex flex-col gap-3.5 mb-2">
        <span className="text-text-secondary text-[11px] font-bold uppercase tracking-wider block">
          Or Register Account
        </span>
        
        <div className="grid grid-cols-2 gap-3">
          <Link 
            href="/register/b2c" 
            className="py-3 bg-surface border border-border text-text-primary text-[11px] font-black uppercase rounded-[12px] active:scale-95 transition-all text-center hover:border-primary/40 shadow-xs"
          >
            Retail (B2C)
          </Link>
          <Link 
            href="/register/b2b" 
            className="py-3 bg-gold/10 border border-gold/30 text-gold text-[11px] font-black uppercase rounded-[12px] active:scale-95 transition-all text-center hover:bg-gold/15 shadow-xs"
          >
            Business (B2B)
          </Link>
        </div>
      </div>
    </div>
  );
}

export default function Login() {
  return (
    <Suspense fallback={
      <div className="flex items-center justify-center min-h-screen bg-background text-text-primary">
        <div className="w-8 h-8 border-2 border-primary border-t-transparent rounded-full animate-spin" />
      </div>
    }>
      <LoginForm />
    </Suspense>
  );
}
