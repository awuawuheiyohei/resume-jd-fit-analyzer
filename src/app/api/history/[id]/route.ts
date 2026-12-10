import { getRepository } from "@/lib/storage";

export const runtime = "nodejs";

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  const { id } = await context.params;
  const repo = getRepository();
  const item = await repo.findById(id);
  if (!item) {
    return Response.json({ error: "Analysis not found." }, { status: 404 });
  }
  return Response.json({ item });
}

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  const { id } = await context.params;
  const repo = getRepository();
  const deleted = await repo.deleteById(id);
  if (!deleted) {
    return Response.json({ error: "Analysis not found." }, { status: 404 });
  }
  return Response.json({ deleted: true });
}
