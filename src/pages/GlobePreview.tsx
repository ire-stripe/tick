import { useLayoutEffect, useState, type KeyboardEvent } from "react";
import { Moon, Sun } from "lucide-react";
import { GlobalTicker } from "@/components/GlobalTicker";
import { Globe3D } from "@/components/Globe3D";
import { StarField } from "@/components/StarField";
import { PREVIEW_TERRITORIES, previewTerritoryDescription } from "@/lib/previewMarkets";
import { type RegionId } from "@/lib/regions";
import { applyTheme, type ThemePref } from "@/lib/userSettings";

const TERRITORY_IDS = PREVIEW_TERRITORIES.map(({ id }) => id);
const TERRITORIES_BY_ID = new Map(PREVIEW_TERRITORIES.map((territory) => [territory.id, territory]));
const THEME_KEY = "tick.preview.theme";
const TICK_EXPLAINER_URL =
  "https://docs.google.com/document/d/19yGraVKpTpBIMlNvSQ7l97hAduZLTklcCDq100Z75NY/edit";

function readPreviewTheme(): ThemePref {
  try {
    return localStorage.getItem(THEME_KEY) === "light" ? "light" : "dark";
  } catch {
    return "dark";
  }
}

function LearnMoreLink() {
  return (
    <a
      className="preview-learn-more"
      href={TICK_EXPLAINER_URL}
      target="_blank"
      rel="noopener noreferrer"
      referrerPolicy="no-referrer"
    >
      Learn More
      <span className="sr-only"> about tick. (opens in a new tab)</span>
    </a>
  );
}

function PanelPreview({ type }: { type: "brief" | "takeaways" }) {
  const brief = type === "brief";
  const title = brief ? "Today’s Brief" : "Takeaways";
  const placement = brief ? "left-5 w-[300px] 2xl:left-6" : "right-5 w-[340px] 2xl:right-6";

  return (
    <aside
      aria-label={`${title} — coming soon`}
      className={`preview-side-panel absolute top-1/2 z-20 hidden -translate-y-1/2 select-none xl:block ${placement}`}
    >
      <div className="rounded-3xl border border-border/80 bg-background/55 p-4 shadow-xl backdrop-blur-md">
        <div className="flex items-baseline justify-between gap-3">
          <h2 className="text-[11px] font-semibold uppercase tracking-[0.18em] text-muted-foreground">
            {title}
          </h2>
          <span className="text-[10px] text-muted-foreground/90">Coming soon</span>
        </div>
        <div aria-hidden="true" className="mt-2">
          <div className="h-2 w-[56%] rounded-full bg-muted-foreground/10" />
          <div className="mt-4 space-y-2.5">
            {[0, 1].map((row) => (
              <div key={row} className="flex gap-3 rounded-2xl border border-border/70 bg-muted/[.15] p-3">
                {brief && <div className="mt-0.5 h-3 w-3 shrink-0 rounded bg-muted-foreground/[.12]" />}
                <div className="min-w-0 flex-1 space-y-2">
                  <div className={`h-3 rounded-full bg-muted-foreground/20 ${row === 0 ? "w-3/5" : "w-4/5"}`} />
                  <div className="h-2 w-[85%] rounded-full bg-muted-foreground/10" />
                  <div className="h-2 w-[55%] rounded-full bg-muted-foreground/10" />
                  {!brief && (
                    <div className="flex gap-2 pt-1">
                      <div className="h-4 w-14 rounded-full border border-border/80" />
                      <div className="h-4 w-16 rounded-full border border-border/80" />
                    </div>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
      <a
        className="preview-panel-overlay rounded-3xl"
        href={TICK_EXPLAINER_URL}
        target="_blank"
        rel="noopener noreferrer"
        referrerPolicy="no-referrer"
        aria-label={`Learn More about tick. from ${title} (opens in a new tab)`}
      >
        <span className="preview-learn-more preview-panel-learn-more" aria-hidden="true">Learn More</span>
      </a>
    </aside>
  );
}

export default function GlobePreview() {
  const [activeRegion, setActiveRegion] = useState<RegionId | null>(null);
  const [theme, setTheme] = useState<ThemePref>(readPreviewTheme);
  const territory = activeRegion ? TERRITORIES_BY_ID.get(activeRegion) : undefined;
  const territoryDescription = territory ? previewTerritoryDescription(territory) : null;

  useLayoutEffect(() => applyTheme(theme), [theme]);

  const toggleTheme = () => {
    const next = theme === "dark" ? "light" : "dark";
    setTheme(next);
    try {
      localStorage.setItem(THEME_KEY, next);
    } catch {
      // Still switch for this visit if storage is unavailable.
    }
  };

  const handleGlobeKeys = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape") {
      setActiveRegion(null);
      return;
    }
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    const step = event.key === "ArrowRight" ? 1 : -1;
    event.preventDefault();
    setActiveRegion((current) => {
      if (TERRITORY_IDS.length === 0) return null;
      const index = current ? TERRITORY_IDS.indexOf(current) : -1;
      if (index === -1) return TERRITORY_IDS[step === 1 ? 0 : TERRITORY_IDS.length - 1];
      return TERRITORY_IDS[(index + step + TERRITORY_IDS.length) % TERRITORY_IDS.length];
    });
  };

  return (
    <div className="relative flex h-screen flex-col supports-[height:100svh]:h-[100svh] overflow-hidden bg-background text-foreground">
      <StarField />
      <header className="relative z-10 shrink-0 px-4 pb-2 pt-4 text-center">
        <div className="preview-header-actions">
          <LearnMoreLink />
          <button
            type="button"
            onClick={toggleTheme}
            aria-label={theme === "dark" ? "Switch to light mode" : "Switch to dark mode"}
            className="flex h-9 w-9 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-foreground/10 hover:text-primary focus-visible:ring-2 focus-visible:ring-ring"
          >
            {theme === "dark" ? <Sun aria-hidden="true" className="h-5 w-5" /> : <Moon aria-hidden="true" className="h-5 w-5" />}
          </button>
        </div>
        <h1 className="font-serifDisplay text-4xl lowercase leading-none md:text-5xl">tick.</h1>
        <p className="mt-2 text-[11px] tracking-[0.15em] text-foreground/80">
          Made for AI Seller Orchestration.
        </p>
        <p className="mt-2 text-balance text-[10px] font-semibold uppercase tracking-[0.15em] text-muted-foreground">
          Globe preview · More coming soon
        </p>
      </header>

      <main className="relative z-10 flex min-h-0 flex-1 items-center justify-center px-4">
        <PanelPreview type="brief" />
        <PanelPreview type="takeaways" />

        <p id="globe-preview-keys" className="sr-only">
          Use the left and right arrow keys to browse regions and markets. Press Escape to return to the rotating globe.
        </p>
        <div
          role="group"
          aria-label="Interactive globe"
          aria-describedby="globe-preview-keys"
          tabIndex={0}
          onKeyDown={handleGlobeKeys}
          className="relative h-full w-full rounded-lg focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary/70"
        >
          <Globe3D
            previewTerritories={PREVIEW_TERRITORIES}
            activeRegion={activeRegion}
            onSelectRegion={setActiveRegion}
            onCloseRegion={() => setActiveRegion(null)}
          />
        </div>
        <p role="status" className="sr-only">
          {territory ? `${territory.name} selected${territoryDescription ? ` — ${territoryDescription}` : ""}` : "Globe overview"}
        </p>
      </main>

      <footer className="relative z-10 shrink-0">
        <GlobalTicker announcement="See you at SKO 2027." />
      </footer>
    </div>
  );
}
