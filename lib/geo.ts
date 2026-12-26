export interface Place { lat: number; lng: number }

/** Delivery areas we can place on the map without a geocoder. The first one is the city default. */
export const CITIES: Record<string, Record<string, Place>> = {
  Bengaluru: {
    'MG Road': { lat: 12.9756, lng: 77.6068 }, Koramangala: { lat: 12.9352, lng: 77.6245 },
    Indiranagar: { lat: 12.9784, lng: 77.6408 }, Malleshwaram: { lat: 13.0031, lng: 77.5643 },
  },
  Mumbai: {
    Bandra: { lat: 19.0596, lng: 72.8295 }, Kurla: { lat: 19.0726, lng: 72.8845 },
    Andheri: { lat: 19.1197, lng: 72.8464 }, Powai: { lat: 19.1176, lng: 72.906 },
  },
  Delhi: {
    'Connaught Place': { lat: 28.6315, lng: 77.2167 }, 'Karol Bagh': { lat: 28.6514, lng: 77.1907 },
    'Hauz Khas': { lat: 28.5494, lng: 77.2001 }, 'Lajpat Nagar': { lat: 28.5677, lng: 77.2433 },
  },
  Hyderabad: {
    Abids: { lat: 17.3924, lng: 78.4752 }, 'Banjara Hills': { lat: 17.4126, lng: 78.4392 },
    Secunderabad: { lat: 17.4399, lng: 78.4983 }, Charminar: { lat: 17.3616, lng: 78.4747 },
  },
  Chennai: {
    Egmore: { lat: 13.0732, lng: 80.2609 }, 'T Nagar': { lat: 13.0418, lng: 80.2341 },
    Mylapore: { lat: 13.0368, lng: 80.2676 }, Perambur: { lat: 13.1187, lng: 80.2329 },
  },
  Pune: {
    'Shivaji Nagar': { lat: 18.5308, lng: 73.8475 }, 'Koregaon Park': { lat: 18.5362, lng: 73.894 },
    Kothrud: { lat: 18.5074, lng: 73.8077 }, Hadapsar: { lat: 18.5089, lng: 73.926 },
  },
};

export function findCity(input: string | undefined): string | undefined {
  const wanted = (input ?? '').trim().toLowerCase();
  const alias: Record<string, string> = { bangalore: 'Bengaluru', bombay: 'Mumbai', 'new delhi': 'Delhi', madras: 'Chennai' };
  return alias[wanted] ?? Object.keys(CITIES).find((c) => c.toLowerCase() === wanted);
}

export function distanceKm(a: Place, b: Place): number {
  const rad = Math.PI / 180;
  const h =
    Math.sin(((b.lat - a.lat) * rad) / 2) ** 2 +
    Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(((b.lng - a.lng) * rad) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}

/** Straight-line distance, stretched for real roads, at a city scooter's average speed. */
const ROAD_FACTOR = 1.3;
const SCOOTER_KMH = 25;
export const travelMinutes = (a: Place, b: Place) =>
  Math.max(3, Math.round(((distanceKm(a, b) * ROAD_FACTOR) / SCOOTER_KMH) * 60));
