"use client";

import React, { useEffect } from 'react';

export default function AdminError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error('[Admin Error Boundary Caught Exception]:', error);
  }, [error]);

  return (
    <div className="min-h-screen bg-[#050505] text-white flex flex-col items-center justify-center p-4">
      <div className="w-full max-w-lg bg-[#111111] border border-red-500/30 rounded-2xl p-6 sm:p-8 text-center shadow-2xl">
        <div className="text-4xl mb-4">👑⚠️</div>
        <h2 className="text-lg sm:text-xl font-black text-white mb-2">
          Admin Portal Interrupted
        </h2>
        <p className="text-xs sm:text-sm text-neutral-400 mb-6 leading-relaxed">
          {error?.message || 'An unexpected client-side exception occurred while rendering this admin section.'}
        </p>

        <div className="flex flex-col sm:flex-row gap-3 justify-center">
          <button
            onClick={() => reset()}
            className="px-5 py-3 bg-[#D60000] hover:bg-[#b30000] text-white font-extrabold text-xs uppercase tracking-wider rounded-xl transition-all active:scale-95 shadow-lg shadow-red-600/20"
          >
            🔄 Retry Admin Section
          </button>
          <button
            onClick={() => {
              window.location.href = '/admin';
            }}
            className="px-5 py-3 bg-[#D4AF37] hover:bg-[#b5952f] text-black font-extrabold text-xs uppercase tracking-wider rounded-xl transition-all active:scale-95 shadow-lg"
          >
            Admin Dashboard
          </button>
          <button
            onClick={() => window.location.reload()}
            className="px-5 py-3 bg-neutral-800 hover:bg-neutral-700 text-white font-bold text-xs uppercase tracking-wider rounded-xl transition-all border border-white/10"
          >
            Reload Page
          </button>
        </div>
      </div>
    </div>
  );
}
