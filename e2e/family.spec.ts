import { test, expect, type Page } from "@playwright/test";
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

test("arrêter la voix puis quitter la discussion interrompt la lecture", async ({
  page,
}) => {
  const uid = await signInFixture(page);
  await page.addInitScript(() =>
    Object.defineProperty(window, "speechSynthesis", {
      value: {
        speak() {
          document.body.dataset.speaking = "yes";
        },
        cancel() {
          document.body.dataset.speaking = "no";
        },
      },
    }),
  );
  await page.route("https://fixture.supabase.co/**", async (r) => {
    const tables: Record<string, unknown> = {
      join_family: 1,
      planning_context: { initialized: true },
      members: [{ uid, seat: 1, name: "Camille" }],
      settings: {
        revision: 0,
        days: [1],
        matin: "08:00",
        soir: "17:00",
        minutes: 15,
      },
      messages: [
        { id: "fixture", seat: 1, assistant: true, body: "Réponse fictive." },
      ],
    };
    await r.fulfill({
      json: tables[new URL(r.request().url()).pathname.split("/").pop()!] ?? [],
    });
  });
  await page.goto("/#discussion");
  const read = page.getByRole("button", { name: "Lire la réponse" });
  await read.click();
  await expect(page.locator("body")).toHaveAttribute("data-speaking", "yes");
  await page.getByRole("button", { name: "Arrêter la lecture" }).click();
  await expect(page.locator("body")).toHaveAttribute("data-speaking", "no");
  await read.click();
  await page.getByRole("link", { name: "Planning", exact: true }).click();
  await expect(page.locator("body")).toHaveAttribute("data-speaking", "no");
});
