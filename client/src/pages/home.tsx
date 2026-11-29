import { GuestLock, countGuestSearch, guestSearches } from "@/lib/guest";
import { LoadError } from "@/components/LoadError";
import { useIsMobile } from "@/hooks/use-mobile";
import { createContext, lazy, Suspense, useContext, useEffect, useMemo, useRef, useState } from "react";
import { GuestJoinPrompt } from "@/lib/guestPrompt";
import { useQuery } from "@tanstack/react-query";
import { Link, useLocation } from "wouter";
import { ArrowLeft, ArrowRight, Map as MapIcon, SlidersHorizontal, ChevronDown, MapPin, Clock, Search, Plus, X, ChevronRight, Lightbulb, ShieldCheck, List, Sparkles, Trophy, LocateFixed, Loader2, Utensils, Flame } from "lucide-react";
import type { Highlights } from "@shared/highlights";
import { TIME_BUCKETS, type Category, type SpotWithStats, type Airport } from "@shared/schema";
import { apiRequest, IS_STATIC } from "@/lib/queryClient";
import { CAT_META, fmtMinutes, totalMinutes, parseTags, Stars, AdBanner, Chip, VetBadge, GoAroundBadge } from "@/lib/ui";
import { FavoriteButton } from "@/lib/favorites";
import { CUISINES, cuisinesOf, cuisineLabel } from "@shared/cuisine";
import { ACTIVITIES, activitiesOf, activityLabel } from "@shared/activities";
import { COST_LABELS, PACES, costOptions, costRange, costText, paceLabel, paceOf, paceMatches, type PaceId } from "@shared/cost";
import { CostChoice } from "@/lib/costChip";
import { PROGRAMS, programOf, type ProgramId } from "@shared/loyalty";
import { VisitReminder } from "@/lib/visits";
import { useTrip, useCategories, useRentalCars } from "@/lib/experience";
import { RampChecks, RampHotList } from "@/lib/rampChecks";
import { TodayCard } from "./todayCard";
import { AiAddedTag, fboRecTagFor, PickTag, AiPicksPanel, MoreAiPlaces, ProgramChip, useMyPrograms, useCachedAiPicks, AiCard } from "@/lib/aiPicks";
import { getPosition, type NearAirport } from "@/lib/geo";
import { useToast } from "@/hooks/use-toast";
import { trustScore } from "@shared/vetting";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

type SearchState = {
  category: Category | null;
  route: string;
  time: string | null;
  pace: PaceId | null;
  /** food type (pizza, BBQ…), eat only */
  food: string | null;
  /** type of thing to do (golf, fishing…), do only */
  act: string | null;
  /** hotel rewards program (Hilton, Marriott…), stay only */
  rewards: ProgramId | null;
  cost: number | null;
  sort: "trusted" | "rating" | "close" | "new";
  vettedOnly: boolean;
  /** All, crew-rated listings only, or only listings AI added from briefings (the filter shows when any are in the results) */
  source: "all" | "crew" | "fbo" | "ai";
  /** true = user chose to scroll through everything instead of searching a route */
  browse: boolean;
  /** results as a list or on the map */
  view: "list" | "map";
  /** map: open this listing's card (from "See on map" links) */
  focus: number | null;
};
const SearchCtx = createContext<[SearchState, (p: Partial<SearchState>) => void]>([
  { category: null, route: "", time: null, pace: null, food: null, act: null, rewards: null, cost: null, sort: "trusted", vettedOnly: false, source: "all", browse: false, view: "list", focus: null },
  () => {},
]);
export function SearchProvider({ children }: { children: React.ReactNode }) {
  const [s, set] = useState<SearchState>({ category: null, route: "", time: null, pace: null, food: null, act: null, rewards: null, cost: null, sort: "trusted", vettedOnly: false, source: "all", browse: false, view: "list", focus: null });
  return <SearchCtx.Provider value={[s, (p) => set((o) => ({ ...o, ...p }))]}>{children}</SearchCtx.Provider>;
}
export const useSearch = () => useContext(SearchCtx);

const SpotsMap = lazy(() => import("@/lib/spotsMap"));

type SearchResp = { legs: { code: string; airport: Airport | null }[]; spots: SpotWithStats[]; guestLimited?: boolean };

/** Distance for "Closest": a listing saved without a distance or a map pin (stored as 0) sorts last, not first. FBOs sit on the field. */
const distKey = (x: SpotWithStats) => x.milesFromField == null || (x.milesFromField === 0 && x.lat == null && x.category !== "fbo") ? Infinity : x.milesFromField;

function useDebounced<T>(v: T, ms = 300) {
  const [d, setD] = useState(v);
  useEffect(() => {
    const t = setTimeout(() => setD(v), ms);
    return () => clearTimeout(t);
  }, [v, ms]);
  return d;
}

export default function Home() {
  const [s, set] = useSearch();
  const routeRef = useRef<HTMLInputElement>(null);
  const trip = useTrip();
  // phones ignore a focus() that isn't from a tap (no keyboard), so in the preview only focus the box on a computer
  const touch = typeof window !== "undefined" && window.matchMedia?.("(pointer: coarse)").matches;

  if (!s.category) return <Prompt onPick={(c) => { set({ category: c }); if (!(trip && touch)) setTimeout(() => routeRef.current?.focus(), 50); }} />;
  return <Results routeRef={routeRef} />;
}

function Prompt({ onPick }: { onPick: (c: Category) => void }) {
  const cats = useCategories(); const carsGate = useRentalCars();
  const [, set] = useSearch();
  const { data: hl } = useQuery<Highlights>({ queryKey: ["/api/highlights"] });
  const count = hl?.totals.spots ?? 0;
  const fields = hl?.totals.fields ?? 0;
  const trip = useTrip();
  return (
    <div className="space-y-6">
      <VisitReminder />
      {trip && <TodayCard />}
      <section className="pt-2">
        <p className="font-code text-xs text-primary tracking-[0.2em] uppercase">Crew-sourced layover intel</p>
        <h1 className="mt-3 text-xl font-semibold leading-tight sm:text-[1.75rem] sm:leading-[1.15]">
          Wheels down.
          <br />
          <span className="text-muted-foreground">What are you looking for?</span>
        </h1>
        <p className="mt-2 text-sm text-muted-foreground" data-testid="text-tagline">Free layover guide for business aviation crews. Food, things to do, hotels and FBOs, rated by crews who've been there.</p>
      </section>

      <div className="grid grid-cols-2 gap-3">
        {cats.map((c, i) => {
          const M = CAT_META[c];
          return (
            <button
              key={c}
              onClick={() => onPick(c)}
              data-testid={`button-category-${c}`}
              className={cn("group rounded-2xl border border-card-border bg-card p-4 text-left hover-elevate active-elevate-2 min-h-[120px] flex flex-col justify-between", cats.length % 2 === 1 && i === cats.length - 1 && "col-span-2 min-h-0 gap-3")}
            >
              <div className="flex items-center justify-between">
                <span className="grid h-10 w-10 place-items-center rounded-xl bg-primary/15 text-primary">
                  <M.icon className="h-5 w-5" />
                </span>
                <ArrowRight className="h-4 w-4 text-muted-foreground transition-transform group-hover:translate-x-0.5" />
              </div>
              <div>
                <p className="text-base font-semibold">{M.label}</p>
                <p className="text-xs text-muted-foreground">{M.prompt}{c === "car" && carsGate.adminOnly && <span className="ml-1.5 rounded bg-muted px-1 py-px text-[10px] font-semibold uppercase tracking-wide" data-testid="badge-cars-admin">Admin preview</span>}</p>
              </div>
            </button>
          );
        })}
      </div>

      {/* one quiet row: map, add, and the size of the guide */}
      <div className="flex items-center gap-2">
        <button type="button" onClick={() => set({ category: "eat", browse: true, route: "", view: "map", focus: null })} data-testid="button-map-home"
          className="inline-flex h-10 items-center gap-1.5 rounded-full border border-card-border bg-card px-4 text-sm font-semibold hover-elevate">
          <MapIcon className="h-4 w-4 text-primary" /> Map
        </button>
        <Link href="/add" data-testid="link-add-home" className="inline-flex h-10 items-center gap-1.5 rounded-full taxi-sign px-4 text-sm font-semibold hover-elevate">
          <Plus className="h-4 w-4" /> Add a spot
        </Link>
        {count > 0 && <p className="ml-auto text-right text-[11px] leading-tight text-muted-foreground" data-testid="text-count-spots"><span className="font-code font-bold text-foreground tabular">{count}</span> picks<br /><span className="font-code font-bold text-foreground tabular" data-testid="text-count-fields">{fields}</span> airfields</p>}
      </div>

      <SwitchRail hl={hl} limit={5} testId="rail-top" />

      <button type="button" onClick={() => set({ category: "eat", browse: true, route: "", view: "list" })} data-testid="button-browse-all-home"
        className="inline-flex items-center gap-1 text-sm font-medium text-primary">
        Browse all {count || ""} picks <ArrowRight className="h-3.5 w-3.5" />
      </button>

      <AdBanner slot="top" />
    </div>
  );
}

function BrowseButton({ onClick, testId, sub, title = "Browse everything" }: { count?: number; onClick: () => void; testId: string; sub: string; title?: string }) {
  return (
    <button onClick={onClick} data-testid={testId}
      className="w-full flex items-center justify-between rounded-2xl border border-card-border bg-card px-4 py-3.5 hover-elevate">
      <span className="flex items-center gap-3"><List className="h-4 w-4 text-primary shrink-0" />
        <span className="text-left"><span className="block text-sm font-semibold">{title}</span><span className="block text-xs text-muted-foreground">{sub}</span></span>
      </span>
      <ArrowRight className="h-4 w-4 text-muted-foreground shrink-0" />
    </button>
  );
}

const RAIL_KEY = "wheelsdown-rail";
const RAILS = [["top", "Top rated", Trophy], ["visited", "Most visited", Flame], ["newest", "Newest", Sparkles]] as const;
type RailId = (typeof RAILS)[number][0];
/** Highlights with a switch: Top rated, Most visited (ratings + check-ins) or Newest. Remembers the last choice. */
function SwitchRail({ hl, limit, what, testId }: { hl?: Highlights; limit: number; what?: string; testId: string }) {
  const [id, setId] = useState<RailId>(() => { try { const v = localStorage.getItem(RAIL_KEY) as RailId; return RAILS.some((r) => r[0] === v) ? v : "top"; } catch { return "top"; } });
  const pick = (v: RailId) => { setId(v); try { localStorage.setItem(RAIL_KEY, v); } catch { /* ignore */ } };
  const spots = hl ? (hl[id] || []).slice(0, limit) : undefined;
  const r = RAILS.find((x) => x[0] === id)!;
  const RIcon = r[2];
  return (
    <section className="space-y-2" data-testid={testId}>
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-sm font-semibold flex items-center gap-1.5"><RIcon className="h-4 w-4 text-primary" />{r[1]}{what ? ` ${what}` : id === "top" ? " by crews" : ""}</h2>
        <div className="inline-flex shrink-0 rounded-full border border-border p-0.5" role="tablist" aria-label="Highlights">
          {RAILS.map(([k, label]) => (
            <button key={k} type="button" role="tab" aria-selected={id === k} onClick={() => pick(k)} data-testid={`${testId}-tab-${k}`}
              className={cn("h-7 rounded-full px-2.5 text-[11px] font-semibold", id === k ? "bg-foreground text-background" : "text-muted-foreground hover:text-foreground")}>{label}</button>
          ))}
        </div>
      </div>
      {spots && spots.length === 0 ? <p className="text-xs text-muted-foreground" data-testid={`${testId}-empty`}>{id === "visited" ? "No ratings or check-ins here yet." : "Nothing here yet."}</p>
        : <Rail title="" icon={RIcon} spots={spots} testId={`${testId}-${id}`} bare />}
    </section>
  );
}

/** Horizontal strip of compact cards, used for highlights instead of dumping the whole catalog. */
function Rail({ title, icon: Icon, spots, testId, bare }: { title: string; icon: any; spots?: SpotWithStats[]; testId: string; bare?: boolean }) {
  if (spots && spots.length === 0) return null;
  return (
    <section className="space-y-2" data-testid={testId}>
      {!bare && <h2 className="text-sm font-semibold flex items-center gap-1.5"><Icon className="h-4 w-4 text-primary" />{title}</h2>}
      <div className="flex gap-3 overflow-x-auto no-scrollbar -mx-4 px-4 snap-x pb-1">
        {!spots && [0, 1, 2].map((i) => <Skeleton key={i} className="h-[132px] w-[220px] shrink-0 rounded-2xl" />)}
        {spots?.map((sp) => {
          const M = CAT_META[sp.category as Category];
          return (
            <Link key={sp.id} href={`/spot/${sp.id}`} data-testid={`${testId}-card-${sp.id}`}
              className="snap-start shrink-0 w-[220px] rounded-2xl border border-card-border bg-card p-3.5 hover-elevate flex flex-col gap-2">
              <div className="flex items-center justify-between gap-2">
                <span className="font-code text-[11px] font-bold taxi-sign rounded px-1.5 py-0.5">{sp.icao}</span>
                <span className="text-[11px] text-muted-foreground inline-flex items-center gap-1"><M.icon className="h-3 w-3" />{M.label}</span>
              </div>
              <p className="text-sm font-semibold leading-snug line-clamp-2">{sp.name}</p>
              <div className="mt-auto flex flex-col items-start gap-1.5">
                {sp.reviewCount ? <span className="text-xs inline-flex items-center gap-1"><Stars value={sp.avgRating ?? 0} size={12} /><span className="text-muted-foreground tabular">{sp.avgRating?.toFixed(1)} · {sp.reviewCount} {sp.reviewCount === 1 ? "rating" : "ratings"}</span></span> : <span className="text-xs text-muted-foreground whitespace-nowrap">No ratings yet</span>}
                <VetBadge vet={sp.vet} />
              </div>
            </Link>
          );
        })}
      </div>
    </section>
  );
}

function Results({ routeRef }: { routeRef: React.RefObject<HTMLInputElement> }) {
  const cats = useCategories();
  const [s, set] = useSearch();
  const tripR = useTrip();
  const cat = s.category!;
  const route = useDebounced(s.route.trim());
  const { data, isLoading, isError, refetch } = useQuery<SearchResp>({
    queryKey: ["/api/search", route],
    queryFn: async () => (await apiRequest("GET", `/api/search?route=${encodeURIComponent(route)}`)).json(),
  });

  // guest limits: count route searches this visit; after a few, the sign-up card asks a little louder
  const guestLimited = !!data?.guestLimited;
  const [guestN, setGuestN] = useState(() => guestSearches());
  const resolved = guestLimited && !!data?.legs?.length && data.legs.every((l) => l.airport) ? data.legs.map((l) => l.airport!.icao).join(" ") : "";
  useEffect(() => { if (resolved) setGuestN(countGuestSearch()); }, [resolved]);
  const showTime = cat === "do";
  const showPace = cat === "eat";
  const showCost = cat !== "fbo";
  const showRewards = cat === "stay";
  const bucket = TIME_BUCKETS.find((b) => b.id === s.time);
  const budget = s.cost != null && costOptions(cat).includes(s.cost) ? s.cost : null;
  const { toast } = useToast();
  const [locating, setLocating] = useState(false);
  async function nearMe() {
    setLocating(true);
    try {
      const pos = await getPosition();
      const near = (await (await apiRequest("GET", `/api/airports/nearest?lat=${pos.lat}&lon=${pos.lng}`)).json()) as NearAirport[];
      if (near[0]) { set({ route: near[0].icao }); toast({ title: `Nearest field: ${near[0].icao}`, description: `${near[0].name} · ${near[0].miles} mi away` }); }
      else toast({ title: "No airport found nearby", description: "Type the code instead." });
    } catch (e) {
      toast({ title: "Location unavailable", description: String((e as Error).message || e).replace(/^\d+: /, ""), variant: "destructive" });
    } finally { setLocating(false); }
  }

  const myPrograms = useMyPrograms();
  const hasAi = (data?.spots || []).some((x) => x.source === "ai" || x.source === "fbo" || !!x.fboRecs) || s.source !== "all";
  const hasAiOnly = (data?.spots || []).some((x) => x.source === "ai") || s.source === "ai";
  const hasFbo = (data?.spots || []).some((x) => x.source === "fbo" || !!x.fboRecs) || s.source === "fbo";
  const filtered = useMemo(() => {
    let list = (data?.spots || []).filter((x) => x.category === cat);
    if (showTime && bucket) list = list.filter((x) => totalMinutes(x) <= bucket.max);
    if (showPace && s.pace) list = list.filter((x) => paceMatches(paceOf(x), s.pace as PaceId));
    if (showCost && budget != null) list = list.filter((x) => x.cost != null && x.cost <= budget);
    if (s.vettedOnly) list = list.filter((x) => x.vet.level === "vetted");
    if (s.source === "ai") list = list.filter((x) => x.source === "ai");
    if (s.source === "crew") list = list.filter((x) => x.source !== "ai" && x.source !== "fbo");
    if (s.source === "fbo") list = list.filter((x) => x.source === "fbo" || !!x.fboRecs);
    if (showPace && s.food) list = list.filter((x) => cuisinesOf(x).includes(s.food!));
    if (showTime && s.act) list = list.filter((x) => activitiesOf(x).includes(s.act!));
    if (showRewards && s.rewards) list = list.filter((x) => programOf(x) === s.rewards);
    const sorters = {
      trusted: (a: SpotWithStats, b: SpotWithStats) => trustScore(b.vet) - trustScore(a.vet) || (b.avgRating ?? 0) - (a.avgRating ?? 0),
      rating: (a: SpotWithStats, b: SpotWithStats) => (b.avgRating ?? 0) - (a.avgRating ?? 0) || b.reviewCount - a.reviewCount,
      close: (a: SpotWithStats, b: SpotWithStats) => distKey(a) - distKey(b), // unknown distance goes last (audit WD-32)
      new: (a: SpotWithStats, b: SpotWithStats) => b.createdAt - a.createdAt,
    };
    // hotels from the member's own rewards programs first, then the chosen order
    const mine = (x: SpotWithStats) => (x.category === "stay" && myPrograms.includes(programOf(x) as ProgramId) ? 1 : 0);
    return [...list].sort((a, b) => (myPrograms.length ? mine(b) - mine(a) : 0) || sorters[s.sort](a, b));
  }, [data, cat, s.time, s.pace, s.food, s.act, s.rewards, budget, s.sort, s.vettedOnly, s.source, showTime, showPace, showCost, myPrograms]);
  // hotels per rewards program in these results (before the program filter)
  const programCounts = useMemo(() => {
    const n = new Map<string, number>();
    if (showRewards) for (const x of data?.spots || []) if (x.category === "stay") { const p = programOf(x); if (p) n.set(p, (n.get(p) || 0) + 1); }
    return n;
  }, [data, showRewards]);
  // food types present in these results (before the food filter), most common first
  const foodTypes = useMemo(() => {
    if (!showPace) return [] as { id: string; n: number }[];
    const n = new Map<string, number>();
    for (const x of data?.spots || []) if (x.category === "eat") for (const id of cuisinesOf(x)) n.set(id, (n.get(id) || 0) + 1);
    return CUISINES.filter((c) => n.has(c.id)).map((c) => ({ id: c.id, n: n.get(c.id)! })).sort((a, b) => b.n - a.n);
  }, [data, showPace]);
  // types of things to do in these results (before the filter), most common first
  const actTypes = useMemo(() => {
    if (!showTime) return [] as { id: string; n: number }[];
    const n = new Map<string, number>();
    for (const x of data?.spots || []) if (x.category === "do") for (const id of activitiesOf(x)) n.set(id, (n.get(id) || 0) + 1);
    return ACTIVITIES.filter((a) => n.has(a.id)).map((a) => ({ id: a.id, n: n.get(a.id)! })).sort((a, b) => b.n - a.n);
  }, [data, showTime]);

  const legs = data?.legs || [];
  const icaos = legs.filter((l) => l.airport).map((l) => l.airport!.icao);
  const isPhone = useIsMobile();
  const countReady = !isLoading && !isError && s.route.trim() === route && !(route && icaos.length === 0);
  // Group by airport in route order
  const groups = useMemo(() => {
    if (!route) return [{ icao: "", label: "All picks", spots: filtered }];
    return icaos
      .filter((v, i, a) => a.indexOf(v) === i)
      .map((icao) => {
        const ap = legs.find((l) => l.airport?.icao === icao)!.airport!;
        return { icao, label: `${ap.city}${ap.region ? ", " + ap.region : ""}`, airport: ap, spots: filtered.filter((x) => x.icao === icao) };
      });
  }, [filtered, route, data]);

  const M = CAT_META[cat];
  const catWord = cat === "car" ? "rental car" : M.label.toLowerCase();
  let cardIndex = 0;
  const PAGE = 10, PER_AIRPORT = 6;
  const [shown, setShown] = useState(PAGE);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  useEffect(() => { setShown(PAGE); setExpanded(new Set()); }, [cat, route, s.time, s.pace, s.food, s.act, s.rewards, s.cost, s.vettedOnly, s.source, s.sort, s.browse]);
  const mode: "choose" | "browse" | "route" = route ? "route" : s.browse ? "browse" : "choose";
  const { data: hl } = useQuery<Highlights>({ queryKey: [`/api/highlights?category=${cat}`], enabled: mode === "choose" });

  const filtersEl = (<div className="space-y-5">
            {showTime && (
        <div>
          <p className="text-xs font-medium text-muted-foreground mb-1.5 flex items-center gap-1.5"><Clock className="h-3.5 w-3.5" />How much time do you have?</p>
          <div className="flex gap-2 overflow-x-auto no-scrollbar -mx-4 px-4">
            <Chip active={!s.time} onClick={() => set({ time: null })} testId="chip-time-any">Any</Chip>
            {TIME_BUCKETS.map((b) => (
              <Chip key={b.id} active={s.time === b.id} onClick={() => set({ time: b.id })} testId={`chip-time-${b.id}`}>
                {b.label} <span className={cn("ml-1 text-xs", s.time === b.id ? "opacity-80" : "text-muted-foreground")}>{b.sub}</span>
              </Chip>
            ))}
          </div>
        </div>
      )}
      {showTime && (
        <div data-testid="filter-act">
          <p className="text-xs font-medium text-muted-foreground mb-1.5">Type of thing to do</p>
          <div className="flex gap-2 overflow-x-auto no-scrollbar -mx-4 px-4">
            <Chip active={!s.act} onClick={() => set({ act: null })} testId="chip-act-any">All</Chip>
            {actTypes.map((a) => (
              <Chip key={a.id} active={s.act === a.id} onClick={() => set({ act: s.act === a.id ? null : a.id })} testId={`chip-act-${a.id}`}>
                {activityLabel(a.id)} <span className="ml-1 font-code text-[10px] opacity-70 tabular">{a.n}</span>
              </Chip>
            ))}
            {/* every type stays choosable, so AI can help where crews haven't listed one yet */}
            {ACTIVITIES.filter((a) => !actTypes.some((x) => x.id === a.id)).map((a) => (
              <Chip key={a.id} active={s.act === a.id} onClick={() => set({ act: s.act === a.id ? null : a.id })} testId={`chip-act-${a.id}`}>{a.label}</Chip>
            ))}
          </div>
        </div>
      )}
      {showPace && (
        <div>
          <p className="text-xs font-medium text-muted-foreground mb-1.5 flex items-center gap-1.5"><Utensils className="h-3.5 w-3.5" />Grab & go or sit down?</p>
          <div className="flex gap-2 overflow-x-auto no-scrollbar -mx-4 px-4">
            <Chip active={!s.pace} onClick={() => set({ pace: null })} testId="chip-pace-any">Either</Chip>
            {PACES.map((p) => <Chip key={p.id} active={s.pace === p.id} onClick={() => set({ pace: p.id })} testId={`chip-pace-${p.id}`}>{p.label}</Chip>)}
          </div>
        </div>
      )}
      {showPace && (foodTypes.length > 0 || s.food) && (
        <div data-testid="filter-food">
          <p className="text-xs font-medium text-muted-foreground mb-1.5">Food type</p>
          <div className="flex gap-2 overflow-x-auto no-scrollbar -mx-4 px-4">
            <Chip active={!s.food} onClick={() => set({ food: null })} testId="chip-food-any">All</Chip>
            {s.food && !foodTypes.some((f) => f.id === s.food) && <Chip active onClick={() => set({ food: null })} testId={`chip-food-${s.food}`}>{cuisineLabel(s.food)}</Chip>}
            {foodTypes.map((f) => (
              <Chip key={f.id} active={s.food === f.id} onClick={() => set({ food: s.food === f.id ? null : f.id })} testId={`chip-food-${f.id}`}>
                {cuisineLabel(f.id)} <span className="ml-1 font-code text-[10px] opacity-70 tabular">{f.n}</span>
              </Chip>
            ))}
          </div>
        </div>
      )}
      {showRewards && (
        <div data-testid="filter-rewards">
          <p className="text-xs font-medium text-muted-foreground mb-1.5">Rewards program</p>
          <div className="flex gap-2 overflow-x-auto no-scrollbar -mx-4 px-4">
            <Chip active={!s.rewards} onClick={() => set({ rewards: null })} testId="chip-rewards-any">Any</Chip>
            {[...PROGRAMS].sort((a, b) => Number(myPrograms.includes(b.id)) - Number(myPrograms.includes(a.id))).map((p) => (
              <Chip key={p.id} active={s.rewards === p.id} onClick={() => set({ rewards: s.rewards === p.id ? null : p.id })} testId={`chip-rewards-${p.id}`}>
                {p.short}{myPrograms.includes(p.id) ? " ★" : ""} {programCounts.get(p.id) ? <span className="ml-1 font-code text-[10px] opacity-70 tabular">{programCounts.get(p.id)}</span> : null}
              </Chip>
            ))}
          </div>
        </div>
      )}
      {showCost && (
        <div>
          <p className="text-xs font-medium text-muted-foreground mb-1.5">Budget (up to) · crew-reported prices</p>
          <div className="flex gap-2 overflow-x-auto no-scrollbar -mx-4 px-4">
            <Chip active={budget == null} onClick={() => set({ cost: null })} testId="chip-cost-any">Any</Chip>
            {costOptions(cat).map((i) => (
              cat ? <CostChoice key={i} category={cat} level={i} compact active={budget === i} onClick={() => set({ cost: i })} testId={`chip-cost-${i}`} />
                : <Chip key={i} active={budget === i} onClick={() => set({ cost: i })} testId={`chip-cost-${i}`} className="font-code">{COST_LABELS[i]}</Chip>
            ))}
          </div>
        </div>
      )}

      <button
        type="button"
        onClick={() => set({ vettedOnly: !s.vettedOnly })}
        aria-pressed={s.vettedOnly}
        data-testid="toggle-vetted"
        className={cn("w-full flex items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5 text-left hover-elevate",
          s.vettedOnly ? "border-emerald-500/60 bg-emerald-500/10" : "border-border bg-card")}
      >
        <span className="flex items-center gap-2.5">
          <ShieldCheck className={cn("h-4 w-4", s.vettedOnly ? "text-emerald-600 dark:text-emerald-400" : "text-muted-foreground")} />
          <span>
            <span className="block text-sm font-semibold">Crew-vetted only</span>
            <span className="block text-xs text-muted-foreground">3+ upvotes in the last year, 75%+ positive</span>
          </span>
        </span>
        <span className={cn("h-5 w-9 rounded-full p-0.5 transition-colors", s.vettedOnly ? "bg-emerald-500" : "bg-muted")}>
          <span className={cn("block h-4 w-4 rounded-full bg-white shadow transition-transform", s.vettedOnly && "translate-x-4")} />
        </span>
      </button>
      {hasAi && (
        <div className="flex items-center gap-1.5" role="group" aria-label="Who added it" data-testid="filter-source">
          <span className="mr-1 text-xs text-muted-foreground">Show</span>
          {([["all", "All"], ["crew", "Crew listings"], ...(hasFbo ? [["fbo", "FBO picks"]] as const : []), ...(hasAiOnly ? [["ai", "AI added"]] as const : [])] as const).map(([v, label]) => (
            <Chip key={v} active={s.source === v} onClick={() => set({ source: v })} className="text-xs" testId={`chip-source-${v}`}>{label}</Chip>
          ))}
        </div>
      )}

  </div>);
  const legPts = legs.filter((l) => l.airport?.lat != null && l.airport?.lon != null).map((l) => ({ icao: l.airport!.icao, lat: l.airport!.lat!, lon: l.airport!.lon!, name: l.airport!.name }));
  const unpinned = filtered.filter((x) => x.lat == null || x.lng == null).length;
  // AI picks already asked for at these fields also go on the map, ringed in violet (Joe, Oct 26)
  const aiOnMap = useCachedAiPicks(groups.map((g) => g.icao).filter(Boolean) as string[], cat, showRewards ? s.rewards : null);
  const mapSpots = useMemo(() => (aiOnMap.length ? [...filtered, ...aiOnMap] : filtered), [filtered, aiOnMap]);

  return (
    <div className="space-y-5">
      <VisitReminder />
      <GuestJoinPrompt ready={!isLoading && !!data && legs.some((l) => !!l.airport)} icao={legs.find((l) => l.airport)?.airport?.icao} />
      {/* Category switcher */}
      <div className="flex items-center gap-2 overflow-x-auto no-scrollbar -mx-4 px-4">
        {tripR && <button type="button" onClick={() => { set({ category: null }); window.scrollTo(0, 0); }} aria-label="Back to Home" className="grid h-9 w-9 shrink-0 place-items-center rounded-full border border-border hover-elevate" data-testid="button-results-back"><ArrowLeft className="h-4 w-4" /></button>}
        {cats.map((c) => {
          const I = CAT_META[c].icon;
          return (
            <Chip key={c} active={c === cat} onClick={() => set({ category: c })} testId={`chip-category-${c}`}>
              <span className="inline-flex items-center gap-1.5"><I className="h-3.5 w-3.5" />{CAT_META[c].label}</span>
            </Chip>
          );
        })}
      </div>

      {/* Route input */}
      <div>
        <label htmlFor="route" className="text-xs font-medium text-muted-foreground">Where are you headed? Enter your route</label>
        <div className="mt-1.5 flex items-center h-12 rounded-xl border border-input bg-card focus-within:ring-2 focus-within:ring-ring">
          <Search className="ml-3.5 h-4 w-4 shrink-0 text-muted-foreground" />
          <input
            id="route"
            ref={routeRef}
            value={s.route}
            onChange={(e) => set({ route: e.target.value.toUpperCase() })}
            placeholder="MIA TEB  or  Boston"
            autoCapitalize="characters"
            autoCorrect="off"
            spellCheck={false}
            data-testid="input-route" data-no-draft
            className="min-w-0 flex-1 h-full bg-transparent px-3 font-code text-base tracking-wider placeholder:text-muted-foreground/60 placeholder:tracking-normal focus:outline-none"
          />
          {s.route ? (
            <button onClick={() => set({ route: "" })} aria-label="Clear route" data-testid="button-clear-route" className="mr-2 h-8 w-8 shrink-0 grid place-items-center rounded-full hover-elevate text-muted-foreground">
              <X className="h-4 w-4" />
            </button>
          ) : (
            <button onClick={nearMe} disabled={locating} aria-label="Use my location" data-testid="button-near-me"
              className="mr-1.5 h-9 shrink-0 inline-flex items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium text-primary hover-elevate disabled:opacity-60">
              {locating ? <Loader2 className="h-4 w-4 animate-spin" /> : <LocateFixed className="h-4 w-4" />}<span className="hidden min-[380px]:inline">Near me</span>
            </button>
          )}
        </div>
        {legs.length > 0 && (
          <div className="mt-2 flex flex-wrap items-center gap-1.5" data-testid="route-legs">
            {legs.map((l, i) => (
              <span key={i} className="inline-flex items-center gap-1.5">
                {i > 0 && <ChevronRight className="h-3 w-3 text-muted-foreground" />}
                <span
                  className={cn(
                    "font-code text-xs font-bold rounded-md px-1.5 py-0.5",
                    l.airport ? "taxi-sign" : "bg-destructive/15 text-destructive line-through",
                  )}
                  title={l.airport ? l.airport.name : "Unknown airport"}
                  data-testid={`leg-${l.code}`}
                >
                  {l.airport ? l.airport.icao : l.code}
                </span>
              </span>
            ))}
          </div>
        )}
      </div>

      <ViewToggle view={s.view} onChange={(v) => set(v === "map" ? { view: "map", browse: true } : { view: "list", focus: null })} />

      {mode === "choose" ? (
        <div className="space-y-5" data-testid="section-choose">
          {cat === "fbo" && <RampHotList />}
          <SwitchRail hl={hl} limit={5} what={catWord} testId="rail-cat" />
          <BrowseButton onClick={() => set({ browse: true })} testId="button-browse-all" title={`Browse all ${catWord} picks`} sub="No route in mind? Scroll everything, with filters" />
          <AdBanner slot="footer" icaos={[]} />
        </div>
      ) : (<>
      {mode === "browse" && (
        <div className="flex items-center justify-between rounded-xl bg-muted/60 px-3.5 py-2.5 text-sm" data-testid="banner-browsing">
          <span className="flex items-center gap-2"><List className="h-4 w-4 text-primary" />Browsing all {catWord} picks</span>
          <button onClick={() => set({ browse: false, view: "list", focus: null })} className="text-xs font-medium text-primary" data-testid="button-exit-browse">Back to highlights</button>
        </div>
      )}
      {/* on the map, and on phones, filters fold away so results stay near the top (audit WD-21) */}
      {s.view === "map" || isPhone ? (
        <MapFilters active={[s.time && showTime, s.pace && showPace, s.food && showPace, s.act && showTime, s.rewards && showRewards, budget != null, s.vettedOnly, s.source !== "all"].filter(Boolean).length}>{filtersEl}</MapFilters>
      ) : filtersEl}

      {/* phones get the in-list ad after the first results instead of one above them */}
      {s.view === "list" && !isPhone && <AdBanner slot="top" icaos={icaos} />}

      {cat === "fbo" && s.view === "list" && icaos.length > 0 && <RampChecks icaos={icaos.filter((v, i, x) => x.indexOf(v) === i)} />}

      {guestLimited && route && filtered.length > 0 && <GuestLock testId="guest-lock-search"
        text={guestN >= 3 ? `You've planned ${guestN} routes. Make it official: a free account saves trip sheets and opens every crew tip, address and note.` : "Preview: sign up free to see crew tips, addresses and every crew note, and to save trip sheets."}
        reason="Create a free account to see crew tips, addresses and every crew note." className={guestN >= 3 ? "border-solid bg-primary/10" : undefined} />}

      <div className="flex items-center justify-between pt-1">
        {/* no count while the search is still settling or the airport didn't match (a typo used to show the nationwide total, audit WD-19) */}
        {countReady ? <p className="text-sm text-muted-foreground" data-testid="text-result-count">
          <span className="font-semibold text-foreground tabular">{filtered.length}</span> {catWord} {filtered.length === 1 ? "pick" : "picks"}{s.view === "map" && aiOnMap.length > 0 && <> + <span className="font-semibold text-violet-700 dark:text-violet-300 tabular">{aiOnMap.length}</span> AI</>}{s.view === "map" && " on the map"}
          {bucket && <> within {bucket.sub}</>}
        </p> : <span />}
        {s.view === "list" && <select
          value={s.sort}
          onChange={(e) => set({ sort: e.target.value as SearchState["sort"] })}
          data-testid="select-sort"
          className="h-8 rounded-lg border border-input bg-card px-2 text-xs"
          aria-label="Sort results"
        >
          <option value="trusted">Most trusted</option>
          <option value="rating">Top rated</option>
          <option value="close">Closest to field</option>
          <option value="new">Newest</option>
        </select>}
      </div>

      {s.view === "map" ? (
        isLoading ? <Skeleton className="h-[62vh] min-h-[360px] rounded-2xl" /> : route && icaos.length === 0 ? (
          <Empty title="No airports matched" body="Try a 3-letter IATA (MIA) or 4-letter ICAO (KMIA) code, or a city name (Boston)." />
        ) : (
          <div className="space-y-2">
            <Suspense fallback={<Skeleton className="h-[62vh] min-h-[360px] rounded-2xl" />}>
              <SpotsMap spots={mapSpots} legs={legPts} focusId={s.focus} className="h-[62vh] min-h-[360px]" renderCard={(x) => (x.id < 0 ? <AiCard spot={x as any} /> : <SpotCard spot={x} />)} />
            </Suspense>
            {filtered.length === 0 && aiOnMap.length === 0 && (
              <div className="rounded-xl border border-dashed border-border bg-muted/40 px-3.5 py-3 text-sm" data-testid="text-map-empty">
                <p className="font-medium">No {catWord} listings to pin here yet</p>
                <p className="mt-0.5 text-xs text-muted-foreground">Try another category{route ? " or airport" : ""}, loosen the filters, or add the first one for crews.</p>
              </div>
            )}
            {aiOnMap.length > 0 && <p className="flex items-center gap-1.5 text-xs text-muted-foreground" data-testid="text-map-ai"><span className="inline-block h-3 w-3 shrink-0 rounded-full border-2 border-dashed border-violet-600" />Also on the map: {aiOnMap.length} AI {aiOnMap.length === 1 ? "pick" : "picks"} you asked for (violet ring). They aren't crew-rated.</p>}
            {IS_STATIC && <p className="text-xs text-muted-foreground" data-testid="text-map-demo">Demo: sample pins sit at each listing's distance from the airport, not at real addresses.</p>}
            {unpinned > 0 && (
              <p className="text-xs text-muted-foreground" data-testid="text-map-unpinned">
                {unpinned} of {filtered.length} {filtered.length === 1 ? "pick has" : "picks have"} no map pin yet. <button type="button" onClick={() => set({ view: "list", focus: null })} className="font-medium text-primary underline">See the list</button>
              </p>
            )}
          </div>
        )
      ) : isError && !data ? (
        <LoadError what="results" onRetry={() => refetch()} testId="search-error" />
      ) : isLoading ? (
        <div className="space-y-3">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-28 rounded-2xl" />)}</div>
      ) : route && icaos.length === 0 ? (
        <Empty title="No airports matched" body="Try a 3-letter IATA (MIA) or 4-letter ICAO (KMIA) code, or a city name (Boston). Unknown fields can be added when you submit a spot." />
      ) : (
        groups.map((g) => (
          <section key={g.icao || "all"} className="space-y-3">
            {route && (
              <div className="flex items-baseline gap-2 pt-2">
                <span className="font-code text-sm font-bold text-primary">{g.icao}</span>
                <h2 className="text-base font-semibold">{g.label}</h2>
                <span className="text-xs text-muted-foreground truncate">{(g as any).airport?.name}</span>
              </div>
            )}
            {g.spots.length === 0 ? (
              <>
              <Empty
                title={`No ${catWord} picks${s.time || s.pace || s.food || s.act || s.rewards || budget != null || s.vettedOnly || s.source !== "all" ? " match these filters" : " yet"}`}
                body="Be the first crew to drop one here."
                icao={g.icao}
              />
              {g.icao && !(data?.spots || []).some((x) => x.icao === g.icao && x.category === cat && !(showPace && s.food && !cuisinesOf(x).includes(s.food)) && !(showTime && s.act && !activitiesOf(x).includes(s.act))) && <AiPicksPanel icao={g.icao} category={cat} program={showRewards ? s.rewards : null} food={showPace ? s.food : showTime && s.act ? `act:${s.act}` : null} />}
              </>
            ) : (
              <>
                {g.spots.slice(0, mode === "browse" ? shown : expanded.has(g.icao) ? g.spots.length : PER_AIRPORT).map((spot) => {
                  const i = cardIndex++;
                  return (
                    <div key={spot.id} className="space-y-3">
                      <SpotCard spot={spot} />
                      {i % 4 === 3 && <AdBanner slot="inline" icaos={icaos} index={Math.floor(i / 4)} />}
                    </div>
                  );
                })}
                {mode === "browse" && g.spots.length > shown && (
                  <button onClick={() => setShown(shown + PAGE)} data-testid="button-show-more"
                    className="w-full h-11 rounded-full border border-border bg-card text-sm font-semibold hover-elevate">
                    Show {Math.min(PAGE, g.spots.length - shown)} more <span className="text-muted-foreground font-normal">· {g.spots.length - shown} left</span>
                  </button>
                )}
                {mode === "route" && !expanded.has(g.icao) && g.spots.length > PER_AIRPORT && (
                  <button onClick={() => setExpanded(new Set(Array.from(expanded).concat(g.icao)))} data-testid={`button-show-all-${g.icao}`}
                    className="w-full h-11 rounded-full border border-border bg-card text-sm font-semibold hover-elevate">
                    Show all {g.spots.length} at {g.icao}
                  </button>
                )}
                {/* same pattern as briefings: crew picks first, then one button for AI picks of the same kind */}
                {mode === "route" && g.icao && <MoreAiPlaces icao={g.icao} category={cat} program={showRewards ? s.rewards : null} food={showPace ? s.food : showTime && s.act ? `act:${s.act}` : null} />}
              </>
            )}
          </section>
        ))
      )}

      <AdBanner slot="footer" icaos={icaos} className="mt-6" />
      </>)}
    </div>
  );
}

function Empty({ title, body, icao }: { title: string; body: string; icao?: string }) {
  return (
    <div className="rounded-2xl border border-dashed border-border px-5 py-6 text-center">
      <p className="text-sm font-semibold">{title}</p>
      <p className="text-xs text-muted-foreground mt-1">{body}</p>
      <Link href={icao ? `/add/${icao}` : "/add"} data-testid={`link-add-empty-${icao || "any"}`} className="mt-3 inline-flex items-center gap-1.5 rounded-full taxi-sign px-3.5 py-1.5 text-xs font-semibold hover-elevate">
        <Plus className="h-3.5 w-3.5" /> Add a spot{icao ? ` at ${icao}` : ""}
      </Link>
    </div>
  );
}

export function SpotCard({ spot }: { spot: SpotWithStats }) {
  const tags = parseTags(spot.tags).slice(0, 3);
  const M = CAT_META[spot.category as Category];
  return (
    <Link href={`/spot/${spot.id}`} data-testid={`card-spot-${spot.id}`} className="block rounded-2xl border border-card-border bg-card p-4 hover-elevate active-elevate-2">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            <span className={cn("h-1.5 w-1.5 rounded-full", M.dot)} />
            <span className="font-code font-bold text-foreground">{spot.icao}</span>
            {spot.milesFromField != null && (
              <span className="inline-flex items-center gap-0.5"><MapPin className="h-3 w-3" />{spot.milesFromField === 0 ? "On field" : `${spot.milesFromField} mi`}</span>
            )}
          </div>
          <h3 className="mt-1 text-base font-semibold leading-snug">{spot.name}</h3>
        </div>
        <div className="shrink-0 flex items-start gap-2">
          {spot.category !== "fbo" && (
            <span className="text-right pt-1" data-testid={`text-cost-${spot.id}`}>
              <span className={cn("font-code text-sm font-bold", spot.cost == null ? "text-muted-foreground" : "text-primary")}>{costText(spot)}</span>
              {spot.cost != null && spot.cost > 0 && <span className="block text-[10px] text-muted-foreground leading-tight whitespace-nowrap" data-testid={`text-cost-range-${spot.id}`}>{costRange(spot.category, spot.cost)}</span>}
              {spot.costVotes > 1 && <span className="block text-[10px] text-muted-foreground leading-tight">{spot.costVotes} crew</span>}
            </span>
          )}
          <FavoriteButton spotId={spot.id} name={spot.name} size="sm" />
        </div>
      </div>
      <p className="mt-1.5 text-sm text-muted-foreground line-clamp-2">{spot.description}</p>
      <div className="mt-2.5 flex flex-wrap items-center gap-2">{spot.source === "ai" && <AiAddedTag rated={!!spot.reviewCount} />}{spot.source === "fbo" ? fboRecTagFor(spot.fboRecs) : spot.fboRecs ? fboRecTagFor(spot.fboRecs) : null}<VetBadge vet={spot.vet} />{spot.goArounds > 0 && <GoAroundBadge count={spot.goArounds} />}</div>
      <div className="mt-2.5 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          {spot.reviewCount > 0 ? (
            <>
              <Stars value={spot.avgRating ?? 0} size={13} />
              <span className="text-xs text-muted-foreground tabular">{spot.avgRating?.toFixed(1)} · {spot.reviewCount}</span>
            </>
          ) : (
            <span className="text-xs text-muted-foreground">No ratings yet</span>
          )}
        </div>
        <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
          {spot.category === "do" && (
            <span className="inline-flex items-center gap-1 rounded-md bg-muted px-1.5 py-0.5"><Clock className="h-3 w-3" />{fmtMinutes(totalMinutes(spot))}</span>
          )}
          {spot.category === "eat" && <span className="rounded-md bg-muted px-1.5 py-0.5" data-testid={`text-pace-${spot.id}`}>{paceLabel(paceOf(spot))}</span>}
          {spot.category === "stay" && <ProgramChip spot={spot} />}
          {tags.slice(0, spot.category === "fbo" ? 2 : 1).map((t) => (
            <span key={t} className="rounded-md bg-muted px-1.5 py-0.5 hidden xs:inline sm:inline">{t}</span>
          ))}
        </div>
      </div>
    </Link>
  );
}

/** List | Map switch under the route box. */
function ViewToggle({ view, onChange }: { view: "list" | "map"; onChange: (v: "list" | "map") => void }) {
  const b = (v: "list" | "map", label: string, I: typeof List) => (
    <button type="button" role="tab" aria-selected={view === v} onClick={() => onChange(v)} data-testid={`tab-view-${v}`}
      className={cn("inline-flex h-9 flex-1 items-center justify-center gap-1.5 rounded-lg text-sm font-semibold", view === v ? "bg-background shadow-sm" : "text-muted-foreground hover:text-foreground")}>
      <I className={cn("h-4 w-4", view === v && "text-primary")} />{label}
    </button>
  );
  return <div role="tablist" aria-label="Show results as" className="flex gap-1 rounded-xl bg-muted p-1">{b("list", "List", List)}{b("map", "Map", MapIcon as typeof List)}</div>;
}

/** On the map, filters fold away so the map stays near the top of the screen. */
function MapFilters({ active, children }: { active: number; children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <div>
      <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} data-testid="button-map-filters"
        className="flex w-full items-center justify-between rounded-xl border border-border bg-card px-3.5 py-2.5 text-sm font-semibold hover-elevate">
        <span className="inline-flex items-center gap-2"><SlidersHorizontal className="h-4 w-4 text-primary" />Filters{active > 0 && <span className="rounded-full bg-primary px-1.5 text-[11px] text-primary-foreground tabular">{active}</span>}</span>
        <ChevronDown className={cn("h-4 w-4 text-muted-foreground transition-transform", open && "rotate-180")} />
      </button>
      {open && <div className="mt-3">{children}</div>}
    </div>
  );
}

/** #/map?cat=eat&icao=KPDK&spot=12 — opens Search on the map (used by "See on map" links). */
export function MapRoute() {
  const [, set] = useSearch();
  const [, navigate] = useLocation();
  useEffect(() => {
    // the hash router may put the query before or after the "#"
    const q = new URLSearchParams(window.location.hash.split("?")[1] || window.location.search.slice(1));
    if (window.location.search) history.replaceState(null, "", window.location.pathname + window.location.hash.split("?")[0]);
    const cat = q.get("cat") as Category | null;
    const spot = Number(q.get("spot")) || null;
    set({ category: cat && cat in CAT_META ? cat : "eat", route: (q.get("icao") || q.get("route") || "").toUpperCase(), browse: true, view: "map", focus: spot,
      time: null, pace: null, food: null, act: null, cost: null, vettedOnly: false, source: "all" });
    navigate("/", { replace: true });
  }, []); // eslint-disable-line
  return null;
}
