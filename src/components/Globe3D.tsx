import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import Globe, { GlobeMethods } from "react-globe.gl";
import * as THREE from "three";
import { ACTIVE_TERRITORIES, REGIONS, RegionId } from "@/lib/regions";
import {
  isHongKongHit,
  previewMarketForFeature,
  previewTerritoryDescription,
  type PreviewClickCoordinates,
  type PreviewTerritory,
} from "@/lib/previewMarkets";
import { AmbientHeadlines, AmbientItem } from "./AmbientHeadlines";

interface Props {
  counts?: Record<string, number>;
  activeRegion?: RegionId | null;
  onSelectRegion?: (id: RegionId) => void;
  onCloseRegion?: () => void;
  ambientHeadlines?: AmbientItem[];
  enabledRegions?: string[];
  previewTerritories?: readonly PreviewTerritory[];
}

const COUNTRIES_URL =
  "https://unpkg.com/three-globe/example/country-polygons/ne_110m_admin_0_countries.geojson";

const DEFAULT_ALT = 1.8;
const FOCUS_ALT = 0.9;

const EXTRA_TERRITORY_COUNTRIES: Record<string, string[]> = {
  benelux: ["lu"],
  "middle-east": ["om", "kw", "qa", "bh", "jo"],
  nordics: ["is"],
};

const ADMIN_NAME_TO_TERRITORY: Record<string, string> = {
  Norway: "nordics",
  France: "france",
  "Northern Cyprus": "middle-east",
  Kosovo: "cee",
  Somaliland: "middle-east",
};

type CountryFeature = {
  properties?: {
    ISO_A2?: string;
    [key: string]: any;
  };
  _territoryId?: RegionId | null;
  [key: string]: any;
};

type LabelDatum = {
  text: string;
  lat: number;
  lng: number;
};

type TooltipPos = {
  x: number;
  y: number;
};

export const Globe3D = ({
  counts,
  activeRegion = null,
  onSelectRegion,
  onCloseRegion,
  ambientHeadlines,
  enabledRegions,
  previewTerritories,
}: Props) => {
  const enabledSet = useMemo(
    () => (enabledRegions ? new Set(enabledRegions) : null),
    [enabledRegions],
  );

  const containerRef = useRef<HTMLDivElement>(null);
  const globeRef = useRef<GlobeMethods | undefined>(undefined);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [countries, setCountries] = useState<CountryFeature[]>([]);
  const [geographySettled, setGeographySettled] = useState(false);
  const [ready, setReady] = useState(false);
  const [hoveredTerritory, setHoveredTerritory] = useState<RegionId | null>(null);
  const [tooltipPos, setTooltipPos] = useState<TooltipPos | null>(null);
  const [animFrame, setAnimFrame] = useState(0);
  const [isLight, setIsLight] = useState(false);

  useEffect(() => {
    const readTheme = () => setIsLight(document.documentElement.classList.contains("light"));
    readTheme();

    const observer = new MutationObserver(readTheme);
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["class"],
    });

    return () => observer.disconnect();
  }, []);

  const resumeTimer = useRef<number | null>(null);
  const momentumRafRef = useRef<number | null>(null);

  // Keep the latest select handler in a ref so globe callbacks do not need to be
  // invalidated on every parent render.
  const onSelectRef = useRef(onSelectRegion);
  useEffect(() => {
    onSelectRef.current = onSelectRegion;
  }, [onSelectRegion]);

  const previewTerritoriesById = useMemo(
    () => new Map(previewTerritories?.map((territory) => [territory.id, territory])),
    [previewTerritories],
  );
  const previewMarketToTerritory = useMemo(() => {
    const index = new Map<string, RegionId>();
    for (const territory of previewTerritories ?? []) {
      for (const market of territory.markets) index.set(market.id, territory.id);
    }
    return index;
  }, [previewTerritories]);
  const previewMarketIds = useMemo(() => new Set(previewMarketToTerritory.keys()), [previewMarketToTerritory]);
  const territoryIndexById = useMemo(() => {
    const m = new Map<string, number>();
    (previewTerritories ?? ACTIVE_TERRITORIES).forEach((t, i) => m.set(t.id, i));
    return m;
  }, [previewTerritories]);

  const countryToTerritory = useMemo(() => {
    const m = new Map<string, RegionId>();

    for (const t of ACTIVE_TERRITORIES) {
      if (enabledSet && !enabledSet.has(t.id)) continue;

      for (const code of t.gnews_countries ?? []) {
        m.set(code.toLowerCase(), t.id);
      }

      for (const code of EXTRA_TERRITORY_COUNTRIES[t.id] ?? []) {
        m.set(code.toLowerCase(), t.id);
      }
    }

    return m;
  }, [enabledSet]);

  const polygonData = useMemo(
    () =>
      countries.map((feature) => {
        if (previewTerritories) {
          const marketId = previewMarketForFeature(feature.properties, previewMarketIds);
          return { ...feature, _territoryId: marketId ? previewMarketToTerritory.get(marketId) ?? null : null };
        }
        const iso = feature.properties?.ISO_A2?.toLowerCase();
        let territoryId: RegionId | null = null;

        if (iso && iso !== "-99") {
          territoryId = countryToTerritory.get(iso) ?? null;
        } else {
          // Fallback: match by ADMIN name for countries with broken ISO codes.
          const admin = feature.properties?.ADMIN;
          if (admin) {
            territoryId = ADMIN_NAME_TO_TERRITORY[admin] ?? null;
          }
        }

        // Only include if territory is enabled.
        if (territoryId && enabledSet && !enabledSet.has(territoryId)) {
          territoryId = null;
        }

        return { ...feature, _territoryId: territoryId };
      }),
    [countries, countryToTerritory, enabledSet, previewTerritories, previewMarketIds, previewMarketToTerritory],
  );

  useLayoutEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const update = () => setSize({ w: el.clientWidth, h: el.clientHeight });
    update();

    const ro = new ResizeObserver(update);
    ro.observe(el);

    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    let cancelled = false;
    const controller = new AbortController();
    const timeout = previewTerritories ? window.setTimeout(() => controller.abort(), 8000) : undefined;

    fetch(COUNTRIES_URL, { signal: controller.signal })
      .then((r) => {
        if (!r.ok) throw new Error("Country geometry unavailable");
        return r.json();
      })
      .then((d) => {
        if (!cancelled && Array.isArray(d?.features)) setCountries(d.features as CountryFeature[]);
      })
      .catch(() => {
        // The preview still supports keyboard selection if the map outlines fail to load.
      })
      .finally(() => {
        window.clearTimeout(timeout);
        if (!cancelled) setGeographySettled(true);
      });

    return () => {
      cancelled = true;
      window.clearTimeout(timeout);
      controller.abort();
    };
  }, [previewTerritories]);

  // Re-render the globe color functions often enough for the subtle territory
  // border pulse. This is intentionally lightweight: only territory polygons use
  // animated stroke color.
  useEffect(() => {
    const interval = window.setInterval(() => {
      setAnimFrame((n) => n + 1);
    }, 120);

    return () => window.clearInterval(interval);
  }, []);

  // Init controls / auto-rotate once globe ready.
  //
  // OrbitControls must stay enabled so react-globe.gl can keep autoRotate running,
  // but all direct user interaction is disabled. Rotation is handled only by the
  // custom wheel handler below, which calls pointOfView() directly.
  useEffect(() => {
    const g = globeRef.current;
    if (!g) return;

    const controls: any = g.controls();

    // Keep controls alive for autoRotate/internal updates.
    controls.enabled = true;

    // Disable all built-in mouse/touch interaction.
    controls.enableRotate = false;
    controls.enableZoom = false;
    controls.enablePan = false;
    controls.enableKeys = false;

    // Belt-and-suspenders: remove OrbitControls' gesture mappings so browser
    // pointer/touch events cannot re-enter rotate/zoom/pan even if flags are reset.
    controls.mouseButtons = {};
    controls.touches = {};

    // Keep automatic idle spin.
    controls.autoRotate = !activeRegion;
    controls.autoRotateSpeed = 0.3;

    // Keep damping for autoRotate smoothness. This does not allow user drag.
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;

    controls.update?.();
  }, [ready, activeRegion]);

  // Fly-to on region change.
  useEffect(() => {
    const g = globeRef.current;
    if (!g) return;

    // Stop any custom wheel momentum before programmatic camera movement.
    // Otherwise the momentum loop can immediately overwrite this pointOfView().
    if (momentumRafRef.current) {
      cancelAnimationFrame(momentumRafRef.current);
      momentumRafRef.current = null;
    }

    const controls: any = g.controls();

    if (activeRegion) {
      if (resumeTimer.current) {
        window.clearTimeout(resumeTimer.current);
        resumeTimer.current = null;
      }

      const previewTerritory = previewTerritoriesById.get(activeRegion);
      const r = previewTerritories ? previewTerritory : REGIONS[activeRegion];
      if (!r) return;
      controls.autoRotate = false;

      g.pointOfView(
        {
          lat: r.lat,
          lng: r.lng,
          altitude: previewTerritory?.focusAltitude ?? FOCUS_ALT,
        },
        800,
      );
    } else {
      const pov = g.pointOfView();

      g.pointOfView(
        {
          lat: pov.lat ?? 30,
          lng: pov.lng ?? 15,
          altitude: DEFAULT_ALT,
        },
        800,
      );

      if (resumeTimer.current) window.clearTimeout(resumeTimer.current);
      resumeTimer.current = window.setTimeout(() => {
        const c: any = globeRef.current?.controls();
        if (c) c.autoRotate = true;
      }, 2000);
    }
  }, [activeRegion, ready, previewTerritories, previewTerritoriesById]);

  // Fade-in once loaded.
  useEffect(() => {
    if (size.w > 0 && (countries.length > 0 || (previewTerritories && geographySettled))) {
      const t = window.setTimeout(() => setReady(true), 60);
      return () => window.clearTimeout(t);
    }
  }, [size.w, countries.length, previewTerritories, geographySettled]);

  const labels: LabelDatum[] = useMemo(
    () => [
      { text: "AMERICAS · COMING SOON", lat: 15, lng: -90 },
      { text: "APAC · COMING SOON", lat: 20, lng: 115 },
    ],
    [],
  );

  const htmlElement = useCallback((d: any) => {
    const l = d as LabelDatum;
    const el = document.createElement("div");

    el.setAttribute("data-coming-soon", "true");
    el.style.pointerEvents = "none";
    el.style.transform = "translate(-50%, -50%)";
    el.style.color = "hsl(215 15% 55%)";
    el.style.fontSize = "10px";
    el.style.letterSpacing = "0.2em";
    el.style.fontWeight = "600";
    el.style.whiteSpace = "nowrap";
    el.style.fontFamily = "Inter,system-ui,sans-serif";
    el.style.textShadow = "0 1px 6px rgba(0,0,0,0.6)";
    el.textContent = l.text;

    return el;
  }, []);

  // Arcs computed dynamically from the territories config: connect each
  // territory to its two nearest neighbors, dedup pairs. Memoized with
  // stable identity so switching regions never re-inits dash animation.
  const arcs = useMemo(() => {
    const ts = ACTIVE_TERRITORIES;
    const dist = (a: typeof ts[number], b: typeof ts[number]) => {
      const dLat = a.lat - b.lat;
      const dLng = a.lng - b.lng;
      return dLat * dLat + dLng * dLng;
    };

    const seen = new Set<string>();
    const pairs: Array<[string, string]> = [];

    ts.forEach((t) => {
      const others = ts
        .filter((o) => o.id !== t.id)
        .sort((a, b) => dist(t, a) - dist(t, b))
        .slice(0, 2);

      others.forEach((o) => {
        const key = [t.id, o.id].sort().join("|");
        if (seen.has(key)) return;
        seen.add(key);
        pairs.push([t.id, o.id]);
      });
    });

    return pairs.map(([a, b], i) => ({
      startLat: REGIONS[a].lat,
      startLng: REGIONS[a].lng,
      endLat: REGIONS[b].lat,
      endLng: REGIONS[b].lng,
      dashInitialGap: (i * 0.9) % 4,
    }));
  }, []);

  const activeTooltipRegion = (previewTerritories ? activeRegion : null) ?? hoveredTerritory;
  const previewTooltip = activeTooltipRegion ? previewTerritoriesById.get(activeTooltipRegion) : undefined;
  const legacyTooltip = !previewTerritories && activeTooltipRegion ? REGIONS[activeTooltipRegion] : null;
  const tooltipRegionMeta = previewTooltip ?? legacyTooltip;
  const tooltipCount = counts && activeTooltipRegion ? counts[activeTooltipRegion] ?? 0 : null;
  const pinPreviewTooltip = !!(previewTooltip && activeRegion);

  // Keep tooltip anchored above the territory center while the globe rotates.
  useEffect(() => {
    if (!activeTooltipRegion || !tooltipRegionMeta || pinPreviewTooltip) {
      setTooltipPos(null);
      return;
    }

    let raf = 0;

    const update = () => {
      const g = globeRef.current as any;
      const el = containerRef.current;

      if (!g || !el) {
        raf = requestAnimationFrame(update);
        return;
      }

      const coords = g.getScreenCoords(tooltipRegionMeta.lat, tooltipRegionMeta.lng, 0.03);

      if (coords) {
        const insetX = previewTooltip ? Math.min(144, size.w / 2) : 12;
        const insetTop = previewTooltip ? Math.min(104, size.h / 2) : 12;
        setTooltipPos({
          x: Math.max(insetX, Math.min(size.w - insetX, coords.x)),
          y: Math.max(insetTop, Math.min(size.h - 12, coords.y - 24)),
        });
      }

      raf = requestAnimationFrame(update);
    };

    update();

    return () => {
      if (raf) cancelAnimationFrame(raf);
    };
  }, [activeTooltipRegion, tooltipRegionMeta, previewTooltip, pinPreviewTooltip, size.w, size.h]);

  const isFocusedTerritory = (territoryId?: RegionId | null) =>
    !!territoryId && (territoryId === hoveredTerritory || territoryId === activeRegion);

  const getPolygonCapColor = (d: any) => {
    void animFrame; // ensure re-eval on tick

    const territoryId = (d as CountryFeature)._territoryId;

    if (territoryId && previewTerritoriesById.get(territoryId)?.outlineOnly) {
      return isLight ? "rgba(203, 213, 225, 0.72)" : "rgba(15, 22, 40, 0.92)";
    }

    // Selected → gold.
    if (activeRegion && territoryId === activeRegion) {
      return "rgba(218, 165, 32, 0.35)";
    }

    // Hovered → Stripe purple glow in light mode, blue glow in dark mode.
    if (territoryId && territoryId === hoveredTerritory) {
      return isLight ? "rgba(88, 28, 255, 0.38)" : "rgba(88, 28, 255, 0.42)";
    }

    // Territory polygon at rest → pulsating fill.
    if (territoryId) {
      const territoryIndex = territoryIndexById.get(territoryId) ?? 0;
      const phase = (Date.now() / 3500 + territoryIndex * 0.114) * Math.PI * 2;
      const opacity = isLight
        ? 0.20 + 0.20 * (0.5 + 0.5 * Math.sin(phase))
        : 0.22 + 0.22 * (0.5 + 0.5 * Math.sin(phase));

      return `rgba(88, 28, 255, ${opacity.toFixed(3)})`;
    }

    // Non-territory country.
    return isLight ? "rgba(203, 213, 225, 0.72)" : "rgba(15, 22, 40, 0.92)";
  };

  const getPolygonStrokeColor = (d: any) => {
    void animFrame;

    const territoryId = (d as CountryFeature)._territoryId;

    // Non-territory border.
    if (!territoryId) {
      return isLight ? "rgba(148, 163, 184, 0.38)" : "rgba(30, 45, 70, 0.4)";
    }

    if (previewTerritoriesById.get(territoryId)?.outlineOnly) {
      if (isFocusedTerritory(territoryId)) return isLight ? "#475569" : "#cbd5e1";
      return isLight ? "rgba(71, 85, 105, 0.66)" : "rgba(148, 163, 184, 0.66)";
    }

    // Selected → gold border.
    if (activeRegion && territoryId === activeRegion) {
      return "rgba(218, 165, 32, 0.8)";
    }

    // Hovered → Stripe purple border in light mode, blue border in dark mode.
    if (territoryId && territoryId === hoveredTerritory) {
        return "rgba(88, 28, 255, 0.95)";
    }

    // Territory at rest → pulsating border.
    const territoryIndex = territoryIndexById.get(territoryId) ?? 0;
    const phase = (Date.now() / 3500 + territoryIndex * 0.114) * Math.PI * 2;
    const opacity = isLight
      ? 0.42 + 0.34 * (0.5 + 0.5 * Math.sin(phase))
      : 0.36 + 0.34 * (0.5 + 0.5 * Math.sin(phase));

    return `rgba(88, 28, 255, ${opacity.toFixed(3)})`;
  };

  const getPolygonAltitude = (d: any) => {
    const territoryId = (d as CountryFeature)._territoryId;
    return isFocusedTerritory(territoryId) ? 0.012 : 0.005;
  };

  const handlePolygonHover = useCallback((polygon: any | null) => {
    const territoryId = (polygon as CountryFeature | null)?._territoryId ?? null;
    setHoveredTerritory(territoryId);
  }, []);

  const polygonClickRef = useRef(false);

  const selectTerritory = useCallback((territoryId: RegionId) => {
    polygonClickRef.current = true;
    window.setTimeout(() => {
      polygonClickRef.current = false;
    }, 0);

    if (territoryId === activeRegion) onCloseRegion?.();
    else onSelectRef.current?.(territoryId);
  }, [activeRegion, onCloseRegion]);

  const hongKongEnabled = previewTerritoriesById.has("hk");
  const handlePolygonClick = useCallback((
    polygon: object | null,
    event?: { stopPropagation?: () => void },
    coords?: PreviewClickCoordinates,
  ) => {
    event?.stopPropagation?.();
    const territoryId = (polygon as CountryFeature | null)?._territoryId;
    if (territoryId) selectTerritory(territoryId);
    else if (hongKongEnabled && isHongKongHit(coords)) selectTerritory("hk");
  }, [hongKongEnabled, selectTerritory]);

  const handlePreviewGlobeClick = useCallback((coords: PreviewClickCoordinates) => {
    if (hongKongEnabled && isHongKongHit(coords)) selectTerritory("hk");
    else onCloseRegion?.();
  }, [hongKongEnabled, onCloseRegion, selectTerritory]);

  const pressRef = useRef<{
    x: number;
    y: number;
    t: number;
    territoryId: RegionId | null;
  } | null>(null);

  const handlePointerDown = (e: React.PointerEvent) => {
    if (!activeRegion) return;

    pressRef.current = {
      x: e.clientX,
      y: e.clientY,
      t: Date.now(),
      territoryId: hoveredTerritory,
    };
  };

  const handlePointerUp = (e: React.PointerEvent) => {
    if (!activeRegion) return;

    const p = pressRef.current;
    pressRef.current = null;
    if (!p) return;

    const dx = e.clientX - p.x;
    const dy = e.clientY - p.y;
    const dist = Math.hypot(dx, dy);
    const elapsed = Date.now() - p.t;

    if (dist > 5 || elapsed > 200) return;

    // If the press started on a territory, let onPolygonClick handle same-region
    // close or different-region switch. Do not treat it as background.
    if (p.territoryId || hoveredTerritory || polygonClickRef.current) return;

    onCloseRegion?.();
  };

  // Trackpad two-finger swipe → rotate globe. Pinch zoom (ctrlKey=true) is
  // left to OrbitControls. Momentum keeps the globe spinning briefly after
  // the swipe ends, decaying to zero.
  useEffect(() => {
    const el = containerRef.current;
    if (!el || !ready) return;

    const vel = { lat: 0, lng: 0 };
    let lastWheelTs = 0;

    const applyDelta = (dLat: number, dLng: number) => {
      const g = globeRef.current;
      if (!g) return;

      const pov = g.pointOfView();

      g.pointOfView(
        {
          lat: Math.max(-85, Math.min(85, pov.lat + dLat)),
          lng: pov.lng + dLng,
          altitude: pov.altitude,
        },
        0,
      );
    };

    const tick = () => {
      // Decay.
      vel.lat *= 0.92;
      vel.lng *= 0.92;

      if (Math.abs(vel.lat) < 0.002 && Math.abs(vel.lng) < 0.002) {
        momentumRafRef.current = null;
        return;
      }

      // Only run inertia after user has stopped scrolling for >80ms — otherwise
      // wheel deltas double-apply and the globe jitters.
      if (performance.now() - lastWheelTs > 80) {
        applyDelta(vel.lat, vel.lng);
      }

      momentumRafRef.current = requestAnimationFrame(tick);
    };

    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      e.stopPropagation();

      // Pinch zoom (ctrlKey=true on trackpad) → adjust altitude manually.
      if (e.ctrlKey) {
        const g = globeRef.current;
        if (!g) return;

        const pov = g.pointOfView();
        const newAlt = Math.max(0.8, Math.min(3.0, pov.altitude + e.deltaY * 0.005));
        g.pointOfView({ ...pov, altitude: newAlt }, 0);
        return;
      }

      const controls: any = globeRef.current?.controls();
      if (controls) controls.autoRotate = false;

      // Sensitivity: convert scroll pixels to degrees. Negative Y so pushing
      // two fingers up rotates the globe up (view tilts down).
      const k = 0.12;
      const dLng = e.deltaX * k;
      const dLat = -e.deltaY * k;

      applyDelta(dLat, dLng);

      // Blend into velocity for momentum after the gesture ends.
      vel.lat = vel.lat * 0.5 + dLat * 0.5;
      vel.lng = vel.lng * 0.5 + dLng * 0.5;
      lastWheelTs = performance.now();

      if (!momentumRafRef.current) {
        momentumRafRef.current = requestAnimationFrame(tick);
      }
    };

    // Capture phase + non-passive so we can preventDefault ahead of
    // OrbitControls' own wheel listener.
    el.addEventListener("wheel", onWheel, { passive: false, capture: true });

    return () => {
      el.removeEventListener("wheel", onWheel, { capture: true } as any);

      if (momentumRafRef.current) {
        cancelAnimationFrame(momentumRafRef.current);
        momentumRafRef.current = null;
      }
    };
  }, [ready]);

  return (
    <div
      ref={containerRef}
      className="relative w-full h-full overflow-hidden"
      onPointerDown={previewTerritories ? undefined : handlePointerDown}
      onPointerUp={previewTerritories ? undefined : handlePointerUp}
      style={{
        opacity: ready ? 1 : 0,
        transition: "opacity 500ms ease-out",
        touchAction: "none",
        cursor:
          hoveredTerritory && (!enabledSet || enabledSet.has(hoveredTerritory))
            ? "pointer"
            : "default",
      }}
    >
      {size.w > 0 && (
        <Globe
          ref={globeRef}
          width={size.w}
          height={size.h}
          backgroundColor="rgba(0,0,0,0)"
          showGlobe
          showAtmosphere
          atmosphereColor={isLight ? "#8aa5c4" : "#4a6fa5"}
          atmosphereAltitude={0.18}
          globeMaterial={
            new THREE.MeshPhongMaterial({
              color: new THREE.Color(isLight ? "#d7e3ef" : "#0a1628"),
              emissive: new THREE.Color(isLight ? "#eef4f9" : "#0a1628"),
              shininess: isLight ? 8 : 4,
            })
          }
          polygonsData={polygonData}
          polygonCapColor={getPolygonCapColor}
          polygonSideColor={() =>
            isLight ? "rgba(123, 146, 170, 0.28)" : "rgba(10, 22, 40, 0.6)"
          }
          polygonStrokeColor={getPolygonStrokeColor}
          polygonAltitude={getPolygonAltitude}
          polygonsTransitionDuration={0}
          onPolygonHover={handlePolygonHover}
          onPolygonClick={handlePolygonClick}
          onGlobeClick={previewTerritories ? handlePreviewGlobeClick : undefined}
          arcsData={previewTerritories ? undefined : arcs}
          arcColor={() => "rgba(88, 28, 255, 0.18)"}
          arcStroke={0.4}
          arcAltitudeAutoScale={0.5}
          arcDashLength={0.15}
          arcDashGap={3.5}
          arcDashInitialGap={(d: any) => d.dashInitialGap}
          arcDashAnimateTime={5000}
          arcsTransitionDuration={0}
          htmlElementsData={previewTerritories ? undefined : labels}
          htmlLat={(d: any) => d.lat}
          htmlLng={(d: any) => d.lng}
          htmlAltitude={0.01}
          htmlElement={htmlElement}
          onGlobeReady={() => {
            const g = globeRef.current;
            if (!g) return;
            g.pointOfView({ lat: 30, lng: 15, altitude: DEFAULT_ALT }, 0);
          }}
        />
      )}

      {previewTerritories && geographySettled && countries.length === 0 && !activeRegion && (
        <p className="pointer-events-none absolute inset-x-4 top-2 text-center text-xs text-muted-foreground">
          Map outlines unavailable. Use the arrow keys to browse regions.
        </p>
      )}
      {previewTooltip && (pinPreviewTooltip || tooltipPos) && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute z-50 w-max rounded-md border border-border bg-slate-950/95 px-3 py-2 text-center text-[11px] leading-relaxed text-white shadow-lg"
          style={{
            maxWidth: "min(270px, calc(100% - 24px))",
            left: pinPreviewTooltip ? "50%" : tooltipPos?.x,
            top: pinPreviewTooltip ? "0.5rem" : tooltipPos?.y,
            transform: pinPreviewTooltip ? "translateX(-50%)" : "translate(-50%, -100%)",
          }}
        >
          <div className="font-semibold">{previewTooltip.name}</div>
          <div className="empty:hidden text-white/80">{previewTerritoryDescription(previewTooltip)}</div>
        </div>
      )}
      {legacyTooltip && tooltipPos && (
        <div
          className="pointer-events-none absolute z-50 rounded-md border border-border bg-slate-950/95 px-2 py-1 text-[11px] text-white shadow-lg"
          style={{
            left: tooltipPos.x,
            top: tooltipPos.y,
            transform: "translate(-50%, -100%)",
            fontFamily: "Inter, system-ui, sans-serif",
            whiteSpace: "nowrap",
          }}
        >
          <span>
            {legacyTooltip.name}{" "}
            <span className="ml-0.5">{legacyTooltip.flags}</span>
            {tooltipCount !== null && <> · {tooltipCount} {tooltipCount === 1 ? "story" : "stories"}</>}
          </span>
          <div
            className="absolute left-1/2 top-full h-2 w-2 -translate-x-1/2 -translate-y-1/2 rotate-45 border-b border-r border-border bg-slate-950/95"
            aria-hidden="true"
          />
        </div>
      )}

      {ambientHeadlines && (
        <AmbientHeadlines
          globeRef={globeRef}
          items={ambientHeadlines}
          hidden={!!activeRegion}
        />
      )}
    </div>
  );
};

export default Globe3D;