import Link from 'next/link';
import { Counter } from './counter';
import './style.css';

export default function RootLayout({ children }: { children: unknown }) {
  return (
    <html lang="en">
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>Rack App Router</title>
      </head>
      <body>
        <header>
          <Link className="wordmark" href="/">Rack</Link>
          <nav aria-label="Main navigation">
            <Link href="/posts/first">Post</Link>
            <Link href="/about">About</Link>
            <Link href="/broken">Error demo</Link>
          </nav>
          <Counter label="Layout count" />
        </header>
        <main>{children}</main>
      </body>
    </html>
  );
}
