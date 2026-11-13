import { expect, test } from '@playwright/test';

for (const width of [320, 390, 1200]) {
  test(`shared login and registration form has stacked, spaced fields at ${width}px`, async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width, height: 844 });
    await page.route('**/v1/auth/session', (route) =>
      route.fulfill({ status: 401, json: {} }),
    );
    await page.goto('/');
    const username = page.getByLabel('Benutzername');
    const password = page.getByLabel('Passwort', { exact: true });
    await expect(username).toBeVisible();
    const fields = await page.locator('form label').evaluateAll((labels) =>
      labels.map((label) => {
        const text = [...label.childNodes].find(
          (node) =>
            node.nodeType === Node.TEXT_NODE && node.textContent?.trim(),
        )!;
        const range = document.createRange();
        range.selectNodeContents(text);
        const caption = range.getBoundingClientRect();
        const input = label.querySelector('input')!.getBoundingClientRect();
        return {
          caption: caption.toJSON() as { x: number; bottom: number },
          input: input.toJSON() as {
            x: number;
            y: number;
            width: number;
            right: number;
            bottom: number;
            height: number;
          },
        };
      }),
    );
    expect(fields).toHaveLength(2);
    for (const field of fields) {
      expect(field.input.y - field.caption.bottom).toBeGreaterThanOrEqual(6);
      expect(field.input.x).toBeCloseTo(field.caption.x, 0);
      expect(field.input.height).toBeGreaterThanOrEqual(44);
      expect(field.input.right).toBeLessThanOrEqual(width - 16);
      expect(field.input.width).toBeLessThanOrEqual(420);
    }
    expect(
      fields[1]!.caption.bottom - fields[0]!.input.bottom,
    ).toBeGreaterThanOrEqual(24);
    expect(fields[0]!.input.x).toBe(fields[1]!.input.x);
    expect(fields[0]!.input.width).toBe(fields[1]!.input.width);
    const login = page.getByRole('button', { name: 'Anmelden', exact: true });
    const register = page.getByRole('button', {
      name: 'Registrieren',
      exact: true,
    });
    const loginBox = (await login.boundingBox())!;
    const registerBox = (await register.boundingBox())!;
    expect(loginBox.y - fields[1]!.input.bottom).toBeGreaterThanOrEqual(16);
    expect(registerBox.x - loginBox.x - loginBox.width).toBeGreaterThanOrEqual(
      8,
    );
    expect(loginBox.height).toBeGreaterThanOrEqual(44);
    expect(registerBox.height).toBeGreaterThanOrEqual(44);
    for (const button of [login, register]) {
      await expect(button).toHaveCSS('box-shadow', 'none');
    }
    await expect(register).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    await expect(page.locator('main')).toHaveJSProperty(
      'scrollWidth',
      await page.locator('main').evaluate((element) => element.clientWidth),
    );
    await username.fill('layout-test');
    await password.fill('example-only-password');
    await expect(register).toBeEnabled();
    await username.click();
    await expect(username).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(password).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(login).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(register).toBeFocused();
    await register.blur();
    await page.screenshot({
      path: testInfo.outputPath(`auth-form-${width}.png`),
    });
  });
}
