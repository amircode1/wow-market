import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { Compass } from 'lucide-react';

/** The 404 page. */
export default function NotFound() {
  return (
    <div className="container mx-auto flex min-h-[60vh] flex-col items-center justify-center px-4 py-16 text-center">
      <div className="mb-4 rounded-full bg-surface p-4">
        <Compass className="h-8 w-8 text-text-secondary" />
      </div>
      <h1 className="mb-2 text-2xl font-bold">Page not found</h1>
      <p className="mb-6 max-w-md text-text-secondary">
        The page you are looking for does not exist. It may have been moved, or the link
        may be out of date.
      </p>
      <div className="flex gap-3">
        <Button asChild>
          <Link href="/">Go home</Link>
        </Button>
        <Button variant="outline" asChild>
          <Link href="/items">Browse Items</Link>
        </Button>
      </div>
    </div>
  );
}
