export default async (request, context) => {
  const url = new URL(request.url);
  
  // Extract target URL from query string (?url=...) or the URL pathname
  const targetUrlStr = url.searchParams.get('url') || url.pathname.slice(1);
  
  if (!targetUrlStr) {
    return new Response('Missing target URL. Usage: https://netlify.app', { 
      status: 400,
      headers: { 'Content-Type': 'text/plain' }
    });
  }

  try {
    const targetUrl = new URL(targetUrlStr);
    
    // Copy incoming headers and update origin/host to match target
    const newHeaders = new Headers(request.headers);
    newHeaders.set('Host', targetUrl.host);
    newHeaders.set('Origin', targetUrl.origin);
    newHeaders.set('Referer', targetUrl.origin);

    // Fetch the raw media asset or manifest file
    const response = await fetch(targetUrl.toString(), {
      method: request.method,
      headers: newHeaders,
      body: request.body ? request.body : undefined
    });

    // Generate strict global CORS headers
    const corsHeaders = new Headers(response.headers);
    corsHeaders.set('Access-Control-Allow-Origin', '*');
    corsHeaders.set('Access-Control-Allow-Methods', 'GET, HEAD, POST, OPTIONS');
    corsHeaders.set('Access-Control-Allow-Headers', '*');
    corsHeaders.set('Access-Control-Expose-Headers', '*');

    // Instantly handle browser CORS preflight checks
    if (request.method === 'OPTIONS') {
      return new Response(null, { headers: corsHeaders });
    }

    const contentType = response.headers.get('content-type') || '';
    
    // Intercept and rewrite HLS (M3U8) and DASH (MPD) streaming manifests
    if (contentType.includes('mpegurl') || contentType.includes('mpegURL') || contentType.includes('dash+xml')) {
      let text = await response.text();
      const baseProxyUrl = `${url.origin}/?url=`;
      
      if (contentType.includes('dash+xml')) {
        // Rewrite relative chunks for DASH using the BaseURL tag injection
        if (!text.includes('<BaseURL>')) {
          const baseUrl = targetUrl.href.substring(0, targetUrl.href.lastIndexOf('/') + 1);
          text = text.replace('<MPD', `<MPD><BaseURL>${baseProxyUrl}${encodeURIComponent(baseUrl)}</BaseURL>`);
        }
      } else {
        // Rewrite paths inside the M3U8 list to loop back into this proxy
        const baseUrl = targetUrl.href.substring(0, targetUrl.href.lastIndexOf('/') + 1);
        text = text.split('\n').map(line => {
          const trimmed = line.trim();
          if (trimmed && !trimmed.startsWith('#')) {
            const absoluteUrl = trimmed.startsWith('http') ? trimmed : new URL(trimmed, baseUrl).href;
            return `${baseProxyUrl}${encodeURIComponent(absoluteUrl)}`;
          }
          return line;
        }).join('\n');
      }
      return new Response(text, { status: response.status, headers: corsHeaders });
    }

    // Pipe large TS/M4S streaming video segments straight through to the player
    return new Response(response.body, { status: response.status, headers: corsHeaders });
  } catch (err) {
    return new Response(`Proxy Error: ${err.message}`, { status: 500, headers: { 'Content-Type': 'text/plain' } });
  }
};
