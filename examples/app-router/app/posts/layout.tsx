import Link from 'next/link';
import { Counter } from '../counter';

export default function PostsLayout({ children }: { children: unknown }) {
  return (
    <section>
      <nav aria-label="Posts">
        <Link href="/posts/first">First</Link>
        <Link href="/posts/second">Second</Link>
        <Counter label="Posts count" />
      </nav>
      {children}
    </section>
  );
}
