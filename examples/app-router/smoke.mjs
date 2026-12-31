import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const origin = process.argv[2] ?? 'http://127.0.0.1:3000';
const browser = await chromium.launch();

async function waitForHydration(page, label) {
  await page.waitForFunction(name => [...document.querySelectorAll('rack-island button')].some(button =>
    button.textContent === name && button.previousSibling?.nodeType === Node.COMMENT_NODE), label);
}

try {
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error));
  await page.goto(origin, { waitUntil: 'networkidle' });
  await waitForHydration(page, 'Layout count 0');
  await waitForHydration(page, 'Page count 10');
  await page.getByRole('button', { name: 'Layout count 0' }).click();
  await page.getByRole('button', { name: 'Layout count 1' }).waitFor();
  await page.getByRole('button', { name: 'Page count 10' }).click();
  await page.getByRole('button', { name: 'Page count 11' }).waitFor();
  const aboutPrefetch = page.waitForResponse(response => new URL(response.url()).pathname === '/about' &&
    response.request().headers().accept === 'application/x-rack-navigation');
  await page.getByRole('link', { name: 'About' }).hover();
  assert.equal((await aboutPrefetch).status(), 200);

  await page.getByRole('link', { name: 'Read the streamed post' }).click();
  await page.getByRole('status', { name: '' }).filter({ hasText: 'Loading post' }).waitFor();
  await page.getByRole('heading', { name: 'First post' }).waitFor();
  await waitForHydration(page, 'Posts count 0');
  await page.getByRole('button', { name: 'Posts count 0' }).click();
  await page.getByRole('button', { name: 'Posts count 1' }).waitFor();

  await page.getByRole('link', { name: 'Second' }).click();
  await page.getByRole('heading', { name: 'Second post' }).waitFor();
  await page.getByRole('button', { name: 'Posts count 1' }).waitFor();
  await page.getByRole('link', { name: 'About' }).click();
  await page.getByRole('heading', { name: 'About' }).waitFor();
  await page.getByRole('button', { name: 'Layout count 1' }).waitFor();
  await page.goBack();
  await page.getByRole('heading', { name: 'Second post' }).waitFor();
  await page.getByRole('button', { name: 'Layout count 1' }).waitFor();

  await page.getByRole('link', { name: 'Error demo' }).click();
  await page.getByRole('heading', { name: 'Something went wrong' }).waitFor();
  await page.getByRole('button', { name: 'Try again' }).waitFor();

  const missing = await fetch(new URL('/missing', origin));
  assert.equal(missing.status, 404);
  assert.match(await missing.text(), /Page not found/);

  const streamed = await fetch(new URL('/posts/first', origin));
  const reader = streamed.body.getReader();
  const decoder = new TextDecoder();
  const first = decoder.decode((await reader.read()).value, { stream: true });
  assert.match(first, /Loading post/);
  assert.doesNotMatch(first, /First post/);
  let rest = '';
  for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
    rest += decoder.decode(chunk.value, { stream: true });
  }
  assert.match(rest + decoder.decode(), /First post/);

  await page.goto(new URL('/posts/first', origin).href, { waitUntil: 'networkidle' });
  await page.getByRole('heading', { name: 'First post' }).waitFor();
  await waitForHydration(page, 'Layout count 0');
  await page.getByRole('button', { name: 'Layout count 0' }).click();
  await page.getByRole('button', { name: 'Layout count 1' }).waitFor();
  assert.deepEqual(errors, []);
  console.log(`App Router smoke test passed at ${origin}`);
} finally {
  await browser.close();
}
