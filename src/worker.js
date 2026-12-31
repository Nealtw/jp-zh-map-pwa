/**
 * Cloudflare Worker:
 * - Serves static PWA assets via env.ASSETS
 * - Provides /api/resolve-gmaps to safely expand Google Maps share links (e.g. maps.app.goo.gl)
 *   and extract coordinates + place name without browser CORS issues.
 */

const ALLOWED_GMAPS_HOSTS = new Set([
  'maps.app.goo.gl',
  'goo.gl',
  'maps.google.com',
  'www.google.com',
  'google.com',
  'maps.google.co.jp',
  'www.google.co.jp',
  'google.co.jp',
  'maps.google.com.tw',
  'www.google.com.tw',
  'google.com.tw',
]);

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
    },
  });
}

function isAllowedGoogleMapsUrl(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return false;
    }
    return ALLOWED_GMAPS_HOSTS.has(parsed.hostname.toLowerCase());
  } catch {
    return false;
  }
}

function decodeSafe(str) {
  try {
    return decodeURIComponent(str.replace(/\+/g, ' ')).trim();
  } catch {
    return str.trim();
  }
}

function parseGoogleMapsUrl(rawUrl) {
  let lat = null;
  let lng = null;
  let name = '';

  // 1. Exact pin coordinates in data parameter: !3d<lat>!4d<lng>
  const pinMatch = rawUrl.match(/!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/);
  if (pinMatch) {
    lat = parseFloat(pinMatch[1]);
    lng = parseFloat(pinMatch[2]);
  }

  // 2. Viewport / center coordinates: @<lat>,<lng>
  if (lat === null || lng === null) {
    const atMatch = rawUrl.match(/@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/);
    if (atMatch) {
      lat = parseFloat(atMatch[1]);
      lng = parseFloat(atMatch[2]);
    }
  }

  // 3. Query params: q=lat,lng, ll=lat,lng, query=lat,lng, destination=lat,lng
  try {
    const parsed = new URL(rawUrl);
    for (const key of ['q', 'll', 'query', 'destination', 'center']) {
      const val = parsed.searchParams.get(key);
      if (!val) continue;
      const coordMatch = val.match(/(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)/);
      if (coordMatch && (lat === null || lng === null)) {
        lat = parseFloat(coordMatch[1]);
        lng = parseFloat(coordMatch[2]);
      } else if (!name && key === 'q' && !/^loc:/i.test(val)) {
        name = val.trim();
      }
    }

    // 4. Place name from /maps/place/<Name>/
    const placeMatch = parsed.pathname.match(/\/maps\/place\/([^/]+)/);
    if (placeMatch && placeMatch[1]) {
      const decoded = decodeSafe(placeMatch[1]);
      if (decoded && !/^-?\d+(\.\d+)?,\s*-?\d+(\.\d+)?$/.test(decoded)) {
        name = decoded;
      }
    }
  } catch {
    // Ignore URL parse errors
  }

  const validCoords =
    typeof lat === 'number' &&
    Number.isFinite(lat) &&
    lat >= -90 &&
    lat <= 90 &&
    typeof lng === 'number' &&
    Number.isFinite(lng) &&
    lng >= -180 &&
    lng <= 180;

  return {
    lat: validCoords ? lat : null,
    lng: validCoords ? lng : null,
    name,
  };
}

function extractNameFromHtml(html) {
  const ogMatch = html.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i)
    || html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:title["']/i);
  if (ogMatch && ogMatch[1]) {
    const cleaned = ogMatch[1].replace(/\s*[-–·|]\s*Google\s*(Maps|地圖|マップ).*$/i, '').trim();
    if (cleaned && !/^Google\s*(Maps|地圖|マップ)$/i.test(cleaned)) {
      return cleaned;
    }
  }
  const titleMatch = html.match(/<title[^>]*>([^<]+)<\/title>/i);
  if (titleMatch && titleMatch[1]) {
    const cleaned = titleMatch[1].replace(/\s*[-–·|]\s*Google\s*(Maps|地圖|マップ).*$/i, '').trim();
    if (cleaned && !/^Google\s*(Maps|地圖|マップ)$/i.test(cleaned)) {
      return cleaned;
    }
  }
  return '';
}

async function handleResolveGmaps(request) {
  const url = new URL(request.url);
  const targetUrl = (url.searchParams.get('url') || '').trim();

  if (!targetUrl || !isAllowedGoogleMapsUrl(targetUrl)) {
    return jsonResponse(
      { error: '請提供有效的 Google Maps 連結（例如 maps.app.goo.gl 或 google.com/maps）' },
      400
    );
  }

  // Try direct parse first in case it's already a full URL
  let parsed = parseGoogleMapsUrl(targetUrl);
  let resolvedUrl = targetUrl;

  if (parsed.lat === null || parsed.lng === null) {
    try {
      const resp = await fetch(targetUrl, {
        method: 'GET',
        redirect: 'follow',
        headers: {
          'user-agent': 'Mozilla/5.0 (compatible; JPMapPWA/1.0)',
          'accept-language': 'zh-TW,zh;q=0.9,ja;q=0.8',
        },
      });

      resolvedUrl = resp.url || targetUrl;
      parsed = parseGoogleMapsUrl(resolvedUrl);

      if (parsed.lat === null || parsed.lng === null || !parsed.name) {
        const html = await resp.text();
        if (parsed.lat === null || parsed.lng === null) {
          const htmlParsed = parseGoogleMapsUrl(html);
          if (htmlParsed.lat !== null && htmlParsed.lng !== null) {
            parsed.lat = htmlParsed.lat;
            parsed.lng = htmlParsed.lng;
          }
        }
        if (!parsed.name) {
          parsed.name = extractNameFromHtml(html);
        }
      }
    } catch (err) {
      return jsonResponse({ error: `無法展開短網址：${err.message}` }, 502);
    }
  }

  if (parsed.lat === null || parsed.lng === null) {
    return jsonResponse(
      {
        error: '無法從該連結中解析出經緯度座標，請確認是否為單一地點的 Google Maps 連結。',
        resolvedUrl,
      },
      422
    );
  }

  return jsonResponse({
    lat: parsed.lat,
    lng: parsed.lng,
    name: parsed.name || '',
    resolvedUrl,
  });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === '/api/resolve-gmaps') {
      if (request.method !== 'GET') {
        return jsonResponse({ error: 'Method Not Allowed' }, 405);
      }
      return handleResolveGmaps(request);
    }

    return env.ASSETS.fetch(request);
  },
};
