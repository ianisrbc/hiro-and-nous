// Deno exercises the real provider adapters with isolated HTTP responses.
import assert from "node:assert/strict";
Deno.env.set("SUPABASE_URL", "https://project.example.invalid");
Deno.env.set("SUPABASE_SERVICE_ROLE_KEY", "fixture-only");
Deno.env.set("GROQ_API_KEY", "fixture-only");
Deno.env.set("GOOGLE_CLIENT_ID", "fixture-only");
Deno.env.set("GOOGLE_CLIENT_SECRET", "fixture-only");
Deno.env.set("CALENDAR_KEY", btoa("x".repeat(32)));
const original = globalThis.fetch;
let handler: (url: URL, method: string, body?: BodyInit | null) => Response;
globalThis.fetch = async (input, init) =>
  handler(
    new URL(input instanceof Request ? input.url : input),
    init?.method ?? "GET",
    init?.body,
  );
const { assistant, transcribe } =
  await import("../supabase/functions/_shared/assistant.ts");
const { tokens, seal, unseal, jsonResult } =
  await import("../supabase/functions/_shared/base.ts");
Deno.test(
  "Groq identifie un modèle inaccessible sans révéler la réponse du fournisseur",
  async () => {
    const response = Response.json(
      { error: { code: "model_not_found", message: "confidentiel" } },
      { status: 404 },
    );
    await assert.rejects(jsonResult(response, "Groq"), {
      status: 502,
      message: "Le modèle configuré est indisponible sur ce compte Groq.",
    });
  },
);
Deno.test("OAuth révoqué et chiffrement authentifié", async () => {
  handler = () => Response.json({ error: "invalid_grant" }, { status: 400 });
  await assert.rejects(tokens({ refresh_token: "fixture" }), { status: 401 });
  const c = await seal("refresh-fictif");
  assert.notEqual(c, "refresh-fictif");
  assert.equal(await unseal(c), "refresh-fictif");
});
Deno.test(
  "Whisper respecte les erreurs de quota et valide les fichiers",
  async () => {
    handler = () => new Response(null, { status: 429 });
    await assert.rejects(transcribe(new Blob(["x"], { type: "audio/mp4" })), {
      status: 429,
    });
    await assert.rejects(transcribe(new Blob(["x"], { type: "text/plain" })), {
      status: 400,
    });
    handler = () => Response.json({ text: "Transcription fictive" });
    assert.equal(
      (await transcribe(new Blob(["x"], { type: "audio/mp4" }))).text,
      "Transcription fictive",
    );
  },
);
Deno.test(
  "une sortie Groq passe les contraintes et reste un brouillon",
  async () => {
    const writes: string[] = [];
    let owner = 2;
    handler = (url, method) => {
      if (url.hostname === "api.groq.com")
        return Response.json({
          choices: [
            {
              message: {
                tool_calls: [
                  {
                    function: {
                      name: "propose_swap",
                      arguments: JSON.stringify({
                        changes: [{ index: 0, owner }],
                      }),
                    },
                  },
                ],
              },
            },
          ],
        });
      const table = url.pathname.split("/").pop()!;
      if (method === "POST") writes.push(table);
      if (table === "settings")
        return Response.json({
          days: [1, 2, 3, 4, 5],
          matin: "08:00",
          soir: "17:00",
          minutes: 15,
          revision: 1,
        });
      if (table === "rules")
        return Response.json([{ seat: 1, kind: "matin", weekday: 1 }]);
      return Response.json([]);
    };
    const result = await assistant(1, "Revoir le premier dépôt", "2026-11-30");
    assert.equal(result.changes.length, 1);
    assert.equal(result.changes[0].owner, 2);
    owner = 1;
    await assert.rejects(assistant(1, "Revoir le dépôt", "2026-11-30"), {
      status: 422,
    });
    assert.deepEqual(writes, ["messages"]);
  },
);

Deno.test(
  "Calendar crée un événement, rejoue sans doublon et signale une édition externe",
  async () => {
    const { worker } = await import("../supabase/functions/_shared/sync.ts");
    const secret = await seal("fictif");
    const job = {
      day: "2026-11-30",
      kind: "matin",
      version: 1,
      lease: "fixture",
      attempts: 0,
    };
    let remote: Record<string, unknown> | null = null,
      link: Record<string, unknown> | null = null,
      creates = 0,
      status = "";
    handler = (url, method, body) => {
      const path = url.pathname.split("/").pop();
      const payload = () => JSON.parse(String(body));
      if (url.hostname === "oauth2.googleapis.com")
        return Response.json({ access_token: "fixture" });
      if (url.hostname === "www.googleapis.com") {
        if (method === "POST") {
          creates++;
          remote = { ...payload(), etag: "first" };
          return Response.json(remote);
        }
        if (method === "PATCH") {
          remote = { ...remote, ...payload(), etag: "updated" };
          return Response.json(remote);
        }
        return remote
          ? Response.json(remote)
          : new Response(null, { status: 404 });
      }
      if (path === "destination")
        return Response.json({ seat: 1, calendar: "test" });
      if (path === "claim_jobs") return Response.json([job]);
      if (path === "slots") return Response.json({ ...job, owner: 2 });
      if (path === "settings")
        return Response.json({ matin: "08:00", soir: "17:00", minutes: 15 });
      if (path === "connections")
        return Response.json({ personal: [], secret });
      if (path === "members") return Response.json({ name: "Parent fictif" });
      if (path === "event_links") {
        if (method === "POST") link = payload();
        return Response.json(link);
      }
      if (path === "sync_jobs") {
        status = payload().status;
        return new Response(null, { status: 204 });
      }
      throw Error("Requête inattendue");
    };
    await worker();
    assert.equal(status, "synchronisé");
    await worker();
    assert.equal(creates, 1);
    assert(remote);
    assert.equal(
      Reflect.get(remote, "summary"),
      "Parent fictif - Dépôt crèche",
    );
    Object.assign(remote, { summary: "Dépôt crèche · Parent fictif" });
    await worker();
    assert.equal(
      Reflect.get(remote!, "summary"),
      "Parent fictif - Dépôt crèche",
    );
    Object.assign(remote, { etag: "modified" });
    await worker();
    assert.equal(status, "conflit externe");
    job.kind = "soir";
    link = null;
    remote = null;
    await worker();
    assert(remote);
    assert.equal(
      Reflect.get(remote, "summary"),
      "Parent fictif - Récupération crèche",
    );
  },
);
globalThis.addEventListener("unload", () => {
  globalThis.fetch = original;
});

Deno.test(
  "une année en réponse reprend la réservation récurrente hors quinzaine",
  async () => {
    const writes: string[] = [];
    handler = (url, method, body) => {
      const path = url.pathname.split("/").pop();
      if (url.hostname === "api.groq.com") {
        const messages = JSON.parse(String(body)).messages;
        assert.deepEqual(
          messages.slice(-3).map((m: { content: string }) => m.content),
          [
            "Tous les mercredis soir en avril et mai inclus",
            "De quelle année ?",
            "2028",
          ],
        );
        return Response.json({
          choices: [
            {
              message: {
                tool_calls: [
                  {
                    function: {
                      name: "reserve_recurring",
                      arguments: JSON.stringify({
                        first: "2028-04-01",
                        last: "2028-05-31",
                        weekday: 3,
                        kind: "soir",
                      }),
                    },
                  },
                ],
              },
            },
          ],
        });
      }
      if (path === "settings")
        return Response.json({
          days: [1, 2, 3, 4, 5],
          matin: "08:00",
          soir: "17:00",
          minutes: 15,
          revision: 0,
        });
      if (path === "slots")
        return Response.json([
          { day: "2028-05-31", kind: "soir", version: 1, owner: -1 },
        ]);
      if (path === "connections") return Response.json(null);
      if (path === "messages" && method === "GET")
        return Response.json([
          { assistant: false, body: "2028" },
          { assistant: true, body: "De quelle année ?" },
          {
            assistant: false,
            body: "Tous les mercredis soir en avril et mai inclus",
          },
        ]);
      if (method === "POST") writes.push(String(path));
      return Response.json([]);
    };
    const r = await assistant(1, "2028", "2026-11-30");
    assert.deepEqual(
      r.changes.map((c) => c.day),
      [
        "2028-04-05",
        "2028-04-12",
        "2028-04-19",
        "2028-04-26",
        "2028-05-03",
        "2028-05-10",
        "2028-05-17",
        "2028-05-24",
      ],
    );
    assert.deepEqual(writes, ["messages"]);
  },
);
