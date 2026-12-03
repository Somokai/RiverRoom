import { expect, test, type Page } from '@playwright/test';
import { DEFAULT_SETTINGS, type Command, type Identity, type RoomView } from '../../src/shared/model';

async function setup(page: Page, origin: string) {
  const signedIn = await page.request.post('/api/auth/guest', { headers: { Origin: origin }, data: { name: 'Alert host' } });
  expect(signedIn.ok()).toBe(true);
  const user: Identity = (await signedIn.json()).user;
  const created = await page.request.post('/api/rooms', {
    headers: { Origin: origin, 'X-CSRF-Token': user.csrf },
    data: { name: 'Private alert table', buyIn: 10000, commandId: crypto.randomUUID(),
      settings: { ...DEFAULT_SETTINGS, autoDeal: false, turnSeconds: 120 } },
  });
  expect(created.ok()).toBe(true);
  let room: RoomView = (await created.json()).room;
  const send = async (command: Command) => {
    room = (await (await page.request.get(`/api/rooms/${room.id}`)).json()).room;
    const response = await page.request.post(`/api/rooms/${room.id}/commands`, {
      headers: { Origin: origin, 'X-CSRF-Token': user.csrf },
      data: { expectedVersion: room.version, commandId: crypto.randomUUID(), command },
    });
    expect(response.ok(), await response.text()).toBe(true);
    room = (await response.json()).room;
    return room;
  };
  await send({ type: 'add_bot' });
  await page.goto(`/?table=${room.id}`);
  await expect(page.locator('.game-nav-center')).toHaveText('LIVE TABLE');
  return { send, user, id: room.id };
}

test('turn attention follows focus and authoritative turns, without duplicate or private desktop messages', async ({ page, baseURL }) => {
  await page.addInitScript(() => {
    const probe = { focused: true, hidden: false, requests: 0, permission: 'default' as NotificationPermission,
      alerts: [] as Array<{ title: string; body: string; closed: boolean }> };
    Object.defineProperty(window, 'alertProbe', { value: probe });
    document.hasFocus = () => probe.focused;
    Object.defineProperty(document, 'visibilityState', { get: () => probe.hidden ? 'hidden' : 'visible' });
    Object.defineProperty(window, 'Notification', { value: class {
      static get permission() { return probe.permission; }
      static async requestPermission() { probe.requests++; probe.permission = 'granted'; return probe.permission; }
      onclick: (() => void) | null = null;
      onerror: (() => void) | null = null;
      record: { title: string; body: string; closed: boolean };
      constructor(title: string, options: NotificationOptions) {
        this.record = { title, body: options.body ?? '', closed: false }; probe.alerts.push(this.record);
      }
      close() { this.record.closed = true; }
    } });
  });
  const probe = () => page.evaluate(() => (window as typeof window & {
    alertProbe: { requests: number; alerts: Array<{ title: string; body: string; closed: boolean }> };
  }).alertProbe);
  const focus = async (focused: boolean, hidden = false) => page.evaluate(({ focused, hidden }) => {
    const state = (window as typeof window & { alertProbe: { focused: boolean; hidden: boolean } }).alertProbe;
    state.focused = focused; state.hidden = hidden;
    window.dispatchEvent(new Event(focused ? 'focus' : 'blur'));
    document.dispatchEvent(new Event('visibilitychange'));
  }, { focused, hidden });
  const fixture = await setup(page, baseURL!);
  const title = await page.title();
  await fixture.send({ type: 'pause', value: true });
  await page.getByRole('button', { name: 'Enable desktop turn notifications', exact: true }).click();
  expect((await probe()).requests).toBe(1);
  await fixture.send({ type: 'pause', value: false });
  await fixture.send({ type: 'deal' });
  await expect(page.locator('.action-console')).toHaveClass(/your-turn/);
  await expect(page.locator('.turn-heading')).toHaveAttribute('aria-live', 'polite');
  expect((await probe()).alerts).toHaveLength(0);
  await focus(false);
  await expect.poll(async () => (await probe()).alerts.length).toBe(1);
  await expect(page).toHaveTitle('Your turn! - RiverRoom');
  await expect(page).toHaveTitle(title);
  await expect(page).toHaveTitle('Your turn! - RiverRoom');
  expect((await probe()).alerts[0]).toMatchObject({
    title: 'Your turn - RiverRoom', body: 'Return to the table to choose your action.', closed: false,
  });
  await fixture.send({ type: 'chat', message: 'A snapshot must not replay turn notifications' });
  await focus(false, true);
  expect((await probe()).alerts).toHaveLength(1);
  await focus(true);
  await expect(page).toHaveTitle(title);
  expect((await probe()).alerts[0]!.closed).toBe(true);
  await focus(false, true);
  expect((await probe()).alerts).toHaveLength(1);
  await fixture.send({ type: 'pause', value: true });
  await expect(page).toHaveTitle(title);
  await expect(page.locator('.action-console')).not.toHaveClass(/your-turn/);
  await fixture.send({ type: 'pause', value: false });
  await expect.poll(async () => (await probe()).alerts.length).toBe(2);
  await focus(true);
  await page.getByRole('button', { name: 'Disable desktop turn notifications', exact: true }).click();
  await focus(false, true);
  await fixture.send({ type: 'pause', value: true });
  await fixture.send({ type: 'pause', value: false });
  await expect(page).toHaveTitle('Your turn! - RiverRoom');
  expect((await probe()).alerts).toHaveLength(2);
  await focus(true);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  expect(await page.locator('.turn-heading').evaluate(element => getComputedStyle(element, '::before').animationName)).toBe('none');
  await fixture.send({ type: 'act', action: 'fold' });
  await expect(page.locator('.action-console')).not.toHaveClass(/your-turn/);
  await expect(page).toHaveTitle(title);
  await page.context().setOffline(true);
  await expect(page.locator('.connection-banner')).toBeVisible();
  await focus(false, true);
  await expect(page).toHaveTitle(title);
  await page.context().setOffline(false);
  await focus(true);
  await expect(page.locator('.game-nav-center')).toHaveText('LIVE TABLE');
  await page.getByRole('button', { name: 'Back to your sessions', exact: true }).click();
  await expect(page).toHaveTitle(title);
});

for (const mode of ['denied', 'unsupported'] as const) {
  test(`desktop notification ${mode} leaves non-permission alerts available`, async ({ page, baseURL }) => {
    await page.addInitScript(mode => {
      if (mode === 'unsupported') Object.defineProperty(window, 'Notification', { value: undefined });
      else Object.defineProperty(window, 'Notification', { value: class {
        static permission = 'denied';
        static requestPermission() { throw new Error('Must not reprompt denied permission'); }
      } });
    }, mode);
    await setup(page, baseURL!);
    await page.getByRole('button', { name: 'Enable desktop turn notifications', exact: true }).click();
    await expect(page.getByRole('alert')).toContainText(mode === 'denied' ? 'not allowed' : 'unavailable');
    await expect(page.getByRole('button', { name: 'Enable turn sounds', exact: true })).toBeVisible();
  });
}
