import { test, expect, type Page } from "@playwright/test";
const today = () =>
  new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Paris" }).format(
    new Date(),
  );
test("écran de connexion sur mobile", async ({ page }) => {
  await page.goto("/");
  await expect(
    page.getByRole("button", { name: "Continuer avec Google" }),
  ).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
});
async function signInFixture(page: Page) {
  const uid = "00000000-0000-4000-8000-000000000001";
  await page.addInitScript(
    ({ uid }) => {
      const exp = Math.round(Date.now() / 1000) + 3600;
      const token =
        btoa(JSON.stringify({ alg: "HS256" })) +
        "." +
        btoa(JSON.stringify({ exp, sub: uid })) +
        ".c2ln";
      localStorage.setItem(
        "sb-fixture-auth-token",
        JSON.stringify({
          access_token: token,
          refresh_token: "fixture",
          token_type: "bearer",
          expires_in: 3600,
          expires_at: exp,
          user: {
            id: uid,
            aud: "authenticated",
            role: "authenticated",
            app_metadata: {},
            user_metadata: {},
          },
        }),
      );
    },
    { uid },
  );
  return uid;
}
for (const direct of [false, true])
  test(
    direct ? "appliquer directement un lot relu" : "créer le premier planning",
    async ({ page }) => {
      const uid = await signInFixture(page);
      let submissions = 0;
      await page.route("https://fixture.supabase.co/**", async (r) => {
        const path = new URL(r.request().url()).pathname.split("/").pop();
        let payload: unknown = [];
        if (path === "planning_context") payload = { initialized: direct };
        if (path === "join_family") payload = 1;
        if (path === "members")
          payload = [
            { seat: 1, uid, name: "Camille" },
            { seat: 2, uid: "autre", name: "Sacha" },
          ];
        if (path === "settings")
          payload = {
            revision: 0,
            days: [1, 2, 3, 4, 5],
            matin: "08:00",
            soir: "17:00",
            minutes: 15,
          };
        if (path === "family") payload = { warnings: ["Agenda déconnecté"] };
        if (path === (direct ? "submit_direct_batch" : "submit_batch")) {
          if (!direct) expect(r.request().postDataJSON().initial).toBe(true);
          expect(r.request().postDataJSON().diff).toHaveLength(2);
          submissions++;
          payload = "test";
        }
        await r.fulfill({ json: payload });
      });
      await page.goto("/#planning");
      await page
        .getByRole("button", { name: /Dépôt.*À attribuer/ })
        .first()
        .click();
      await page.getByRole("button", { name: "Sacha", exact: true }).click();
      await page
        .getByRole("button", { name: /Récupération.*À attribuer/ })
        .first()
        .click();
      await page.getByRole("button", { name: "Camille", exact: true }).click();
      await expect(
        page.getByText("2 modifications en brouillon"),
      ).toBeVisible();
      await page.getByRole("button", { name: "Relire le lot" }).click();
      await expect(page.getByText("Agenda déconnecté")).toBeVisible();
      expect(submissions).toBe(0);
      await page
        .getByRole("button", {
          name: direct
            ? "Appliquer sans demander à l’autre parent"
            : "Créer le premier planning",
        })
        .click();
      await expect(
        page.getByRole("heading", { name: "Bonjour, Camille." }),
      ).toBeVisible();
      expect(submissions).toBe(1);
    },
  );

test("todo commune : ajouter avec un tag, filtrer et cocher", async ({
  page,
}) => {
  const uid = await signInFixture(page);
  const writes: { method: string; body: unknown }[] = [];
  const todo = (over: Record<string, unknown>) => ({
    id: "t" + Math.random(),
    notes: null,
    due: null,
    assignee: null,
    tags: [],
    created_by: 2,
    created_at: "2026-12-01T10:00:00Z",
    done_at: null,
    done_by: null,
    ...over,
  });
  const todos = [
    todo({ id: "doudou", title: "Laver le doudou", tags: ["crèche"] }),
    todo({ title: "Appeler la mutuelle", assignee: 2, tags: ["papiers"] }),
  ];
  await page.route("https://fixture.supabase.co/**", async (r) => {
    const path = new URL(r.request().url()).pathname.split("/").pop()!;
    const tables: Record<string, unknown> = {
      join_family: 1,
      planning_context: { initialized: true },
      members: [
        { uid, seat: 1, name: "Camille" },
        { uid: "autre", seat: 2, name: "Sacha" },
      ],
      settings: {
        revision: 0,
        days: [1, 2, 3, 4, 5],
        matin: "08:00",
        soir: "17:00",
        minutes: 15,
      },
      todos,
    };
    if (path === "todos" && r.request().method() !== "GET") {
      const body = r.request().postDataJSON();
      writes.push({ method: r.request().method(), body });
      const id = new URL(r.request().url()).searchParams.get("id");
      const target = todos.find((t) => "eq." + t.id === id);
      if (target) Object.assign(target, body, { done_by: 1 });
      return r.fulfill({ status: 201, json: [] });
    }
    await r.fulfill({ json: tables[path] ?? [] });
  });
  await page.goto("/#todo");
  await expect(page.getByRole("heading", { name: "À faire" })).toBeVisible();
  await expect(page.getByText("Laver le doudou")).toBeVisible();
  await page.getByRole("button", { name: "#crèche" }).first().click();
  await expect(page.getByText("Appeler la mutuelle")).toBeHidden();
  await page
    .getByPlaceholder(/Nouvelle tâche/)
    .fill("Étiqueter les vêtements #linge");
  await page.getByRole("button", { name: "Ajouter", exact: true }).click();
  await expect.poll(() => writes.length).toBe(1);
  expect(writes[0]).toMatchObject({
    method: "POST",
    body: {
      title: "Étiqueter les vêtements",
      tags: ["linge", "crèche"],
      assignee: null,
    },
  });
  await page
    .getByRole("checkbox", { name: "Marquer comme faite « Laver le doudou »" })
    .click();
  await expect.poll(() => writes.length).toBe(2);
  expect(writes[1].method).toBe("PATCH");
  await expect(page.getByText("Laver le doudou")).toBeHidden();
  await page.getByText(/Afficher les tâches faites/).click();
  await expect(
    page.getByRole("checkbox", { name: "Rouvrir « Laver le doudou »" }),
  ).toBeChecked();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
});

async function household(
  page: Page,
  uid: string,
  extra: Record<string, unknown>,
  writes: { path: string; method: string; body: unknown; url: string }[],
  family: (body: Record<string, unknown>) => unknown = () => ({
    warnings: [],
  }),
) {
  await page.route("https://fixture.supabase.co/**", async (r) => {
    const url = new URL(r.request().url());
    const path = url.pathname.split("/").pop()!;
    const method = r.request().method();
    const tables: Record<string, unknown> = {
      join_family: 1,
      planning_context: { initialized: true },
      members: [
        { uid, seat: 1, name: "Camille" },
        { uid: "autre", seat: 2, name: "Sacha" },
      ],
      settings: {
        revision: 0,
        days: [1, 2, 3, 4, 5, 6, 7],
        matin: "08:00",
        soir: "17:00",
        minutes: 15,
      },
      ...extra,
    };
    if (path === "family") {
      const body = r.request().postDataJSON();
      writes.push({ path, method, body, url: url.href });
      return r.fulfill({ json: family(body) });
    }
    const reads = ["join_family", "planning_context"];
    if (method !== "GET" && method !== "HEAD" && !reads.includes(path)) {
      writes.push({
        path,
        method,
        body: r.request().postDataJSON(),
        url: url.href,
      });
      return r.fulfill({
        status: 201,
        json: path === "decide" ? "appliquée" : [],
      });
    }
    await r.fulfill({ json: tables[path] ?? [] });
  });
}

test("navigation à cinq onglets et paramètres derrière l’avatar", async ({
  page,
}) => {
  const uid = await signInFixture(page);
  await household(page, uid, {}, []);
  await page.goto("/");
  const nav = page.getByRole("navigation", { name: "Navigation principale" });
  for (const tab of ["Accueil", "Planning", "À faire", "Courses", "Infos"])
    await expect(nav.getByRole("link", { name: tab })).toBeVisible();
  await expect(nav.getByRole("link")).toHaveCount(5);
  await page.getByRole("button", { name: "Ouvrir les paramètres" }).click();
  await expect(page.getByRole("heading", { name: "Paramètres" })).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Notifications" }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Agendas Google" }),
  ).toBeVisible();
  await page.goto("/#agendas");
  await expect(page.getByRole("heading", { name: "Paramètres" })).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
});

test("courses : ajout rangé par rayon, article fréquent et achat", async ({
  page,
}) => {
  const uid = await signInFixture(page);
  const writes: { path: string; method: string; body: unknown; url: string }[] =
    [];
  const g = (id: string, name: string, aisle: string, done: string | null) => ({
    id,
    name,
    qty: null,
    aisle,
    created_by: 2,
    created_at: "2026-12-01T10:00:00Z",
    done_at: done,
    done_by: done ? 2 : null,
  });
  const old = "2026-11-01T10:00:00Z";
  await household(
    page,
    uid,
    {
      groceries: [
        g("a", "Lait", "frais", null),
        g("b", "Couches", "bebe", old),
        g("c", "Couches", "bebe", old),
      ],
    },
    writes,
  );
  await page.goto("/#courses");
  await expect(page.getByRole("heading", { name: /Frais/ })).toBeVisible();
  await page.getByPlaceholder(/Ajouter un article/).fill("6 œufs");
  await page.getByRole("button", { name: "Ajouter l’article" }).click();
  await expect.poll(() => writes.length).toBe(1);
  expect(writes[0]).toMatchObject({
    path: "groceries",
    method: "POST",
    body: { name: "œufs", qty: "6", aisle: "frais" },
  });
  await page.getByRole("button", { name: "+ Couches" }).click();
  await expect.poll(() => writes.length).toBe(2);
  expect(writes[1].body).toMatchObject({ name: "Couches", aisle: "bebe" });
  await page.getByRole("checkbox", { name: "Acheté : Lait" }).click();
  await expect.poll(() => writes.length).toBe(3);
  expect(writes[2]).toMatchObject({ path: "groceries", method: "PATCH" });
  expect(writes[2].url).toContain("id=eq.a");
});

test("demande express : l’autre parent accepte depuis l’accueil", async ({
  page,
}) => {
  const uid = await signInFixture(page);
  const writes: { path: string; method: string; body: unknown; url: string }[] =
    [];
  const tomorrow = new Date(Date.now() + 86400000).toLocaleDateString("sv-SE", {
    timeZone: "Europe/Paris",
  });
  await household(
    page,
    uid,
    {
      slots: [
        { day: tomorrow, kind: "matin", owner: 2, version: 3 },
        { day: tomorrow, kind: "soir", owner: 1, version: 1 },
      ],
      proposals: [
        {
          id: "p1",
          author: 2,
          kind: "express",
          status: "en attente",
          note: "Réunion tôt",
          expires_at: new Date(Date.now() + 86400000).toISOString(),
          revision: 0,
          created_at: new Date().toISOString(),
          changes: [{ day: tomorrow, kind: "matin", owner: 1, version: 3 }],
        },
      ],
    },
    writes,
  );
  await page.goto("/");
  const card = page.getByRole("alert").filter({ hasText: "Sacha ne peut pas" });
  await expect(card).toContainText("Réunion tôt");
  await card.getByRole("button", { name: "Je m’en occupe" }).click();
  await expect
    .poll(() => writes.find((w) => w.path === "decide")?.body)
    .toEqual({ pid: "p1", accept: true });
  // Mon propre créneau de demain propose « Je ne peux pas ».
  await page
    .getByRole("button", { name: /Je ne peux pas · Récupération demain/ })
    .click();
  await page.getByLabel("Message (facultatif)").fill("Train en retard");
  await page.getByRole("button", { name: "Demander à Sacha" }).click();
  await expect
    .poll(() => writes.find((w) => w.path === "ask_cover")?.body)
    .toEqual({ d: tomorrow, k: "soir", note: "Train en retard" });
});

test("assistant vocal : demande écrite, réponse lue et annulation", async ({
  page,
}) => {
  const uid = await signInFixture(page);
  await page.addInitScript(() => {
    const spoken: string[] = [];
    Object.defineProperty(window, "spoken", { value: spoken });
    Object.defineProperty(window, "speechSynthesis", {
      value: {
        cancel() {},
        speak(u: { text: string }) {
          spoken.push(u.text);
        },
      },
    });
  });
  const writes: { path: string; method: string; body: unknown; url: string }[] =
    [];
  await household(page, uid, {}, writes, (body) =>
    body.action === "voice"
      ? {
          reply: "J’ai ajouté des œufs à la liste.",
          done: ["Ajouté : œufs"],
          undo: [{ table: "groceries", id: "g1", op: "delete" }],
        }
      : { warnings: [] },
  );
  await page.goto("/");
  await page.getByRole("button", { name: "Parler à l’assistant" }).click();
  await page
    .getByPlaceholder("Ou écrivez votre demande")
    .fill("Ajoute des œufs");
  await page.getByRole("button", { name: "Envoyer" }).click();
  await expect(
    page.getByText("J’ai ajouté des œufs à la liste."),
  ).toBeVisible();
  expect(writes.find((w) => w.path === "family")?.body).toEqual({
    action: "voice",
    text: "Ajoute des œufs",
  });
  expect(
    await page.evaluate(
      () => (window as unknown as { spoken: string[] }).spoken,
    ),
  ).toEqual(["J’ai ajouté des œufs à la liste."]);
  await page.getByRole("button", { name: "Annuler" }).click();
  await expect
    .poll(() => writes.find((w) => w.path === "groceries")?.method)
    .toBe("DELETE");
  await expect(page.getByText("Annulé.")).toBeVisible();
});

test("infos : fiche de Hiro, codes masqués et papiers", async ({ page }) => {
  const uid = await signInFixture(page);
  const writes: { path: string; method: string; body: unknown; url: string }[] =
    [];
  await household(
    page,
    uid,
    {
      infos: [
        {
          id: "i1",
          section: "contacts",
          label: "Pédiatre",
          value: "Dr Martin",
          phone: "01 23 45 67 89",
          position: 0,
          updated_by: 2,
          updated_at: "2026-12-01T10:00:00Z",
        },
        {
          id: "i2",
          section: "tailles",
          label: "Poids",
          value: "9,4 kg",
          phone: null,
          position: 0,
          measured_on: "2026-12-15",
          updated_by: 1,
          updated_at: "2026-12-15T10:00:00Z",
        },
      ],
      info_history: [
        {
          id: "h1",
          info_id: "i2",
          value: "9 kg",
          measured_on: "2026-11-02",
        },
      ],
      codes: [
        {
          id: "c1",
          label: "Porte de l’immeuble",
          updated_at: "2026-12-01T10:00:00Z",
        },
      ],
    },
    writes,
    (body) => (body.action === "code" ? { value: "4521B" } : { warnings: [] }),
  );
  await page.goto("/#infos");
  await expect(
    page.getByRole("link", { name: "Appeler Pédiatre" }),
  ).toHaveAttribute("href", "tel:0123456789");
  await expect(page.getByText("Le 15 déc. 2026")).toBeVisible();
  await page.getByRole("button", { name: /^Poids/ }).click();
  await expect(page.getByLabel("Date de la mesure")).toHaveValue("2026-12-15");
  const history = page.getByRole("region", { name: "Historique" });
  await expect(history.getByText("9 kg")).toBeVisible();
  await expect(history.getByText("2 nov. 2026")).toBeVisible();
  await page.getByLabel("Détail").fill("9,6 kg");
  await expect(page.getByLabel("Date de la mesure")).toHaveValue(today());
  await page.getByRole("button", { name: "Enregistrer" }).click();
  await expect
    .poll(() => writes.find((w) => w.path === "infos")?.body)
    .toMatchObject({ value: "9,6 kg", measured_on: today() });
  await page.getByRole("button", { name: "Maison et papiers" }).click();
  await expect(page.getByText("••••••")).toBeVisible();
  await expect(page.getByText("4521B")).toBeHidden();
  await page
    .getByRole("button", { name: "Afficher Porte de l’immeuble" })
    .click();
  await expect(page.getByText("4521B")).toBeVisible();
  expect(writes.find((w) => w.path === "family")?.body).toEqual({
    action: "code",
    op: "reveal",
    id: "c1",
  });
});
