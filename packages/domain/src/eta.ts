export interface Coordinates {
  lat: number;
  lng: number;
}

export interface DistanceResult {
  distanceKm: number;
  method: 'haversine' | 'city_centroid_fallback';
}

export interface DistanceProvider {
  calculateDistanceKm(
    origin: Coordinates,
    destination: Coordinates | null | undefined,
    cityFallback?: string
  ): DistanceResult;
}

/**
 * Dataset-derived city centroids across the 6 supported cities.
 * Used explicitly when a profile (such as POST /api/eval/token) supplies only a city.
 */
export const CITY_CENTROIDS: Record<string, Coordinates> = {
  bengaluru: { lat: 12.9716, lng: 77.5946 },
  bangalore: { lat: 12.9716, lng: 77.5946 },
  mumbai: { lat: 19.076, lng: 72.8777 },
  delhi: { lat: 28.6139, lng: 77.209 },
  hyderabad: { lat: 17.385, lng: 78.4867 },
  pune: { lat: 18.5204, lng: 73.8567 },
  chennai: { lat: 13.0827, lng: 80.2707 },
};

export function getCityCentroid(city: string | null | undefined): Coordinates | null {
  if (!city) return null;
  return CITY_CENTROIDS[city.trim().toLowerCase()] ?? null;
}

export function haversineKm(a: Coordinates, b: Coordinates): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);

  const sinDLat = Math.sin(dLat / 2);
  const sinDLng = Math.sin(dLng / 2);
  const h = sinDLat * sinDLat + Math.cos(lat1) * Math.cos(lat2) * sinDLng * sinDLng;
  const c = 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
  return Math.round(R * c * 100) / 100;
}

export class HaversineDistanceProvider implements DistanceProvider {
  calculateDistanceKm(
    origin: Coordinates,
    destination: Coordinates | null | undefined,
    cityFallback?: string
  ): DistanceResult {
    if (
      destination &&
      Number.isFinite(destination.lat) &&
      Number.isFinite(destination.lng)
    ) {
      return {
        distanceKm: haversineKm(origin, destination),
        method: 'haversine',
      };
    }

    const centroid = getCityCentroid(cityFallback);
    if (centroid) {
      return {
        distanceKm: haversineKm(origin, centroid),
        method: 'city_centroid_fallback',
      };
    }

    throw new Error('Cannot compute distance: missing destination coordinates and unknown city fallback.');
  }
}

export interface EtaConfig {
  deliverySpeedKmh: number;
  dispatchBufferMinutes: number;
}

export function computeDeliveryEtaMinutes(
  prepMinutes: number,
  distanceKm: number,
  config: EtaConfig
): number {
  const speed = Math.max(config.deliverySpeedKmh, 1);
  const travelMinutes = Math.ceil((distanceKm / speed) * 60);
  return Math.max(1, prepMinutes + config.dispatchBufferMinutes + travelMinutes);
}

export type OpenHoursMode = 'flag' | 'strict';

export function parseOpenHours(openHours: string): {
  openStartMinute: number;
  openEndMinute: number;
  crossesMidnight: boolean;
} {
  const match = openHours.trim().match(/^(\d{2}):(\d{2})-(\d{2}):(\d{2})$/);
  if (!match) {
    throw new Error(`Invalid open_hours format: ${openHours}`);
  }
  const startH = Number(match[1]);
  const startM = Number(match[2]);
  const endH = Number(match[3]);
  const endM = Number(match[4]);
  const openStartMinute = startH * 60 + startM;
  const openEndMinute = endH * 60 + endM;
  return {
    openStartMinute,
    openEndMinute,
    crossesMidnight: openEndMinute <= openStartMinute,
  };
}

/**
 * Evaluates restaurant availability in Asia/Kolkata (IST, UTC+5:30).
 */
export function getMinutesInKolkata(now: Date): number {
  const formatter = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
  const parts = formatter.formatToParts(now);
  const hour = Number(parts.find((p) => p.type === 'hour')?.value ?? '0');
  const minute = Number(parts.find((p) => p.type === 'minute')?.value ?? '0');
  return (hour % 24) * 60 + minute;
}

export function isWithinOpenHours(
  openStartMinute: number,
  openEndMinute: number,
  crossesMidnight: boolean,
  now: Date = new Date()
): boolean {
  const currentMinute = getMinutesInKolkata(now);
  if (!crossesMidnight) {
    return currentMinute >= openStartMinute && currentMinute < openEndMinute;
  }
  return currentMinute >= openStartMinute || currentMinute < openEndMinute;
}

export function isRestaurantOpen(
  restaurant: {
    isOpen: boolean;
    openStartMinute: number;
    openEndMinute: number;
    crossesMidnight: boolean;
  },
  mode: OpenHoursMode,
  now: Date = new Date()
): { open: boolean; reason?: string } {
  if (!restaurant.isOpen) {
    return { open: false, reason: 'Restaurant is currently marked closed.' };
  }
  if (
    mode === 'strict' &&
    !isWithinOpenHours(
      restaurant.openStartMinute,
      restaurant.openEndMinute,
      restaurant.crossesMidnight,
      now
    )
  ) {
    return { open: false, reason: 'Restaurant is outside its operating hours (Asia/Kolkata).' };
  }
  return { open: true };
}
