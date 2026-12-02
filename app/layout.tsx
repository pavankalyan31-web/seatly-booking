import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import './globals.css';
import AuthProvider from '@/components/AuthProvider';
import ToastProvider from '@/components/Toast';
import Navbar from '@/components/Navbar';
import SetupBanner from '@/components/SetupBanner';

export const metadata: Metadata = {
  title: 'Seatly: book seats without the chaos',
  description: 'Limited-capacity event booking with live availability, timed holds and zero overselling.',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <AuthProvider>
          <ToastProvider>
            <SetupBanner />
            <Navbar />
            <main className="mx-auto max-w-6xl px-4 py-8">{children}</main>
          </ToastProvider>
        </AuthProvider>
      </body>
    </html>
  );
}
