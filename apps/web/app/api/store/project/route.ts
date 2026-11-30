import { NextRequest, NextResponse } from 'next/server';
import { deleteProject, getProject, putProject } from '@/lib/server/project-store';
import { noStore, param, withStore } from '@/lib/server/store-route';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  return withStore(async (root) => {
    const meta = await getProject(root, param(req.nextUrl, 'id'));
    return meta ? NextResponse.json(meta, { headers: noStore }) : NextResponse.json({ error: 'Not found' }, { status: 404, headers: noStore });
  });
}

export async function PUT(req: NextRequest) {
  return withStore(async (root) => {
    await putProject(root, param(req.nextUrl, 'id'), await req.json());
    return NextResponse.json({ ok: true });
  });
}

export async function DELETE(req: NextRequest) {
  return withStore(async (root) => {
    await deleteProject(root, param(req.nextUrl, 'id'));
    return NextResponse.json({ ok: true });
  });
}
