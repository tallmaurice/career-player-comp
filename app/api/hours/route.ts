// Tells the screens the free-room hours the route actually enforces, so the
// "free reports run 8 am to 8 pm ET" line never drifts from the real rule.
import { freeHours } from "@/lib/hours";

export const dynamic = "force-dynamic";

export async function GET() {
  const { open, close, nightGateAfter } = freeHours();
  return Response.json({ open, close, nightGated: nightGateAfter !== null });
}
