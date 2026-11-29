import { NextResponse } from 'next/server';
import { promises as fs } from 'fs';
import { libraryRoot, listLibrary } from '@/lib/server/tendies-library';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  const root = libraryRoot();
  if (!root) return NextResponse.json({ configured: false, files: [] });
  try {
    const st = await fs.stat(root);
    if (!st.isDirectory()) throw new Error('not a directory');
  } catch {
    return NextResponse.json({ configured: true, root, exists: false, files: [] });
  }
  const { files, truncated } = await listLibrary(root);
  return NextResponse.json({ configured: true, root, exists: true, truncated, files }, { headers: { 'Cache-Control': 'no-store' } });
}
