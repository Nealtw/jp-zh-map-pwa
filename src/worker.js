/**
 * Cloudflare Worker:
 * - Serves static PWA assets via env.ASSETS
 * - Provides /api/resolve-gmaps to:
 *   1. Expand Google Maps short links (including Android maps.app.goo.gl?g_st=ac)
 *   2. Extract clean place name + separate address (strictly rejecting URLs as names)
 *   3. Extract exact coordinates from URL/HTML, or fallback-geocode name & address via Nominatim/Photon
 *   4. Fetch Japanese original name (name_ja) from Google Maps hl=ja or OSM Nominatim namedetails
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
  let hasHighByte = false;
  for (let i = 0; i < str.length; i++) {
    const code = str.charCodeAt(i);
    if (code > 0xff) return str;
    if (code >= 0x80) hasHighByte = true;
  }
  if (!hasHighByte) return str;

  try {
    const bytes = new Uint8Array(str.length);
    for (let i = 0; i < str.length; i++) {
      bytes[i] = str.charCodeAt(i);
    }
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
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
  let result = String(str).replace(/\+/g, ' ');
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

function isGarbageName(str) {
  if (!str) return true;
  if (/^https?:\/\//i.test(str) || str.includes('://') || /google\.com\/maps/i.test(str)) {
    return true;
  }
  if (/^Google\s*(Maps|地圖|マップ)?$/i.test(str)) {
    return true;
  }
  if (/^-?\d+(?:\.\d+)?\s*,\s*-?\d+(?:\.\d+)?$/.test(str)) {
    return true;
  }
  if (/^(Before you continue|Sign in|登入|ログイン|Consent)/i.test(str)) {
    return true;
  }
  return false;
}

/**
 * Split a Google Maps label that contains both place name and address,
 * e.g. "名古屋榮弗爾札飯店 · 3 Chome-17-25 Sakae..." or
 * "名古屋榮弗爾札飯店 3 Chome-17-25 Sakae, Naka Ward, Nagoya, Aichi 460-0008日本"
 */
function splitNameAndAddress(rawLabel) {
  const cleaned = decodeSafe(rawLabel)
    .replace(/\s*[-–|]\s*Google\s*(Maps|地圖|マップ).*$/i, '')
    .replace(/^Google\s*(Maps|地圖|マップ)\s*[-–·|]?\s*/i, '')
    .trim();

  if (isGarbageName(cleaned)) {
    return { name: '', address: '' };
  }

  // 1. Google Maps og:title separator: "Place Name · Address"
  const dotIdx = cleaned.indexOf(' · ');
  if (dotIdx > 0) {
    const left = cleaned.slice(0, dotIdx).trim();
    const right = cleaned.slice(dotIdx + 3).trim();
    return {
      name: isGarbageName(left) ? '' : left,
      address: right,
    };
  }

  // 2. Trailing Japanese / English address inside /maps/place/<Name+Address>/
  const addrPatterns = [
    /\s+(〒\d{3}-\d{4}.*)$/,
    /\s+(日本[、,\s].*)$/,
    /\s+(\d+\s+Chome-.*)$/i,
    /\s+(\d+-\d+-\d+.*)$/,
    /\s+(\d+丁目.*)$/,
  ];
  for (const re of addrPatterns) {
    const m = cleaned.match(re);
    if (m && m.index > 0) {
      const left = cleaned.slice(0, m.index).trim();
      return {
        name: isGarbageName(left) ? '' : left,
        address: m[1].trim(),
      };
    }
  }

  return { name: cleaned, address: '' };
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
  let address = '';

  let decodedForRegex = unwrapped;
  try {
    decodedForRegex = decodeURIComponent(unwrapped);
  } catch {
    // ignore
  }

  for (const candidate of [unwrapped, decodedForRegex]) {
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
        const split = splitNameAndAddress(val);
        if (split.name) {
          name = split.name;
          address = split.address;
        }
      }
    }

    const placeMatch = parsed.pathname.match(/\/maps\/place\/([^/]+)/);
    if (placeMatch && placeMatch[1]) {
      const split = splitNameAndAddress(placeMatch[1]);
      if (split.name) {
        name = split.name;
        if (split.address) address = split.address;
      }
    }
  } catch {
    // Ignore URL parse errors
  }

  return {
    lat: isValidLatLng(lat, lng) ? lat : null,
    lng: isValidLatLng(lat, lng) ? lng : null,
    name,
    address,
  };
}

function extractEmbeddedMapsUrlFromHtml(html) {
  const candidates = [];

  const patterns = [
    /<link[^>]+rel=["']canonical["'][^>]+href=["']([^"']+)["']/i,
    /<meta[^>]+property=["']og:url["'][^>]+content=["']([^"']+)["']/i,
    /<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:url["']/i,
    /<meta[^>]+http-equiv=["']refresh["'][^>]+content=["'][^"']*url=([^"';\s]+)/i,
    /S\.browser_fallback_url=([^;&"'\s]+)/i,
  ];

  for (const re of patterns) {
    const m = html.match(re);
    if (!m || !m[1]) continue;
    let urlStr = decodeHtmlEntities(m[1]).replace(/\\\//g, '/').replace(/\\u0026/g, '&').trim();
    if (urlStr.startsWith('http%3A') || urlStr.startsWith('https%3A')) {
      try {
        urlStr = decodeURIComponent(urlStr);
      } catch {
        // ignore
      }
    }
    urlStr = unwrapConsentUrl(urlStr);
    if (isAllowedGoogleMapsUrl(urlStr) && urlStr.includes('/maps')) {
      candidates.push(urlStr);
    }
  }

  return (
    candidates.find((u) => /!3d|@-?\d|\/maps\/place\//.test(u)) ||
    candidates[0] ||
    ''
  );
}

/**
 * Parse individual <meta ...> tags safely so attributes from adjacent tags can never cross-match.
 */
function extractMetaNameFromHtml(html) {
  const metaTags = html.match(/<meta\b[^>]*>/gi) || [];
  const candidates = [];

  for (const tag of metaTags) {
    const propMatch = tag.match(/\b(?:property|itemprop)=["']([^"']+)["']/i);
    const contentMatch = tag.match(/\bcontent=["']([^"']+)["']/i);
    if (!propMatch || !contentMatch) continue;

    const prop = propMatch[1].toLowerCase();
    if (prop === 'og:title' || prop === 'name') {
      const split = splitNameAndAddress(contentMatch[1]);
      if (split.name) {
        candidates.push({ priority: prop === 'og:title' ? 1 : 2, ...split });
      }
    }
  }

  if (candidates.length > 0) {
    candidates.sort((a, b) => a.priority - b.priority);
    return { name: candidates[0].name, address: candidates[0].address };
  }

  const titleMatch = html.match(/<title[^>]*>([^<]+)<\/title>/i);
  if (titleMatch && titleMatch[1]) {
    const split = splitNameAndAddress(titleMatch[1]);
    if (split.name) return split;
  }

  return { name: '', address: '' };
}

function extractFromHtml(html) {
  let lat = null;
  let lng = null;
  let name = '';
  let address = '';
  const nextUrl = extractEmbeddedMapsUrlFromHtml(html);

  if (nextUrl) {
    const parsed = parseGoogleMapsUrl(nextUrl);
    if (parsed.lat !== null && parsed.lng !== null) {
      lat = parsed.lat;
      lng = parsed.lng;
    }
    if (parsed.name) name = parsed.name;
    if (parsed.address) address = parsed.address;
  }

  const normalizedHtml = html.replace(/\\\//g, '/').replace(/\\u0026/g, '&').replace(/&amp;/g, '&');

  if (lat === null || lng === null) {
    const staticPatterns = [
      /maps\.google\.com\/maps\/api\/staticmap\?[^"'\s]*?(?:center|markers)=(?:[^&"'\s]*?(?:%7C|\|))?(-?\d+\.\d+)(?:%2C|,)(-?\d+\.\d+)/i,
      /[?&]center=(-?\d+\.\d+)(?:%2C|,)(-?\d+\.\d+)/i,
    ];
    for (const re of staticPatterns) {
      const m = normalizedHtml.match(re);
      if (m) {
        const a = parseFloat(m[1]);
        const b = parseFloat(m[2]);
        if (isValidLatLng(a, b)) {
          lat = a;
          lng = b;
          break;
        }
      }
    }
  }

  if (lat === null || lng === null) {
    const htmlParsed = parseGoogleMapsUrl(normalizedHtml);
    if (htmlParsed.lat !== null && htmlParsed.lng !== null) {
      lat = htmlParsed.lat;
      lng = htmlParsed.lng;
    }
  }

  if (lat === null || lng === null) {
    const appStateMatch = normalizedHtml.match(/\[null,null,(-?\d+\.\d{3,}),(-?\d+\.\d{3,})\]/);
    if (appStateMatch) {
      const a = parseFloat(appStateMatch[1]);
      const b = parseFloat(appStateMatch[2]);
      if (isValidLatLng(a, b)) {
        lat = a;
        lng = b;
      }
    }
  }

  const meta = extractMetaNameFromHtml(html);
  if (meta.name) {
    name = meta.name;
    if (meta.address && !address) address = meta.address;
  }

  return { lat, lng, name, address, nextUrl };
}

function withLangParam(rawUrl, hl) {
  try {
    const u = new URL(rawUrl);
    u.searchParams.set('hl', hl);
    return u.toString();
  } catch {
    return rawUrl;
  }
}

async function fetchLocalizedMeta(targetUrl, hl, acceptLanguage) {
  const urlWithLang = withLangParam(targetUrl, hl);
  const resp = await fetch(urlWithLang, {
    method: 'GET',
    redirect: 'follow',
    headers: {
      'user-agent': BROWSER_UA,
      'accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      'accept-language': acceptLanguage,
    },
  });
  if (!resp.ok) return null;
  const html = await resp.text();
  return extractFromHtml(html);
}

async function geocodeSingleQuery(query) {
  if (!query || isGarbageName(query)) return null;

  // 1. Try Nominatim (excellent for Japanese & romanized addresses + returns namedetails)
  try {
    const nomResp = await fetch(
      `https://nominatim.openstreetmap.org/search?format=jsonv2&q=${encodeURIComponent(query)}&namedetails=1&limit=1`,
      {
        headers: {
          'user-agent': 'jp-zh-map-pwa/1.0 (https://github.com/Nealtw/jp-zh-map-pwa)',
          'accept-language': 'ja,zh-TW;q=0.8',
        },
      }
    );
    if (nomResp.ok) {
      const items = await nomResp.json();
      const first = Array.isArray(items) ? items[0] : null;
      if (first) {
        const lat = Number(first.lat);
        const lng = Number(first.lon);
        if (isValidLatLng(lat, lng)) {
          const nd = first.namedetails || {};
          return {
            lat,
            lng,
            name_ja: nd['name:ja'] || nd.name || '',
            name_zh: nd['name:zh-Hant'] || nd['name:zh'] || '',
          };
        }
      }
    }
  } catch {
    // fallback to Photon
  }

  // 2. Fallback to Photon
  try {
    const resp = await fetch(
      `https://photon.komoot.io/api/?q=${encodeURIComponent(query)}&limit=1`,
      { headers: { 'user-agent': 'jp-zh-map-pwa/1.0' } }
    );
    if (resp.ok) {
      const data = await resp.json();
      const feat = data && Array.isArray(data.features) ? data.features[0] : null;
      if (feat && feat.geometry && Array.isArray(feat.geometry.coordinates)) {
        const [lng, lat] = feat.geometry.coordinates;
        if (isValidLatLng(Number(lat), Number(lng))) {
          return { lat: Number(lat), lng: Number(lng), name_ja: '', name_zh: '' };
        }
      }
    }
  } catch {
    // ignore
  }

  return null;
}

async function geocodeFallback(name, address) {
  const queries = [];
  if (name) queries.push(name);
  if (address) {
    // Clean Japanese/English mixed address like "3 Chome-17-25 Sakae, Naka Ward, Nagoya, Aichi 460-0008日本"
    const cleanedAddr = address
      .replace(/日本$/g, ' Japan')
      .replace(/(\d+)\s+Chome-/gi, '$1-')
      .trim();
    if (cleanedAddr) queries.push(cleanedAddr);
    if (name && cleanedAddr) queries.push(`${name} ${cleanedAddr}`);
  }

  for (const q of queries) {
    const hit = await geocodeSingleQuery(q);
    if (hit) return hit;
  }
  return null;
}

async function reverseLookupJapaneseName(lat, lng) {
  try {
    const resp = await fetch(
      `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${encodeURIComponent(lat)}&lon=${encodeURIComponent(lng)}&zoom=18&namedetails=1`,
      {
        headers: {
          'user-agent': 'jp-zh-map-pwa/1.0 (https://github.com/Nealtw/jp-zh-map-pwa)',
          'accept-language': 'ja',
        },
      }
    );
    if (!resp.ok) return '';
    const data = await resp.json();
    const nd = (data && data.namedetails) || {};
    const candidate = nd['name:ja'] || nd.name || '';
    // Only use if it looks like an actual place/building name (not just a ward/district)
    if (candidate && data.category && data.category !== 'boundary' && data.category !== 'place') {
      return candidate.trim();
    }
    return '';
  } catch {
    return '';
  }
}

async function resolveGoogleMapsTarget(initialUrl) {
  let currentUrl = unwrapConsentUrl(initialUrl);
  let best = parseGoogleMapsUrl(currentUrl);
  let resolvedUrl = currentUrl;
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
      if (parsed.name && !best.name) best.name = parsed.name;
      if (parsed.address && !best.address) best.address = parsed.address;

      currentUrl = nextUrl;
      continue;
    }

    finalResponse = resp;
    resolvedUrl = resp.url || currentUrl;
    break;
  }

  if (finalResponse) {
    const html = await finalResponse.text();
    const fromHtml = extractFromHtml(html);

    if (best.lat === null || best.lng === null) {
      if (fromHtml.lat !== null && fromHtml.lng !== null) {
        best.lat = fromHtml.lat;
        best.lng = fromHtml.lng;
      }
    }
    if (fromHtml.name && !best.name) best.name = fromHtml.name;
    if (fromHtml.address && !best.address) best.address = fromHtml.address;

    if (fromHtml.nextUrl && fromHtml.nextUrl !== resolvedUrl) {
      resolvedUrl = fromHtml.nextUrl;
      const deep = parseGoogleMapsUrl(fromHtml.nextUrl);
      if (best.lat === null && deep.lat !== null) {
        best.lat = deep.lat;
        best.lng = deep.lng;
      }
      if (deep.name && !best.name) best.name = deep.name;
      if (deep.address && !best.address) best.address = deep.address;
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
    let result = await resolveGoogleMapsTarget(targetUrl);

    if (result.lat === null || result.lng === null) {
      try {
        const parsedTarget = new URL(targetUrl);
        if (parsedTarget.hostname.toLowerCase() === 'maps.app.goo.gl' && parsedTarget.search) {
          const stripped = `${parsedTarget.origin}${parsedTarget.pathname}`;
          const retry = await resolveGoogleMapsTarget(stripped);
          if (retry.lat !== null && retry.lng !== null) {
            result = retry;
          } else if ((retry.name || retry.address) && !result.name) {
            result = retry;
          }
        }
      } catch {
        // ignore
      }
    }

    let nameZh = result.name || '';
    let nameJa = '';
    let address = result.address || '';

    const canonicalMapsUrl =
      result.resolvedUrl && isAllowedGoogleMapsUrl(result.resolvedUrl) && result.resolvedUrl.includes('/maps')
        ? result.resolvedUrl
        : targetUrl;

    const [zhRes, jaRes] = await Promise.allSettled([
      fetchLocalizedMeta(canonicalMapsUrl, 'zh-TW', 'zh-TW,zh;q=0.9'),
      fetchLocalizedMeta(canonicalMapsUrl, 'ja', 'ja,en;q=0.8'),
    ]);

    if (zhRes.status === 'fulfilled' && zhRes.value) {
      if (zhRes.value.name) nameZh = zhRes.value.name;
      if (zhRes.value.address && !address) address = zhRes.value.address;
      if (result.lat === null && zhRes.value.lat !== null) {
        result.lat = zhRes.value.lat;
        result.lng = zhRes.value.lng;
      }
    }

    if (jaRes.status === 'fulfilled' && jaRes.value) {
      if (jaRes.value.name) nameJa = jaRes.value.name;
      if (jaRes.value.address && !address) address = jaRes.value.address;
      if (result.lat === null && jaRes.value.lat !== null) {
        result.lat = jaRes.value.lat;
        result.lng = jaRes.value.lng;
      }
    }

    // Fallback geocode using clean place name and/or address when Android link has no @lat,lng
    if ((result.lat === null || result.lng === null) && (nameZh || nameJa || address)) {
      const geo = await geocodeFallback(nameJa || nameZh, address);
      if (geo) {
        result.lat = geo.lat;
        result.lng = geo.lng;
        if (!nameJa && geo.name_ja) nameJa = geo.name_ja;
      }
    }

    // If Google Maps didn't return a distinct Japanese name (e.g. consent wall), try OSM reverse lookup at exact pin
    if (result.lat !== null && result.lng !== null && (!nameJa || nameJa === nameZh)) {
      const osmJa = await reverseLookupJapaneseName(result.lat, result.lng);
      if (osmJa) {
        nameJa = osmJa;
      }
    }

    if (result.lat === null || result.lng === null) {
      return jsonResponse(
        {
          error: '無法從該連結解析出經緯度座標，請確認是否為單一地點的 Google Maps 連結。',
          resolvedUrl: result.resolvedUrl,
          parsedName: nameZh,
          parsedAddress: address,
        },
        422
      );
    }

    return jsonResponse({
      lat: result.lat,
      lng: result.lng,
      name: nameZh || nameJa || '',
      name_zh: nameZh || nameJa || '',
      name_ja: nameJa || '',
      address,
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
