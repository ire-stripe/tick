// Snapshot of https://stripe.com/global (2026-12-01). Preview and Extended
// network are shown as such; this is not a product or eligibility lookup.
export type MarketAvailability = "available" | "preview" | "extended" | "not-listed";

export type PreviewMarket = {
  id: string;
  name: string;
  lat: number;
  lng: number;
  flags: string;
  availability: MarketAvailability;
};

type MarketRow = [id: string, name: string, lat: number, lng: number, availability?: MarketAvailability];
const rows: MarketRow[] = [
  ["au", "Australia", -25, 134],
  ["at", "Austria", 47.6, 14.2],
  ["be", "Belgium", 50.6, 4.7],
  ["br", "Brazil", -10, -53],
  ["bg", "Bulgaria", 42.7, 25.5],
  ["ca", "Canada", 57, -106],
  ["ci", "Côte d’Ivoire", 7.6, -5.5, "extended"],
  ["hr", "Croatia", 45.4, 16.4],
  ["cy", "Cyprus", 35.0, 33.2],
  ["cz", "Czech Republic", 49.8, 15.5],
  ["dk", "Denmark", 56.1, 9.6],
  ["ee", "Estonia", 58.7, 25.9],
  ["fi", "Finland", 64.5, 26],
  ["fr", "France", 46.6, 2.4],
  ["de", "Germany", 51.1, 10.4],
  ["gh", "Ghana", 7.9, -1.0, "extended"],
  ["gi", "Gibraltar", 36.14, -5.35],
  ["gr", "Greece", 39.1, 22.1],
  ["hk", "Hong Kong", 22.31, 114.17],
  ["hu", "Hungary", 47.2, 19.4],
  ["in", "India", 22, 79, "preview"],
  ["id", "Indonesia", -3, 117, "preview"],
  ["ie", "Ireland", 53.4, -7.9],
  ["it", "Italy", 42.7, 12.5],
  // Selectable geography only, separate from Stripe availability.
  ["il", "Israel", 31.4, 34.9, "not-listed"],
  ["jp", "Japan", 37, 138.4],
  ["ke", "Kenya", 0.4, 37.8, "extended"],
  ["lv", "Latvia", 56.9, 24.6],
  ["li", "Liechtenstein", 47.16, 9.55],
  ["lt", "Lithuania", 55.3, 23.9],
  ["lu", "Luxembourg", 49.78, 6.12],
  ["my", "Malaysia", 4.5, 102.1],
  ["mt", "Malta", 35.90, 14.44],
  ["mx", "Mexico", 23.6, -102.5],
  ["nl", "Netherlands", 52.3, 5.5],
  ["nz", "New Zealand", -41.3, 173.3],
  ["ng", "Nigeria", 9.3, 8, "extended"],
  ["no", "Norway", 64.2, 12.4],
  ["pl", "Poland", 52.0, 19.4],
  ["pt", "Portugal", 39.6, -8.0],
  ["ro", "Romania", 45.9, 24.9],
  ["sg", "Singapore", 1.35, 103.82],
  ["sk", "Slovakia", 48.7, 19.6],
  ["si", "Slovenia", 46.1, 14.9],
  ["za", "South Africa", -29, 25, "extended"],
  ["es", "Spain", 40.4, -3.7],
  ["se", "Sweden", 62.1, 16.1],
  ["ch", "Switzerland", 46.8, 8.2],
  ["th", "Thailand", 15.6, 101],
  ["ae", "United Arab Emirates", 24.3, 54.4],
  ["gb", "United Kingdom", 54.3, -2.7],
  ["us", "United States", 39.5, -98.4],
];

export const PREVIEW_MARKETS: PreviewMarket[] = rows.map(([id, name, lat, lng, availability = "available"]) => ({
  id, name, lat, lng, availability,
  flags: String.fromCodePoint(...Array.from(id.toUpperCase(), (letter) => 0x1f1e6 + letter.charCodeAt(0) - 65)),
}));

export function availabilityLabel(availability?: MarketAvailability) {
  if (availability === "preview") return "Preview";
  if (availability === "extended") return "Extended network";
  if (availability === "not-listed") return "Not listed on Stripe’s availability page";
  return null;
}

// The existing Natural Earth map omits some ISO_A2 values even for France
// and Norway. Match by admin codes/names when the ISO code is missing.
const featureAliases: Record<string, string> = {
  fra: "fr", france: "fr", nor: "no", norway: "no",
  isr: "il", israel: "il", cyp: "cy", cyprus: "cy",
  hkg: "hk", "hong kong": "hk", "hong kong s.a.r.": "hk",
  gib: "gi", gibraltar: "gi", lie: "li", liechtenstein: "li",
  lux: "lu", luxembourg: "lu", mlt: "mt", malta: "mt",
  sgp: "sg", singapore: "sg", "united states of america": "us",
  "united kingdom": "gb", "czech republic": "cz", czechia: "cz",
};

export function previewMarketForFeature(properties: Record<string, unknown> | undefined, marketIds: ReadonlySet<string>) {
  if (!properties) return null;
  for (const key of ["ISO_A2", "ISO_A2_EH", "ADM0_A3", "ADMIN", "NAME_EN", "NAME"]) {
    const value = properties[key];
    if (typeof value !== "string") continue;
    const normalized = value.trim().toLowerCase();
    const id = featureAliases[normalized] ?? normalized;
    if (marketIds.has(id)) return id;
  }
  return null;
}

export type PreviewTerritory = {
  id: string;
  name: string;
  lat: number;
  lng: number;
  focusAltitude?: number;
  markets: readonly PreviewMarket[];
  neutralStyle: boolean;
};

type Focus = readonly [lat: number, lng: number, altitude?: number];
const marketsById = new Map(PREVIEW_MARKETS.map((market) => [market.id, market]));

function requireMarket(id: string): PreviewMarket {
  const market = marketsById.get(id);
  if (!market) throw new Error(`Unknown preview market: ${id}`);
  return market;
}

function group(id: string, name: string, ids: readonly string[], focus: Focus): PreviewTerritory {
  const [lat, lng, focusAltitude] = focus;
  return { id, name, lat, lng, focusAltitude, markets: ids.map(requireMarket), neutralStyle: false };
}

function country(id: string): PreviewTerritory {
  const market = requireMarket(id);
  return {
    id, name: market.name, lat: market.lat, lng: market.lng,
    markets: [market], neutralStyle: market.availability === "not-listed",
  };
}

// Preview groupings do not change tick.'s news territories or Stripe availability.
export const PREVIEW_TERRITORIES: readonly PreviewTerritory[] = [
  group("uk-ireland", "UK & Ireland", ["gb", "ie"], [53, -2]),
  country("fr"),
  country("de"),
  group("nordics", "Nordics", ["se", "dk", "no", "fi"], [61, 15]),
  group("benelux", "Benelux", ["nl", "be", "lu"], [51.5, 4.5]),
  group("iberia", "Iberia", ["es", "pt", "gi"], [40, -3.7]),
  group("cee", "CEE", ["pl", "cz", "ro", "hu", "sk", "si", "hr", "bg"], [47.8, 20.5]),
  group("italy-malta", "Italy & Malta", ["it", "mt"], [41.2, 13.6]),
  group("alpine", "Alpine", ["at", "ch", "li"], [47, 10.5]),
  group("baltics", "Baltics", ["ee", "lv", "lt"], [56.6, 24.5]),
  group("greece-cyprus", "Greece & Cyprus", ["gr", "cy"], [37, 28]),
  country("ae"),
  country("il"),
  group("north-america", "North America", ["ca", "us", "mx"], [43, -100, 1.3]),
  country("br"),
  group("west-africa", "West Africa", ["ci", "gh", "ng"], [8, 1.5]),
  country("ke"),
  country("za"),
  country("in"),
  country("hk"),
  country("jp"),
  group("southeast-asia", "Southeast Asia", ["my", "sg", "th", "id"], [5, 109, 1.05]),
  group("australia-nz", "Australia & New Zealand", ["au", "nz"], [-33, 150, 1.18]),
];

export function previewTerritoryDescription(territory: PreviewTerritory) {
  if (territory.markets.length === 1) return availabilityLabel(territory.markets[0].availability);
  return territory.markets.map(({ name, availability }) => {
    const label = availabilityLabel(availability);
    return label ? `${name} (${label})` : name;
  }).join(" · ");
}

export type PreviewClickCoordinates = { lat: number; lng: number };
const hongKong = requireMarket("hk");

// A small geographic click tolerance only; no mesh, marker, or painted area.
// The low-resolution map can omit Hong Kong or report the click as mainland China.
export function isHongKongHit(coords?: PreviewClickCoordinates) {
  if (!coords) return false;
  const lngDelta = ((coords.lng - hongKong.lng + 540) % 360) - 180;
  const latScale = Math.cos(hongKong.lat * Math.PI / 180);
  return Math.hypot(coords.lat - hongKong.lat, lngDelta * latScale) <= 3.2;
}

// A narrow hit margin around Israel's existing outline, not a rendered marker.
// Never overrides a click on another selectable polygon.
export function isIsraelHit(coords?: PreviewClickCoordinates) {
  if (!coords) return false;
  const lngDelta = ((coords.lng - 34.9 + 540) % 360) - 180;
  // A taller than wide margin follows the country's north–south shape.
  return Math.hypot((coords.lat - 31.4) / 2.8, lngDelta / 1.45) <= 1;
}
