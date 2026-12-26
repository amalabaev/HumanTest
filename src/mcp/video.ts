/** Serve only the embedded, public demonstration. Decode the requested byte
 * range in base64 groups, including partially requested first and last groups. */
export function streamDemo(request: Request, video: string) {
  const length = (video.length / 4) * 3 - (video.endsWith('==') ? 2 : video.endsWith('=') ? 1 : 0);
  const headers = new Headers({
    'Content-Type': 'video/mp4',
    'X-Content-Type-Options': 'nosniff',
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'public, max-age=1800',
  });
  let start = 0,
    end = length - 1;
  const range = request.method === 'HEAD' ? null : request.headers.get('range');
  const parsed = range && /^bytes=(\d*)-(\d*)$/i.exec(range.trim());
  if (parsed && (parsed[1] || parsed[2])) {
    if (parsed[1]) {
      start = Number(parsed[1]);
      if (parsed[2]) end = Math.min(Number(parsed[2]), end);
    } else start = Math.max(0, length - Number(parsed[2]));
    if (start > end) {
      headers.set('Content-Range', 'bytes */' + length);
      return new Response(null, { status: 416, headers });
    }
    headers.set('Content-Range', 'bytes ' + start + '-' + end + '/' + length);
  }
  const size = end - start + 1;
  headers.set('Content-Length', String(size));
  if (request.method === 'HEAD') return new Response(null, { headers });
  const raw = atob(video.slice(Math.floor(start / 3) * 4, Math.ceil((end + 1) / 3) * 4));
  const bytes = new Uint8Array(size);
  const skip = start % 3;
  for (let i = 0; i < size; i++) bytes[i] = raw.charCodeAt(skip + i);
  return new Response(bytes, { status: headers.has('Content-Range') ? 206 : 200, headers });
}
