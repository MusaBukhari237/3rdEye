"use client";

export default function AppError({ reset }: { error: Error; reset: () => void }) {
  return (
    <div role="alert" className="grid h-full place-items-center p-6 text-center">
      <div>
        <p className="mb-3 font-semibold">Something broke on this page.</p>
        <button type="button" className="btn btn-primary" onClick={reset}>
          Try again
        </button>
      </div>
    </div>
  );
}
