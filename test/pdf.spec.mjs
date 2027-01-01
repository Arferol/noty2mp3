import { test, expect } from "@playwright/test";

// Vykreslí PDF stejnou funkcí jako aplikace; ink = podíl tmavých bodů v horní čtvrtině první strany, kde jsou noty.
const render = (page, name) => page.evaluate(async (name) => {
  const { pdfToPngs } = await import("/pages.js");
  const blob = await (await fetch(`/fixtures/${name}`)).blob();
  const pages = await pdfToPngs(new File([blob], name));
  const bmp = await createImageBitmap(new Blob([pages[0].png]));
  const c = document.createElement("canvas"); c.width = bmp.width; c.height = bmp.height >> 2;
  const g = c.getContext("2d"); g.drawImage(bmp, 0, 0);
  const d = g.getImageData(0, 0, c.width, c.height).data; let ink = 0;
  for (let i = 0; i < d.length; i += 4) if (d[i] < 128) ink++;
  return { count: pages.length, total: pages.total, ink: ink / (c.width * c.height) };
}, name);

test.beforeEach(({ page }) => page.goto("/ukazka.jpg"));

for (const kind of ["ccitt", "jbig2", "jpx"]) {
  test(`noty vložené do PDF jako obrázek ${kind} jsou vidět`, async ({ page }) => {
    const vector = await render(page, "vektorove.pdf");
    const image = await render(page, `obrazek-${kind}.pdf`);
    expect(image.ink).toBeGreaterThan(vector.ink * 0.8);
  });
}

test("stránka s jedinou osnovou není považována za prázdnou", async ({ page }) => {
  expect((await render(page, "jedna-osnova.pdf")).count).toBe(1);
});

test("rozpoznání prázdného plátna", async ({ page }) => {
  const r = await page.evaluate(async () => {
    const { isBlank } = await import("/pages.js");
    const c = document.createElement("canvas"); c.width = 2480; c.height = 3508;
    const g = c.getContext("2d"); g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height);
    const empty = isBlank(c);
    // půl řádku jedné osnovy s tenkými linkami
    g.fillStyle = "#000"; for (let i = 0; i < 5; i++) g.fillRect(200, 300 + i * 21, 1000, 3);
    return [empty, isBlank(c)];
  });
  expect(r).toEqual([true, false]);
});

test("u dlouhého PDF je znát, kolik stran zbylo", async ({ page }) => {
  expect(await render(page, "14-stran.pdf")).toMatchObject({ count: 12, total: 14 });
});
