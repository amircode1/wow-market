/**
 * The route-level loading state.
 *
 * Next.js shows this while a route segment streams in. It matches the
 * dashboard's skeleton style so the transition does not jump.
 */
export default function Loading() {
  return (
    <div className="container mx-auto px-4 py-8">
      <div className="animate-pulse">
        <div className="mb-6 h-8 w-64 rounded bg-surface" />
        <div className="mb-4 h-4 w-96 max-w-full rounded bg-surface" />
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-4">
          {[...Array(4)].map((_, index) => (
            <div key={index} className="h-24 rounded-lg bg-surface" />
          ))}
        </div>
        <div className="mt-6 space-y-2">
          {[...Array(6)].map((_, index) => (
            <div key={index} className="h-12 rounded bg-surface" />
          ))}
        </div>
      </div>
    </div>
  );
}
