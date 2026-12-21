import { Link } from 'react-router-dom';
import { Compass } from 'lucide-react';

export default function NotFound() {
  return (
    <div className="surface mx-auto mt-10 flex max-w-lg flex-col items-center gap-3 p-8 text-center">
      <span className="flex h-11 w-11 items-center justify-center rounded-full border border-accent/30 bg-accent/10 text-accent">
        <Compass className="h-5 w-5" aria-hidden />
      </span>
      <p className="overline">Error 404</p>
      <h1 className="text-lg font-semibold">Console page not found</h1>
      <p className="text-sm leading-relaxed text-muted">The address does not match any console module. Return to Mission Control to continue.</p>
      <Link to="/" className="btn btn-primary mt-2">
        Back to Mission Control
      </Link>
    </div>
  );
}
