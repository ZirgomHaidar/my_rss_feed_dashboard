import { NextResponse } from "next/server";
import { triggerFeedRebuild } from "@/lib/github";

export const dynamic = "force-dynamic";

export async function POST() {
  try {
    const result = await triggerFeedRebuild();
    return NextResponse.json(result);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to rebuild feed" },
      { status: 500 }
    );
  }
}

export async function GET() {
  return POST();
}
