import { isConfigured } from '@/lib/supabase';
import { AlertTriangle } from 'lucide-react';

export default function SetupBanner() {
  if (isConfigured) return null;
  return (
    <div className="border-b border-amber-200 bg-amber-50 px-4 py-2.5 text-center text-sm text-amber-800">
      <AlertTriangle className="mr-1.5 inline h-4 w-4" />
      Supabase is not configured. Copy <code className="rounded bg-amber-100 px-1">.env.example</code> to <code className="rounded bg-amber-100 px-1">.env.local</code> and fill in your project URL and anon key.
    </div>
  );
}
