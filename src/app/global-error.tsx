"use client";

import React, { useEffect } from 'react';

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error('[Root Global Error Boundary Caught Exception]:', error);
  }, [error]);

  return (
    <html lang="en">
      <body style={{ margin: 0, padding: 0, backgroundColor: '#050505', color: '#FFFFFF', fontFamily: 'system-ui, sans-serif' }}>
        <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '1rem' }}>
          <div style={{ maxWidth: '480px', width: '100%', backgroundColor: '#111111', border: '1px solid rgba(214,0,0,0.3)', borderRadius: '16px', padding: '2rem', textAlign: 'center' }}>
            <div style={{ fontSize: '2.5rem', marginBottom: '1rem' }}>⚠️</div>
            <h2 style={{ fontSize: '1.25rem', fontWeight: 900, marginBottom: '0.5rem', color: '#FFFFFF' }}>MeatCity Application Notice</h2>
            <p style={{ fontSize: '0.85rem', color: '#A0A0A0', marginBottom: '1.5rem', lineHeight: 1.5 }}>
              {error?.message || 'An unexpected client error occurred. Please reload or return to the store.'}
            </p>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
              <button
                onClick={() => reset()}
                style={{ padding: '0.75rem 1rem', backgroundColor: '#D60000', color: '#FFFFFF', fontWeight: 800, border: 'none', borderRadius: '10px', cursor: 'pointer' }}
              >
                Try Again
              </button>
              <button
                onClick={() => window.location.reload()}
                style={{ padding: '0.75rem 1rem', backgroundColor: '#222222', color: '#FFFFFF', fontWeight: 700, border: '1px solid rgba(255,255,255,0.1)', borderRadius: '10px', cursor: 'pointer' }}
              >
                Reload
              </button>
            </div>
          </div>
        </div>
      </body>
    </html>
  );
}
