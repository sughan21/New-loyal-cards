// Supabase Edge Function: google-reviews
// Passes the shop's Google reviews to the customer app, so the Places API key never reaches a phone.
// Deploy with: supabase functions deploy google-reviews --no-verify-jwt
// Secrets needed: GOOGLE_PLACES_API_KEY, GOOGLE_PLACE_ID
// Google's terms forbid saving review text, so nothing here is stored or cached.

const HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'content-type',
  'Content-Type': 'application/json',
  'Cache-Control': 'no-store',
};
const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: HEADERS });

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: HEADERS });
  if (req.method !== 'POST') return reply(405, { error: 'use POST' });
  const key = Deno.env.get('GOOGLE_PLACES_API_KEY');
  const place = Deno.env.get('GOOGLE_PLACE_ID');
  if (!key || !place) return reply(503, { error: 'reviews are not set up' });
  try {
    const res = await fetch(`https://places.googleapis.com/v1/places/${encodeURIComponent(place)}?languageCode=en`, {
      headers: { 'X-Goog-Api-Key': key, 'X-Goog-FieldMask': 'rating,userRatingCount,googleMapsUri,reviews' },
    });
    if (!res.ok) {
      console.error('places request failed', res.status);
      return reply(502, { error: 'Google did not answer' });
    }
    return reply(200, await res.json());
  } catch {
    return reply(502, { error: 'Google did not answer' });
  }
});
