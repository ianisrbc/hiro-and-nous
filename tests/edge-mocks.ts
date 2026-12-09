// Deno exercises the real provider adapters with isolated HTTP responses.
import assert from "node:assert/strict";
Deno.env.set("SUPABASE_URL", "https://project.example.invalid");
Deno.env.set("SUPABASE_SERVICE_ROLE_KEY", "fixture-only");
Deno.env.set("GROQ_API_KEY", "fixture-only");
Deno.env.set("GOOGLE_CLIENT_ID", "fixture-only");
Deno.env.set("GOOGLE_CLIENT_SECRET", "fixture-only");
Deno.env.set("CALENDAR_KEY", btoa("x".repeat(32)));
Deno.env.set("SUPABASE_ANON_KEY", "fixture-only");
Deno.env.set("ANTHROPIC_API_KEY", "fixture-only");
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

Deno.test(
  "Web Push : chiffrement aes128gcm déchiffrable et jeton VAPID signé",
  async () => {
    const { encrypt, vapid, b64url, unb64url } =
      await import("../supabase/functions/_shared/push.ts");
    const ec = { name: "ECDH", namedCurve: "P-256" } as const;
    const ua = (await crypto.subtle.generateKey(ec, true, [
      "deriveBits",
    ])) as CryptoKeyPair;
    const uaPublic = new Uint8Array(
      await crypto.subtle.exportKey("raw", ua.publicKey),
    );
    const auth = crypto.getRandomValues(new Uint8Array(16));
    const body = await encrypt("Bonjour", b64url(uaPublic), b64url(auth));
    // Déchiffrement côté navigateur, selon la RFC 8291.
    const salt = body.slice(0, 16),
      keyLen = body[20];
    const asPublic = body.slice(21, 21 + keyLen),
      cipher = body.slice(21 + keyLen);
    const peer = await crypto.subtle.importKey("raw", asPublic, ec, false, []);
    const shared = new Uint8Array(
      await crypto.subtle.deriveBits(
        { name: "ECDH", public: peer },
        ua.privateKey,
        256,
      ),
    );
    const derive = async (
      s: Uint8Array<ArrayBuffer>,
      ikm: Uint8Array<ArrayBuffer>,
      info: Uint8Array<ArrayBuffer>,
      n: number,
    ) =>
      new Uint8Array(
        await crypto.subtle.deriveBits(
          { name: "HKDF", hash: "SHA-256", salt: s, info },
          await crypto.subtle.importKey("raw", ikm, "HKDF", false, [
            "deriveBits",
          ]),
          n * 8,
        ),
      );
    const te = new TextEncoder();
    const info = new Uint8Array([
      ...te.encode("WebPush: info\0"),
      ...uaPublic,
      ...asPublic,
    ]);
    const ikm = await derive(auth, shared, info, 32);
    const cek = await derive(
      salt,
      ikm,
      te.encode("Content-Encoding: aes128gcm\0"),
      16,
    );
    const nonce = await derive(
      salt,
      ikm,
      te.encode("Content-Encoding: nonce\0"),
      12,
    );
    const plain = new Uint8Array(
      await crypto.subtle.decrypt(
        { name: "AES-GCM", iv: nonce },
        await crypto.subtle.importKey("raw", cek, "AES-GCM", false, [
          "decrypt",
        ]),
        cipher,
      ),
    );
    assert.equal(new TextDecoder().decode(plain), "Bonjour\u0002");
    // VAPID : signature ES256 vérifiable avec la clé publique.
    const pair = (await crypto.subtle.generateKey(
      { name: "ECDSA", namedCurve: "P-256" },
      true,
      ["sign", "verify"],
    )) as CryptoKeyPair;
    const pub = new Uint8Array(
      await crypto.subtle.exportKey("raw", pair.publicKey),
    );
    Deno.env.set("VAPID_PUBLIC_KEY", b64url(pub));
    Deno.env.set(
      "VAPID_PRIVATE_KEY",
      (await crypto.subtle.exportKey("jwk", pair.privateKey)).d!,
    );
    const header = await vapid("https://push.example/abc");
    const [, jwt] = header.match(/^vapid t=([^,]+), k=/)!;
    const [h, p, sig] = jwt.split(".");
    assert.equal(
      JSON.parse(new TextDecoder().decode(unb64url(p))).aud,
      "https://push.example",
    );
    assert.ok(
      await crypto.subtle.verify(
        { name: "ECDSA", hash: "SHA-256" },
        pair.publicKey,
        unb64url(sig),
        te.encode(h + "." + p),
      ),
    );
    Deno.env.delete("VAPID_PRIVATE_KEY");
  },
);

Deno.test(
  "assistant vocal : boucle d'outils Claude, écritures annulables, pas d'accès aux codes",
  async () => {
    const { voice, tools } =
      await import("../supabase/functions/_shared/voice.ts");
    assert.ok(!tools.some((t) => /code|document|sante/.test(t.name)));
    const asked: {
      model: string;
      tools: unknown[];
      messages: { role: string; content: unknown }[];
    }[] = [];
    const inserted: unknown[] = [];
    const tables: string[] = [];
    handler = (url, method, body) => {
      if (url.hostname === "api.anthropic.com") {
        const req = JSON.parse(String(body));
        asked.push(req);
        if (asked.length === 1)
          return Response.json({
            id: "m1",
            type: "message",
            role: "assistant",
            model: req.model,
            stop_reason: "tool_use",
            usage: { input_tokens: 900, output_tokens: 40 },
            content: [
              {
                type: "tool_use",
                id: "t1",
                name: "courses_ajouter",
                input: { articles: [{ nom: "6 œufs" }] },
              },
              {
                type: "tool_use",
                id: "t2",
                name: "taches_lister",
                input: { tag: "ménage" },
              },
            ],
          });
        return Response.json({
          id: "m2",
          type: "message",
          role: "assistant",
          model: req.model,
          stop_reason: "end_turn",
          usage: { input_tokens: 1000, output_tokens: 30 },
          content: [
            {
              type: "text",
              text: "J’ai ajouté les œufs. Sacha gère le ménage cette semaine.",
            },
          ],
        });
      }
      const table = url.pathname.split("/").pop()!;
      tables.push(method + " " + table);
      if (table === "members")
        return Response.json([
          { seat: 1, name: "Camille" },
          { seat: 2, name: "Sacha" },
        ]);
      if (table === "groceries" && method === "POST") {
        const rows = JSON.parse(String(body));
        inserted.push(...rows);
        return Response.json(
          rows.map((r: { name: string }, i: number) => ({
            id: "g" + i,
            name: r.name,
          })),
        );
      }
      if (table === "todos")
        return Response.json([
          {
            title: "Ménage",
            due: "2026-12-14",
            assignee: 2,
            tags: ["ménage"],
            repeat: "semaine",
          },
        ]);
      return Response.json([]);
    };
    const r = await voice(
      1,
      "jeton",
      "Ajoute des œufs et dis-moi qui fait le ménage",
    );
    assert.equal(asked[0].model, "claude-haiku-5-5");
    assert.equal(asked.length, 2);
    assert.deepEqual(inserted, [{ name: "œufs", qty: "6", aisle: "frais" }]);
    assert.deepEqual(r.undo, [{ table: "groceries", id: "g0", op: "delete" }]);
    assert.match(r.reply, /ménage/);
    const results = asked[1].messages.at(-1)!.content as {
      tool_use_id: string;
      content: string;
    }[];
    assert.match(results[1].content, /Ménage · pour Sacha/);
    assert.ok(tables.includes("POST assistant_usage"));
    assert.ok(!tables.some((t) => /codes|documents|infos/.test(t)));
    await assert.rejects(voice(1, "jeton", " "), { status: 400 });
  },
);
