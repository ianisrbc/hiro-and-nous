import { db, checked } from "../_shared/base.ts";
import { worker } from "../_shared/sync.ts";
Deno.serve(async (req) => {
  const token = req.headers.get("Authorization")?.slice(7);
  if (req.method !== "POST" || token?.length !== 72)
    return new Response(null, { status: 403 });
  try {
    if (!checked(await db.rpc("worker_allowed", { candidate: token })))
      return new Response(null, { status: 403 });
    return Response.json(await worker());
  } catch {
    return new Response(null, { status: 503 });
  }
});
