import { NextRequest, NextResponse } from 'next/server';
import { createReadStream } from 'fs';
import { Readable } from 'stream';
import { deleteFile, getFile, putFile } from '@/lib/server/project-store';
import { noStore, param, withStore } from '@/lib/server/store-route';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  return withStore(async (root) => {
    const f = await getFile(root, param(req.nextUrl, 'id'), param(req.nextUrl, 'path'));
    if (!f) return NextResponse.json({ error: 'Not found' }, { status: 404, headers: noStore });
    const stream = Readable.toWeb(createReadStream(f.full)) as unknown as ReadableStream;
    return new NextResponse(stream, {
      headers: { ...noStore, 'Content-Type': 'application/octet-stream', 'Content-Length': String(f.size), 'X-Store-Type': f.type },
    });
  });
}

export async function PUT(req: NextRequest) {
  return withStore(async (root) => {
    const data = Buffer.from(await req.arrayBuffer());
    await putFile(root, param(req.nextUrl, 'id'), param(req.nextUrl, 'path'), data);
    return NextResponse.json({ ok: true });
  });
}

export async function DELETE(req: NextRequest) {
  return withStore(async (root) => {
    await deleteFile(root, param(req.nextUrl, 'id'), param(req.nextUrl, 'path'));
    return NextResponse.json({ ok: true });
  });
}
