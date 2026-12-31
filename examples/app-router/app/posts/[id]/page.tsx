import { notFound } from 'next/navigation';

export default async function Post({ params }: { params: { id: string } }) {
  const { id } = await params;
  if (id !== 'first' && id !== 'second') notFound();
  await new Promise(resolve => setTimeout(resolve, 400));
  return (
    <article>
      <h1>{id === 'first' ? 'First post' : 'Second post'}</h1>
      <p>The server streamed this article after its loading state.</p>
    </article>
  );
}
