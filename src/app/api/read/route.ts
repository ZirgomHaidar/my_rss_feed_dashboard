import { NextRequest, NextResponse } from "next/server";
import { readReadState, updateReadState } from "@/lib/github";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const { readIds, mode } = await readReadState();
    return NextResponse.json({ readIds, mode });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to load read state" },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as {
      ids?: unknown;
      read?: unknown;
    };

    const ids = Array.isArray(body.ids)
      ? body.ids.filter((id): id is string => typeof id === "string" && id.trim().length > 0)
      : [];
    if (ids.length === 0) {
      return NextResponse.json({ error: "At least one item id is required." }, { status: 400 });
    }

    const read = body.read !== false;
    const result = await updateReadState(ids, read);
    return NextResponse.json(result);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to update read state" },
      { status: 500 }
    );
  }
}
