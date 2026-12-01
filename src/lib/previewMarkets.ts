// Snapshot of https://stripe.com/global (2026-12-01). Preview and Extended
// network are shown as such; this is not a product or eligibility lookup.
export type MarketAvailability = "available" | "preview" | "extended";

export type PreviewMarket = {
  id: string;
  name: string;
  lat: number;
  lng: number;
  flags: string;
  availability: MarketAvailability;
  marker?: boolean;
};

type MarketRow = [id: string, name: string, lat: number, lng: number, availability?: MarketAvailability, marker?: true];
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
  ["gi", "Gibraltar", 36.14, -5.35, "available", true],
  ["gr", "Greece", 39.1, 22.1],
  ["hk", "Hong Kong", 22.31, 114.17, "available", true],
  ["hu", "Hungary", 47.2, 19.4],
  ["in", "India", 22, 79, "preview"],
  ["id", "Indonesia", -3, 117, "preview"],
  ["ie", "Ireland", 53.4, -7.9],
  ["it", "Italy", 42.7, 12.5],
  ["jp", "Japan", 37, 138.4],
  ["ke", "Kenya", 0.4, 37.8, "extended"],
  ["lv", "Latvia", 56.9, 24.6],
  ["li", "Liechtenstein", 47.16, 9.55, "available", true],
  ["lt", "Lithuania", 55.3, 23.9],
  ["lu", "Luxembourg", 49.78, 6.12, "available", true],
  ["my", "Malaysia", 4.5, 102.1],
  ["mt", "Malta", 35.90, 14.44, "available", true],
  ["mx", "Mexico", 23.6, -102.5],
  ["nl", "Netherlands", 52.3, 5.5],
  ["nz", "New Zealand", -41.3, 173.3],
  ["ng", "Nigeria", 9.3, 8, "extended"],
  ["no", "Norway", 64.2, 12.4],
  ["pl", "Poland", 52.0, 19.4],
  ["pt", "Portugal", 39.6, -8.0],
  ["ro", "Romania", 45.9, 24.9],
  ["sg", "Singapore", 1.35, 103.82, "available", true],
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

export const PREVIEW_MARKETS: PreviewMarket[] = rows.map(([id, name, lat, lng, availability = "available", marker]) => ({
  id, name, lat, lng, availability, marker,
  flags: String.fromCodePoint(...Array.from(id.toUpperCase(), (letter) => 0x1f1e6 + letter.charCodeAt(0) - 65)),
}));

export function availabilityLabel(availability?: MarketAvailability) {
  if (availability === "preview") return "Preview";
  if (availability === "extended") return "Extended network";
  return null;
}

// The existing Natural Earth map omits some ISO_A2 values even for France
// and Norway. Match documented admin codes/names before falling back to a dot.
const featureAliases: Record<string, string> = {
  fra: "fr", france: "fr", nor: "no", norway: "no",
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

export function previewMarketMarkers(markets: readonly PreviewMarket[], polygonIds: ReadonlySet<string>) {
  return markets.filter(({ id, marker }) => marker || !polygonIds.has(id));
}
