export async function onRequestGet(context) {
  const provider = (context.env?.TRACKING_PROVIDER || 'hybrid').toLowerCase();
  const has17TrackKey = Boolean(context.env?.TRACKING_17TRACK_KEY?.trim());

  return Response.json(
    {
      ok: true,
      service: 'buscador-correo-pages-functions',
      provider,
      has17TrackKey,
      timestamp: new Date().toISOString(),
    },
    {
      headers: {
        'Cache-Control': 'no-store',
      },
    }
  );
}
