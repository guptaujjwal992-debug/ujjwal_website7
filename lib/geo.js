'use strict';
/**
 * Geocoding helpers: uses Google Maps Geocoding API when GOOGLE_MAPS_API_KEY is set,
 * with a built-in fallback table for major cities and regional hubs.
 */

const CITIES = [
  { name: 'Bettiah, Bihar', lat: 26.8010, lng: 84.5037 },
  { name: 'Motihari, Bihar', lat: 26.6492, lng: 84.9166 },
  { name: 'Muzaffarpur, Bihar', lat: 26.1209, lng: 85.3647 },
  { name: 'Patna, Bihar', lat: 25.5941, lng: 85.1376 },
  { name: 'Darbhanga, Bihar', lat: 26.1542, lng: 85.8918 },
  { name: 'Gaya, Bihar', lat: 24.7914, lng: 85.0002 },
  { name: 'Bhagalpur, Bihar', lat: 25.2425, lng: 86.9842 },
  { name: 'Gorakhpur, Uttar Pradesh', lat: 26.7606, lng: 83.3732 },
  { name: 'Lucknow, Uttar Pradesh', lat: 26.8467, lng: 80.9462 },
  { name: 'Varanasi, Uttar Pradesh', lat: 25.3176, lng: 82.9739 },
  { name: 'Kanpur, Uttar Pradesh', lat: 26.4499, lng: 80.3319 },
  { name: 'Noida, Uttar Pradesh', lat: 28.5355, lng: 77.3910 },
  { name: 'Gurugram, Haryana', lat: 28.4595, lng: 77.0266 },
  { name: 'Delhi', lat: 28.6139, lng: 77.2090 },
  { name: 'New Delhi', lat: 28.6139, lng: 77.2090 },
  { name: 'Mumbai, Maharashtra', lat: 19.0760, lng: 72.8777 },
  { name: 'Pune, Maharashtra', lat: 18.5204, lng: 73.8567 },
  { name: 'Bengaluru, Karnataka', lat: 12.9716, lng: 77.5946 },
  { name: 'Bangalore, Karnataka', lat: 12.9716, lng: 77.5946 },
  { name: 'Hyderabad, Telangana', lat: 17.3850, lng: 78.4867 },
  { name: 'Chennai, Tamil Nadu', lat: 13.0827, lng: 80.2707 },
  { name: 'Kolkata, West Bengal', lat: 22.5726, lng: 88.3639 },
  { name: 'Ahmedabad, Gujarat', lat: 23.0225, lng: 72.5714 },
  { name: 'Jaipur, Rajasthan', lat: 26.9124, lng: 75.7873 },
  { name: 'Chandigarh', lat: 30.7333, lng: 76.7794 },
  { name: 'Indore, Madhya Pradesh', lat: 22.7196, lng: 75.8577 },
  { name: 'Bhopal, Madhya Pradesh', lat: 23.2599, lng: 77.4126 },
  { name: 'Kochi, Kerala', lat: 9.9312, lng: 76.2673 },
  { name: 'Ranchi, Jharkhand', lat: 23.3441, lng: 85.3096 },
  { name: 'Guwahati, Assam', lat: 26.1445, lng: 91.7362 },
];

function distKm(lat1, lng1, lat2, lng2) {
  const R = 6371, rad = Math.PI / 180;
  const dLat = (lat2 - lat1) * rad, dLng = (lng2 - lng1) * rad;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

function geocodeLocal(query) {
  const q = String(query || '').trim().toLowerCase();
  if (!q) return null;
  const exact = CITIES.find((c) => c.name.toLowerCase().split(',')[0] === q || c.name.toLowerCase() === q);
  if (exact) return { label: exact.name, lat: exact.lat, lng: exact.lng, source: 'local' };
  const part = CITIES.find((c) => c.name.toLowerCase().includes(q) || q.includes(c.name.toLowerCase().split(',')[0]));
  return part ? { label: part.name, lat: part.lat, lng: part.lng, source: 'local' } : null;
}

function reverseLocal(lat, lng) {
  let best = null, minD = Infinity;
  for (const c of CITIES) {
    const d = distKm(lat, lng, c.lat, c.lng);
    if (d < minD) { minD = d; best = c; }
  }
  return best && minD <= 60 ? { label: best.name, distanceKm: Math.round(minD * 10) / 10, source: 'local' } : null;
}

async function geocode(query, apiKey) {
  const q = String(query || '').trim();
  if (!q) return null;
  if (apiKey) {
    try {
      const r = await fetch(`https://maps.googleapis.com/maps/api/geocode/json?address=${encodeURIComponent(q)}&key=${encodeURIComponent(apiKey)}`);
      if (r.ok) {
        const d = await r.json();
        if (d.status === 'OK' && d.results && d.results[0]) {
          const hit = d.results[0];
          return { label: hit.formatted_address, lat: hit.geometry.location.lat, lng: hit.geometry.location.lng, source: 'google' };
        }
      }
    } catch {}
  }
  return geocodeLocal(q);
}

async function reverseGeocode(lat, lng, apiKey) {
  if (apiKey) {
    try {
      const r = await fetch(`https://maps.googleapis.com/maps/api/geocode/json?latlng=${encodeURIComponent(lat + ',' + lng)}&key=${encodeURIComponent(apiKey)}`);
      if (r.ok) {
        const d = await r.json();
        if (d.status === 'OK' && d.results && d.results[0]) {
          const hit = d.results[0];
          const comps = hit.address_components || [];
          const city = comps.find((c) => c.types.includes('locality')) || comps.find((c) => c.types.includes('administrative_area_level_2'));
          const state = comps.find((c) => c.types.includes('administrative_area_level_1'));
          const label = city ? (state ? `${city.long_name}, ${state.short_name}` : city.long_name) : hit.formatted_address;
          return { label, fullAddress: hit.formatted_address, source: 'google' };
        }
      }
    } catch {}
  }
  return reverseLocal(lat, lng);
}

module.exports = { geocode, reverseGeocode, geocodeLocal, reverseLocal };
