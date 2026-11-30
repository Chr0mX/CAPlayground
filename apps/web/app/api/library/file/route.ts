import { NextRequest, NextResponse } from 'next/server';
import { createReadStream } from 'fs';
import { Readable } from 'stream';
import path from 'path';
import { libraryRoot, resolveLibraryFile } from '@/lib/server/tendies-library';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const root = libraryRoot();
  if (!root) return NextResponse.json({ error: 'Library folder not configured' }, { status: 404 });
  const rel = req.nextUrl.searchParams.get('path') || '';
  const file = await resolveLibraryFile(root, rel);
  if (!file) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const stream = Readable.toWeb(createReadStream(file.full)) as unknown as ReadableStream;
  return new NextResponse(stream, {
    headers: {
      'Content-Type': 'application/octet-stream',
      'Content-Length': String(file.size),
      'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(path.basename(file.full))}`,
      'Cache-Control': 'no-store',
    },
  });
}
