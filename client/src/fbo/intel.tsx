import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Save, CheckCheck } from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import { FBO_INTEL_FIELDS, FBO_LIMITS, intelStaleDays, type FboIntel } from "@shared/fbo";
import { api, get, fboQuery } from "./api";
import { useMe } from "./App";
import { Card, PageHeader, Spinner, areaCls, btn, btnPrimary, fmtDate, Counter } from "./ui";

type Conflict = { field: string; value: string; updatedBy: string; updatedAt: number };
const DAY = 86400000;

export function IntelPage() {
  const { me } = useMe();
  const { data, isLoading } = useQuery<FboIntel>({ queryKey: ["/api/fbo/intel"], queryFn: get("/api/fbo/intel") });
  const [f, setF] = useState<Record<string, string>>({});
  // when each field was loaded into this editor, so a teammate's newer save isn't overwritten without warning
  const [seen, setSeen] = useState<Record<string, number>>({});
  const [conflicts, setConflicts] = useState<Record<string, Conflict>>({});
  const { toast } = useToast();
  useEffect(() => {
    if (!data) return;
    setF((cur) => Object.fromEntries(FBO_INTEL_FIELDS.map((x) => [x.key, conflicts[x.key] ? cur[x.key] ?? "" : data[x.key]?.value || ""])));
    setSeen((cur) => Object.fromEntries(FBO_INTEL_FIELDS.map((x) => [x.key, conflicts[x.key] ? cur[x.key] ?? 0 : data[x.key]?.updatedAt || 0])));
  }, [data]); // eslint-disable-line react-hooks/exhaustive-deps
  const dirtyKeys = useMemo(() => (data ? FBO_INTEL_FIELDS.filter((x) => (f[x.key] || "") !== (data[x.key]?.value || "")).map((x) => x.key) : []), [f, data]);
  const dirty = dirtyKeys.length > 0;
  const save = useMutation({
    mutationFn: () => api<{ changed: string[]; conflicts?: Conflict[] }>("PUT", "/api/fbo/intel", { ...Object.fromEntries(dirtyKeys.map((k) => [k, f[k] || ""])), _seen: Object.fromEntries(dirtyKeys.map((k) => [k, seen[k] || 0])) }),
    onSuccess: (r) => {
      const c = Object.fromEntries((r.conflicts || []).map((x) => [x.field, x]));
      setConflicts(c);
      fboQuery.invalidateQueries({ queryKey: ["/api/fbo/intel"] }); fboQuery.invalidateQueries({ queryKey: ["/api/fbo/stats"] });
      if (r.conflicts?.length) toast({ title: "A teammate changed some of this", description: "Their version is shown under each field. Save again to replace it with yours.", variant: "destructive" });
      else toast({ title: r.changed.length ? "Saved" : "No changes", description: r.changed.length ? "Live on your crew page." : undefined });
    },
    onError: (e: Error) => toast({ title: e.message, variant: "destructive" }),
  });
  // "Still correct": re-date lines without editing them
  const confirm = useMutation({
    mutationFn: (fields: string[]) => api<{ confirmed: string[] }>("POST", "/api/fbo/intel/confirm", { fields }),
    onSuccess: (r) => { fboQuery.invalidateQueries({ queryKey: ["/api/fbo/intel"] }); toast({ title: r.confirmed.length > 1 ? `Marked ${r.confirmed.length} items as checked today` : "Marked as checked today" }); },
    onError: (e: Error) => toast({ title: e.message, variant: "destructive" }),
  });
  // a conflict is resolved by saving again: the editor now knows about the teammate's version
  const keepMine = (k: string) => { setSeen({ ...seen, [k]: conflicts[k].updatedAt }); };
  useEffect(() => { for (const k of Object.keys(conflicts)) if (seen[k] !== conflicts[k].updatedAt) keepMine(k); }, [conflicts]); // eslint-disable-line react-hooks/exhaustive-deps
  const groups = Array.from(new Set(FBO_INTEL_FIELDS.map((x) => x.group)));
  const filled = FBO_INTEL_FIELDS.filter((x) => data?.[x.key]?.value);
  const stale = (k: string) => { const t = data?.[k]?.updatedAt || 0; return !!t && Date.now() - t > intelStaleDays(k) * DAY; };
  if (isLoading) return <Spinner />;
  return (
    <>
      <PageHeader title="FBO intel" sub={<>What crews want to know about your FBO. It shows on your page labeled <b>Provided by {me.account.name}</b>, with the date each line was last checked. Leave anything blank to hide it.</>}
        actions={<>
          {filled.length > 0 && <button className={btn} disabled={confirm.isPending || dirty} title={dirty ? "Save your changes first" : undefined} onClick={() => confirm.mutate(filled.map((x) => x.key))} data-testid="button-confirm-all-intel"><CheckCheck className="h-4 w-4" />All still correct</button>}
          <button className={btnPrimary} disabled={!dirty || save.isPending} onClick={() => save.mutate()} data-testid="button-save-intel">{save.isPending ? <Spinner /> : <Save className="h-4 w-4" />}Save changes</button>
        </>} />
      {filled.some((x) => stale(x.key)) && (
        <p className="mb-4 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm" data-testid="text-intel-stale">
          Some lines haven't been checked in a while, so crews see "may be out of date" next to them. Update them, or tap <b>Still correct</b>.
        </p>
      )}
      <div className="space-y-4">
        {groups.map((g) => (
          <Card key={g}>
            <p className="mb-3 text-sm font-semibold">{g}</p>
            <div className="grid gap-4 md:grid-cols-2">
              {FBO_INTEL_FIELDS.filter((x) => x.group === g).map((x) => {
                const cur = data?.[x.key]; const old = stale(x.key); const c = conflicts[x.key];
                return (
                  <div key={x.key} className="space-y-1">
                    <label className="block space-y-1">
                      <span className="flex items-baseline justify-between gap-2 text-xs font-medium text-muted-foreground"><span>{x.label}</span>{cur?.updatedAt ? <span className={old ? "text-[11px] font-semibold text-amber-700 dark:text-amber-400" : "text-[11px] font-normal"} data-testid={`text-intel-when-${x.key}`}>{old ? "May be out of date · " : ""}Checked {fmtDate(cur.updatedAt)}{cur.updatedBy ? ` by ${cur.updatedBy}` : ""}</span> : null}</span>
                      <textarea className={areaCls} rows={Math.min(10, Math.max(2, (f[x.key] || "").split("\n").length + Math.floor((f[x.key] || "").length / 60)))} value={f[x.key] || ""} maxLength={FBO_LIMITS.intel} placeholder={x.hint} onChange={(e) => setF({ ...f, [x.key]: e.target.value })} data-testid={`input-intel-${x.key}`} />
                    </label>
                    <div className="flex items-center justify-between gap-2">
                      {cur?.value && !dirtyKeys.includes(x.key) ? <button type="button" className="text-xs font-medium text-muted-foreground underline-offset-2 hover:underline" disabled={confirm.isPending} onClick={() => confirm.mutate([x.key])} data-testid={`button-confirm-intel-${x.key}`}>Still correct</button> : <span />}
                      {(f[x.key] || "").length > 200 && <Counter value={f[x.key] || ""} max={FBO_LIMITS.intel} />}
                    </div>
                    {c && <p className="rounded-md bg-destructive/10 px-2 py-1.5 text-xs" data-testid={`text-intel-conflict-${x.key}`}><b>{c.updatedBy || "A teammate"}</b> saved this at {fmtDate(c.updatedAt)}: "{c.value.slice(0, 200)}{c.value.length > 200 ? "…" : ""}". Save again to replace it with yours, or <button type="button" className="underline" onClick={() => { setF({ ...f, [x.key]: c.value }); const n = { ...conflicts }; delete n[x.key]; setConflicts(n); setSeen({ ...seen, [x.key]: c.updatedAt }); }}>use theirs</button>.</p>}
                  </div>
                );
              })}
            </div>
          </Card>
        ))}
      </div>
      <p className="mt-4 text-xs text-muted-foreground">Crews can still post their own FBO intel in the crew app. Yours is shown separately, so crews know where each piece came from. Keep gate and door codes off this page, since anyone with the link can see it.</p>
      {dirty && <div className="sticky bottom-4 mt-4 flex justify-end"><button className={btnPrimary + " shadow-lg"} disabled={save.isPending} onClick={() => save.mutate()}>Save changes</button></div>}
    </>
  );
}
