'use client';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { Ticket, LogOut, CalendarDays, ListChecks } from 'lucide-react';
import { useAuth } from './AuthProvider';

export default function Navbar() {
  const { user, signOut } = useAuth();
  const pathname = usePathname();
  const router = useRouter();
  const link = (href: string, label: string, Icon: typeof Ticket) => {
    const active = pathname === href || (href !== '/' && pathname.startsWith(href));
    return (
      <Link href={href} className={`flex items-center gap-1.5 rounded-lg px-3 py-2 text-sm font-medium transition ${active ? 'bg-brand-50 text-brand-700' : 'text-slate-600 hover:bg-slate-100'}`}>
        <Icon className="h-4 w-4" /><span className="hidden sm:inline">{label}</span>
      </Link>
    );
  };
  return (
    <header className="sticky top-0 z-40 border-b border-slate-200/70 bg-white/80 backdrop-blur">
      <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-4">
        <Link href={user ? '/events' : '/'} className="flex items-center gap-2 text-lg font-bold tracking-tight">
          <span className="grid h-8 w-8 place-items-center rounded-xl bg-brand-600 text-white"><Ticket className="h-4 w-4" /></span>
          Seatly
        </Link>
        <nav className="flex items-center gap-1">
          {user ? (
            <>
              {link('/events', 'Events', CalendarDays)}
              {link('/bookings', 'My bookings', ListChecks)}
              <span className="ml-2 hidden max-w-[12rem] truncate text-xs text-slate-500 md:block">{user.email}</span>
              <button onClick={async () => { await signOut(); router.push('/login'); }} className="btn-secondary ml-1 !px-3 !py-2" aria-label="Sign out">
                <LogOut className="h-4 w-4" /><span className="hidden sm:inline">Sign out</span>
              </button>
            </>
          ) : (
            <Link href="/login" className="btn-primary">Sign in</Link>
          )}
        </nav>
      </div>
    </header>
  );
}
