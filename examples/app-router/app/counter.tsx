'use client';

import { useState } from 'rack';

export function Counter({ label, start = 0 }: { label: string; start?: number }) {
  const [count, setCount] = useState(start);
  return <button type="button" onClick={() => setCount(value => value + 1)}>{label} {count}</button>;
}
