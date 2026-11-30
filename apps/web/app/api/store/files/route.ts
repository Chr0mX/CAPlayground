import { NextRequest, NextResponse } from 'next/server';
import { listFiles, packFiles, putFile, unpackFiles } from '@/lib/server/project-store';
import { noStore, param, withStore } from '@/lib/server/store-route';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Every file of a project (optionally under a prefix) in one binary bundle.
export async function GET(req: NextRequest) {
  return withStore(async (root) => {
    const prefix = req.nextUrl.searchParams.get('prefix') || undefined;
    const body = packFiles(await listFiles(root, param(req.nextUrl, 'id'), prefix));
    return new NextResponse(new Uint8Array(body), {
      headers: { ...noStore, 'Content-Type': 'application/octet-stream', 'Content-Length': String(body.length) },
    });
  });
}

// Batch write. Files are written one by one, each atomically.
export async function POST(req: NextRequest) {
  return withStore(async (root) => {
    const id = param(req.nextUrl, 'id');
    const files = unpackFiles(Buffer.from(await req.arrayBuffer()));
    for (const f of files) await putFile(root, id, f.path, f.data);
    return NextResponse.json({ ok: true, written: files.length });
  });
}
