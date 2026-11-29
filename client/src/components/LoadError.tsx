// A failed request is not "nothing here" (audit WD-19): say it didn't load and offer a retry.
import { AlertTriangle, RefreshCw } from "lucide-react";

export function LoadError({ what = "this", onRetry, testId = "load-error" }: { what?: string; onRetry?: () => void; testId?: string }) {
  return (
    <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-destructive/40 bg-destructive/5 p-4 text-sm" data-testid={testId}>
      <p className="flex items-center gap-2"><AlertTriangle className="h-4 w-4 shrink-0 text-destructive" />Couldn't load {what}. Check your connection and try again.</p>
      {onRetry && <button type="button" onClick={onRetry} className="inline-flex h-9 items-center gap-1.5 rounded-full border border-border px-3 text-xs font-semibold hover-elevate" data-testid={`${testId}-retry`}><RefreshCw className="h-3.5 w-3.5" />Try again</button>}
    </div>
  );
}
