#!/usr/bin/env node
import { register } from 'tsx/esm/api';

register();

try {
  const { main } = await import('./cli.ts');
  await main();
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
