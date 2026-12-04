'use client';
import '@/lib/polyfill';
import type { ReactNode } from 'react';
import { LiveProvider } from '@/lib/live';
import { RackWalletProvider } from '@/lib/wallet';
import { ToastProvider } from '@/lib/toast';
import type { StateResponse } from '@/lib/types';

export function Providers({ initial, children }: { initial: StateResponse | null; children: ReactNode }) {
  return (
    <ToastProvider>
      <LiveProvider initial={initial}>
        <RackWalletProvider>{children}</RackWalletProvider>
      </LiveProvider>
    </ToastProvider>
  );
}
