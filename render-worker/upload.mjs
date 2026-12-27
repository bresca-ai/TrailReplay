const MULTIPART_THRESHOLD_BYTES = 50 * 1024 * 1024;
const MULTIPART_CHUNK_BYTES = 20 * 1024 * 1024;

// Only reconcile the claimed job on the configured worker. A file GET would
// count as a download, and a URL received in the status body is never fetched.
async function isPublished(send, updateUrl, jobId) {
  try {
    const response = await send(updateUrl, {
      method: 'GET', redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) return false;
    const job = await response.json();
    return job.id === jobId && job.status === 'completed' && job.downloadUrl === updateUrl + '?file=output';
  } catch {
    return false;
  }
}

async function sendPart(send, url, options, partNumber, canRetry) {
  // An ambiguous part write can be repeated within this session. Keep the
  // same byte range and part number, and use only the acknowledged ETag.
  for (let attempt = 0; ; attempt++) {
    let response, part;
    try {
      response = await send(url, options);
      if (response.ok) part = await response.json();
    } catch (error) {
      if (!canRetry || attempt || error?.name === 'AbortError') throw error;
      continue;
    }
    if (!response.ok) throw new Error('Failed to upload MP4 part ' + partNumber + ' (' + response.status + ')');
    if (part?.status === 'completed' && part.ok === true) return null;
    if (part?.partNumber !== partNumber || typeof part.etag !== 'string' || !part.etag.trim()) {
      throw new Error('Invalid MP4 receipt for part ' + partNumber);
    }
    return { partNumber, etag: part.etag };
  }
}

export async function uploadJobVideo({ updateUrl, secret, mp4Buffer, jobId, apiBaseUrl }, send = fetch) {
  const canonical = new URL('/api/render-jobs/' + encodeURIComponent(jobId), apiBaseUrl);
  const knownJob = Boolean(jobId) && !canonical.username && !canonical.password && canonical.href === updateUrl;
  const auth = { Authorization: 'Bearer ' + secret };

  async function publish(url, type, body) {
    // Never replay the whole MP4 or a multipart commit. The first request
    // may already have published the job before the connection dropped.
    let response;
    try {
      response = await send(url, {
        method: 'POST', headers: { ...auth, 'Content-Type': type }, body,
      });
    } catch (error) {
      if (error?.name === 'AbortError') return 'unconfirmed';
    }
    if (response?.ok) return 'completed';
    if (response && response.status < 500 && response.status !== 408) {
      throw new Error('Failed to publish MP4 (' + response.status + ')');
    }

    // R2 can have the bytes while the original request is still updating D1.
    // A negative read is not proof of failure. Leave expiry to the lease owner.
    if (knownJob && await isPublished(send, updateUrl, jobId)) return 'completed';
    return 'unconfirmed';
  }

  if (mp4Buffer.length <= MULTIPART_THRESHOLD_BYTES) {
    return publish(updateUrl, 'video/mp4', mp4Buffer);
  }

  // Starting another session after a lost response could orphan the first.
  const sep = updateUrl.includes('?') ? '&' : '?';
  const start = await send(updateUrl + sep + 'upload=start', { method: 'POST', headers: auth });
  if (!start.ok) throw new Error('Failed to start multipart MP4 upload (' + start.status + ')');
  const started = await start.json();
  if (started?.status === 'completed' && started.ok === true) return 'completed';
  if (typeof started?.uploadId !== 'string' || !started.uploadId.trim()) throw new Error('Missing multipart MP4 upload ID');

  const session = '&uploadId=' + encodeURIComponent(started.uploadId);
  const parts = [];
  for (let offset = 0; offset < mp4Buffer.length; offset += MULTIPART_CHUNK_BYTES) {
    const partNumber = parts.length + 1;
    const url = updateUrl + sep + 'upload=part' + session + '&partNumber=' + partNumber;
    const part = await sendPart(send, url, {
      method: 'POST',
      redirect: 'error',
      headers: { ...auth, 'Content-Type': 'application/octet-stream' },
      body: mp4Buffer.subarray(offset, offset + MULTIPART_CHUNK_BYTES),
    }, partNumber, knownJob);
    if (!part) return 'completed';
    parts.push(part);
  }

  return publish(updateUrl + sep + 'upload=complete' + session, 'application/json',
    JSON.stringify({ parts, outputBytes: mp4Buffer.length }));
}
