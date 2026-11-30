import { NextResponse } from 'next/server';
import { listProjects } from '@/lib/server/project-store';
import { noStore, withStore } from '@/lib/server/store-route';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  return withStore(async (root) => NextResponse.json(await listProjects(root), { headers: noStore }));
}
