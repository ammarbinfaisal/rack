import Link from 'next/link';
import { Counter } from './counter';

export default function Home() {
  return (
    <section>
      <h1>Rack App Router</h1>
      <p>The layout counter keeps its value as you move between routes.</p>
      <Counter label="Page count" start={10} />
      <p><Link href="/posts/first" prefetch={false}>Read the streamed post</Link></p>
    </section>
  );
}
