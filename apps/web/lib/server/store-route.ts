import { NextResponse } from 'next/server';
import { StoreError, storeRoot } from './project-store';

// Wraps a route handler: 404 when no projects folder is configured, JSON errors otherwise.
export async function withStore(fn: (root: string) => Promise<Response>): Promise<Response> {
  const root = storeRoot();
  if (!root) return NextResponse.json({ error: 'Projects folder not configured' }, { status: 404 });
  try {
    return await fn(root);
  } catch (e: any) {
    if (e instanceof StoreError) return NextResponse.json({ error: e.message }, { status: e.status });
    console.error('[store]', e);
    return NextResponse.json({ error: `${e?.code || 'error'}: ${e?.message || e}` }, { status: 500 });
  }
}

export function param(url: URL, name: string): string {
  const v = url.searchParams.get(name);
  if (v === null) throw new StoreError(400, `Missing ${name}`);
  return v;
}

export const noStore = { 'Cache-Control': 'no-store' };
