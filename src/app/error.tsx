"use client";

import React, { useEffect } from 'react';
import Link from 'next/link';

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error('[Application Root Error Boundary Caught Exception]:', error);
  }, [error]);

  return (
    <div className="min-h-screen bg-[#050505] text-white flex flex-col items-center justify-center p-4">
      <div className="w-full max-w-md bg-[#111111] border border-red-500/30 rounded-2xl p-6 sm:p-8 text-center shadow-2xl">
        <div className="text-4xl mb-4">⚠️</div>
        <h2 className="text-lg sm:text-xl font-black text-white mb-2">
          Application Notice
        </h2>
        <p className="text-xs sm:text-sm text-neutral-400 mb-6 leading-relaxed">
          {error?.message || 'A client-side exception was intercepted. Your session and data are secure.'}
        </p>

        <div className="flex flex-col gap-3">
          <button
            onClick={() => reset()}
            className="w-full py-3 bg-[#D60000] hover:bg-[#b30000] text-white font-extrabold text-xs uppercase tracking-wider rounded-xl transition-all active:scale-95 shadow-lg shadow-red-600/20"
          >
            🔄 Try Again
          </button>
          <button
            onClick={() => window.location.reload()}
            className="w-full py-3 bg-neutral-800 hover:bg-neutral-700 text-white font-bold text-xs uppercase tracking-wider rounded-xl transition-all border border-white/10"
          >
            Reload Page
          </button>
          <Link
            href="/"
            className="w-full py-3 bg-transparent hover:bg-white/5 text-[#D4AF37] font-bold text-xs uppercase tracking-wider rounded-xl transition-all text-center"
          >
            ← Return to MeatCity Home
          </Link>
        </div>
      </div>
    </div>
  );
}
