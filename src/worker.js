/**
 * Cloudflare Worker:
 * - Serves static PWA assets via env.ASSETS
 * - Provides /api/resolve-gmaps to safely expand Google Maps share links (e.g. maps.app.goo.gl?g_st=ac)
 *   step-by-step across redirects, unwrap consent.google.com, extract coordinates from URL or HTML
 *   (including staticmap center / APP_INITIALIZATION_STATE), and cleanly decode UTF-8 / HTML entities.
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
  'consent.google.com',
]);

const BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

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

function fixLatin1Mojibake(str) {
  if (!str) return '';
  // Check if all characters are in 0x00..0xFF and contain high bytes (>= 0x80)
  let hasHighByte = false;
  for (let i = 0; i < str.length; i++) {
    const code = str.charCodeAt(i);
    if (code > 0xff) return str; // Already contains proper Unicode (e.g. CJK)
    if (code >= 0x80) hasHighByte = true;
  }
  if (!hasHighByte) return str;

  try {
    const bytes = new Uint8Array(str.length);
    for (let i = 0; i < str.length; i++) {
      bytes[i] = str.charCodeAt(i);
    }
    const decoded = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    return decoded;
  } catch {
    return str;
  }
}

function decodeHtmlEntities(str) {
  if (!str) return '';
  return str
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => {
      try {
        return String.fromCodePoint(parseInt(hex, 16));
      } catch {
        return _;
      }
    })
    .replace(/&#(\d+);/g, (_, dec) => {
      try {
        return String.fromCodePoint(parseInt(dec, 10));
      } catch {
        return _;
      }
    })
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&middot;/g, '·')
    .replace(/&nbsp;/g, ' ');
}

function decodeUnicodeEscapes(str) {
  if (!str) return '';
  return str.replace(/\\u([0-9a-fA-F]{4})/g, (_, hex) =>
    String.fromCharCode(parseInt(hex, 16))
  );
}

function decodeSafe(str) {
  if (!str) return '';
  let result = str.replace(/\+/g, ' ');
  for (let pass = 0; pass < 2; pass++) {
    if (!/%[0-9A-Fa-f]{2}/.test(result)) break;
    try {
      const next = decodeURIComponent(result);
      if (next === result) break;
      result = next;
    } catch {
      break;
    }
  }
  result = decodeUnicodeEscapes(result);
  result = decodeHtmlEntities(result);
  result = fixLatin1Mojibake(result);
  return result.trim();
}

function cleanPlaceName(rawName) {
  if (!rawName) return '';
  let cleaned = decodeSafe(rawName)
    .replace(/\s*[-–·|]\s*Google\s*(Maps|地圖|マップ).*$/i, '')
    .replace(/^Google\s*(Maps|地圖|マップ)\s*[-–·|]?\s*/i, '')
    .trim();

  if (!cleaned) return '';
  if (/^Google\s*(Maps|地圖|マップ)$/i.test(cleaned)) return '';
  if (/^-?\d+(?:\.\d+)?\s*,\s*-?\d+(?:\.\d+)?$/.test(cleaned)) return '';
  return cleaned;
}

function isValidLatLng(lat, lng) {
  return (
    typeof lat === 'number' &&
    Number.isFinite(lat) &&
    lat >= -90 &&
    lat <= 90 &&
    typeof lng === 'number' &&
    Number.isFinite(lng) &&
    lng >= -180 &&
    lng <= 180 &&
    !(lat === 0 && lng === 0)
  );
}

function unwrapConsentUrl(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.hostname.toLowerCase() === 'consent.google.com') {
      const cont = parsed.searchParams.get('continue');
      if (cont && isAllowedGoogleMapsUrl(cont)) {
        return cont;
      }
    }
  } catch {
    // ignore
  }
  return rawUrl;
}

function parseGoogleMapsUrl(rawUrl) {
  const unwrapped = unwrapConsentUrl(rawUrl);
  let lat = null;
  let lng = null;
  let name = '';

  // Also inspect a percent-decoded copy for encoded !3d / !4d / @lat,lng
  let decodedForRegex = unwrapped;
  try {
    decodedForRegex = decodeURIComponent(unwrapped);
  } catch {
    // ignore
  }

  for (const candidate of [unwrapped, decodedForRegex]) {
    // 1. Exact pin coordinates in data parameter: !3d<lat>!4d<lng>
    if (lat === null || lng === null) {
      const pinMatch = candidate.match(/!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/);
      if (pinMatch) {
        const a = parseFloat(pinMatch[1]);
        const b = parseFloat(pinMatch[2]);
        if (isValidLatLng(a, b)) {
          lat = a;
          lng = b;
        }
      }
    }

    // 2. Viewport / center coordinates: @<lat>,<lng>
    if (lat === null || lng === null) {
      const atMatch = candidate.match(/@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/);
      if (atMatch) {
        const a = parseFloat(atMatch[1]);
        const b = parseFloat(atMatch[2]);
        if (isValidLatLng(a, b)) {
          lat = a;
          lng = b;
        }
      }
    }
  }

  // 3. Query params & /maps/place/<Name>/
  try {
    const parsed = new URL(unwrapped);
    for (const key of ['q', 'll', 'query', 'destination', 'center', 'sll', 'daddr']) {
      const val = parsed.searchParams.get(key);
      if (!val) continue;
      const coordMatch = val.match(/(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)/);
      if (coordMatch && (lat === null || lng === null)) {
        const a = parseFloat(coordMatch[1]);
        const b = parseFloat(coordMatch[2]);
        if (isValidLatLng(a, b)) {
          lat = a;
          lng = b;
        }
      } else if (!name && (key === 'q' || key === 'query') && !/^loc:/i.test(val)) {
        name = cleanPlaceName(val);
      }
    }

    const placeMatch = parsed.pathname.match(/\/maps\/place\/([^/]+)/);
    if (placeMatch && placeMatch[1]) {
      const candidateName = cleanPlaceName(placeMatch[1]);
      if (candidateName) {
        name = candidateName;
      }
    }
  } catch {
    // Ignore URL parse errors
  }

  return {
    lat: isValidLatLng(lat, lng) ? lat : null,
    lng: isValidLatLng(lat, lng) ? lng : null,
    name,
  };
}

function extractFromHtml(html) {
  let lat = null;
  let lng = null;
  let name = '';
  let nextUrl = '';

  // 1. Check canonical / og:url / meta refresh for full google.com/maps URL
  const urlPatterns = [
    /<link[^>]+rel=["']canonical["'][^>]+href=["']([^"']+)["']/i,
    /<meta[^>]+property=["']og:url["'][^>]+content=["']([^"']+)["']/i,
    /<meta[^>]+http-equiv=["']refresh["'][^>]+content=["'][^"']*url=([^"';\s]+)/i,
  ];
  for (const re of urlPatterns) {
    const m = html.match(re);
    if (m && m[1]) {
      const candidate = decodeHtmlEntities(m[1]).trim();
      if (isAllowedGoogleMapsUrl(candidate)) {
        const parsed = parseGoogleMapsUrl(candidate);
        if (parsed.lat !== null && parsed.lng !== null) {
          lat = parsed.lat;
          lng = parsed.lng;
        }
        if (parsed.name && !name) {
          name = parsed.name;
        }
        if (!nextUrl && candidate.includes('/maps/')) {
          nextUrl = candidate;
        }
      }
    }
  }

  // 2. Check embedded Google Maps staticmap URL in og:image / itemprop="image"
  if (lat === null || lng === null) {
    const staticMapMatch = html.match(
      /maps\.google\.com\/maps\/api\/staticmap\?[^"'\s]*?center=(-?\d+(?:\.\d+)?)(?:%2C|,)(-?\d+(?:\.\d+)?)/i
    );
    if (staticMapMatch) {
      const a = parseFloat(staticMapMatch[1]);
      const b = parseFloat(staticMapMatch[2]);
      if (isValidLatLng(a, b)) {
        lat = a;
        lng = b;
      }
    }
  }

  // 3. Check raw !3d<lat>!4d<lng> or @<lat>,<lng> embedded in HTML/JSON
  if (lat === null || lng === null) {
    const htmlParsed = parseGoogleMapsUrl(html);
    if (htmlParsed.lat !== null && htmlParsed.lng !== null) {
      lat = htmlParsed.lat;
      lng = htmlParsed.lng;
    }
  }

  // 4. Check APP_INITIALIZATION_STATE coordinate triple: [null,null,lat,lng]
  if (lat === null || lng === null) {
    const appStateMatch = html.match(/\[null,null,(-?\d+\.\d{3,}),(-?\d+\.\d{3,})\]/);
    if (appStateMatch) {
      const a = parseFloat(appStateMatch[1]);
      const b = parseFloat(appStateMatch[2]);
      if (isValidLatLng(a, b)) {
        lat = a;
        lng = b;
      }
    }
  }

  // 5. Extract place name from og:title, itemprop="name", or <title>
  if (!name) {
    const namePatterns = [
      /<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i,
      /<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:title["']/i,
      /<meta[^>]+itemprop=["']name["'][^>]+content=["']([^"']+)["']/i,
      /<meta[^>]+content=["']([^"']+)["'][^>]+itemprop=["']name["']/i,
      /<title[^>]*>([^<]+)<\/title>/i,
    ];
    for (const re of namePatterns) {
      const m = html.match(re);
      if (m && m[1]) {
        const cleaned = cleanPlaceName(m[1]);
        if (cleaned) {
          name = cleaned;
          break;
        }
      }
    }
  }

  return { lat, lng, name, nextUrl };
}

async function resolveGoogleMapsTarget(initialUrl) {
  let currentUrl = unwrapConsentUrl(initialUrl);
  let best = parseGoogleMapsUrl(currentUrl);
  let resolvedUrl = currentUrl;

  if (best.lat !== null && best.lng !== null && best.name) {
    return { ...best, resolvedUrl };
  }

  // Step-by-step manual redirect following so we capture intermediate Location headers
  // BEFORE any consent.google.com redirect drops them.
  let finalResponse = null;

  for (let hop = 0; hop < 8; hop++) {
    if (!isAllowedGoogleMapsUrl(currentUrl)) {
      break;
    }

    const resp = await fetch(currentUrl, {
      method: 'GET',
      redirect: 'manual',
      headers: {
        'user-agent': BROWSER_UA,
        'accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'accept-language': 'zh-TW,zh;q=0.9,ja;q=0.8,en;q=0.7',
      },
    });

    if (resp.status >= 300 && resp.status < 400) {
      const loc = resp.headers.get('location');
      if (!loc) break;

      const nextUrl = unwrapConsentUrl(new URL(loc, currentUrl).toString());
      resolvedUrl = nextUrl;

      const parsed = parseGoogleMapsUrl(nextUrl);
      if (parsed.lat !== null && parsed.lng !== null) {
        best.lat = parsed.lat;
        best.lng = parsed.lng;
      }
      if (parsed.name && !best.name) {
        best.name = parsed.name;
      }

      if (best.lat !== null && best.lng !== null && best.name) {
        return { ...best, resolvedUrl };
      }

      currentUrl = nextUrl;
      continue;
    }

    finalResponse = resp;
    resolvedUrl = resp.url || currentUrl;
    break;
  }

  if (finalResponse && (best.lat === null || best.lng === null || !best.name)) {
    const html = await finalResponse.text();
    const fromHtml = extractFromHtml(html);

    if (best.lat === null || best.lng === null) {
      if (fromHtml.lat !== null && fromHtml.lng !== null) {
        best.lat = fromHtml.lat;
        best.lng = fromHtml.lng;
      }
    }
    if (!best.name && fromHtml.name) {
      best.name = fromHtml.name;
    }
    if (fromHtml.nextUrl) {
      resolvedUrl = fromHtml.nextUrl;
    }
  }

  return { ...best, resolvedUrl };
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

  try {
    // First attempt with original URL; if maps.app.goo.gl has ?g_st=... and fails,
    // retry without query string (strips app-link deep-link hint ?g_st=ac / ?g_st=ic).
    let result = await resolveGoogleMapsTarget(targetUrl);

    if (result.lat === null || result.lng === null) {
      try {
        const parsedTarget = new URL(targetUrl);
        if (parsedTarget.hostname.toLowerCase() === 'maps.app.goo.gl' && parsedTarget.search) {
          const stripped = `${parsedTarget.origin}${parsedTarget.pathname}`;
          const retry = await resolveGoogleMapsTarget(stripped);
          if (retry.lat !== null && retry.lng !== null) {
            result = retry;
          }
        }
      } catch {
        // ignore
      }
    }

    if (result.lat === null || result.lng === null) {
      return jsonResponse(
        {
          error: '無法從該連結解析出經緯度座標，請確認是否為單一地點的 Google Maps 連結。',
          resolvedUrl: result.resolvedUrl,
        },
        422
      );
    }

    return jsonResponse({
      lat: result.lat,
      lng: result.lng,
      name: result.name || '',
      resolvedUrl: result.resolvedUrl,
    });
  } catch (err) {
    return jsonResponse({ error: `無法展開短網址：${err.message}` }, 502);
  }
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
