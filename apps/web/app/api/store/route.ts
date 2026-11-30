import { NextResponse } from 'next/server';
import { checkStore, storeRoot } from '@/lib/server/project-store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Tells the browser whether to keep projects in the PC folder (projects.txt) or in browser storage.
export async function GET() {
  const root = storeRoot();
  if (!root) return NextResponse.json({ enabled: false }, { headers: { 'Cache-Control': 'no-store' } });
  const check = await checkStore(root);
  return NextResponse.json(check.ok ? { enabled: true, root } : { enabled: false, root, error: check.error }, { headers: { 'Cache-Control': 'no-store' } });
}
