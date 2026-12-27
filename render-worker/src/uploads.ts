/**
 * Ledger of MP4 uploads. Every upload writes to its own key, recorded in D1
 * before any bytes are accepted, so leftovers can be removed by record and
 * never by listing the bucket.
 *
 * Publishing and discarding are both single conditional D1 writes. Publishing
 * needs an open attempt, discarding needs a finished job which does not point
 * at the key. Whichever commits first excludes the other.
 *
 * Keys without a record (exports/<job>.mp4, from older workers and the Pages
 * endpoints) are never deleted here.
 */
interface UploadEnv {
  LEADS_DB: D1Database;
  EXPORTS_BUCKET: R2Bucket;
  /** Leftover uploads are only deleted when this is exactly "on". */
  UPLOAD_CLEANUP?: string;
}

const HOUR_MS = 60 * 60 * 1000;
const SWEEP_LIMIT = 20;
const after = (ms: number) => new Date(Date.now() + ms).toISOString();

/** Extra condition for the UPDATE that publishes a job. Bind the output key twice. */
export const PUBLISHABLE_SQL = `(? = 'exports/' || render_jobs.id || '.mp4' OR EXISTS (
  SELECT 1 FROM render_upload_attempts a
  WHERE a.output_key = ? AND a.job_id = render_jobs.id AND a.state = 'open'))`;

async function record(env: UploadEnv, jobId: string, outputKey: string, uploadId: string | null) {
  await env.LEADS_DB.prepare(
    `INSERT INTO render_upload_attempts (output_key, job_id, upload_id, sweep_after, created_at)
     VALUES (?, ?, ?, ?, ?)`,
  ).bind(outputKey, jobId, uploadId, after(HOUR_MS), after(0)).run();
}

const newKey = (jobId: string) => `exports/${jobId}-${crypto.randomUUID()}.mp4`;

export async function openDirectUpload(env: UploadEnv, jobId: string): Promise<string> {
  const outputKey = newKey(jobId);
  await record(env, jobId, outputKey, null);
  return outputKey;
}

export async function openMultipartUpload(env: UploadEnv, jobId: string) {
  const outputKey = newKey(jobId);
  const multipart = await env.EXPORTS_BUCKET.createMultipartUpload(outputKey, {
    httpMetadata: { contentType: 'video/mp4' },
  });
  try {
    await record(env, jobId, outputKey, multipart.uploadId);
  } catch (error) {
    // The ID has not been handed out, so this session can have no parts.
    await multipart.abort().catch(() => {});
    throw error;
  }
  return { uploadId: multipart.uploadId, outputKey };
}

/** Sessions opened by an older worker have no record and keep the shared key. */
export async function multipartOutputKey(env: UploadEnv, jobId: string, uploadId: string): Promise<string> {
  const row = await env.LEADS_DB.prepare(
    'SELECT output_key FROM render_upload_attempts WHERE job_id = ? AND upload_id = ?',
  ).bind(jobId, uploadId).first<{ output_key: string }>();
  return row?.output_key ?? `exports/${jobId}.mp4`;
}

/** Remove one unpublished upload. Safe to repeat, or to interrupt at any point. */
export async function discardUpload(env: UploadEnv, outputKey: string): Promise<boolean> {
  if (env.UPLOAD_CLEANUP !== 'on') return false;
  const fenced = await env.LEADS_DB.prepare(
    `UPDATE render_upload_attempts SET state = 'discarded', sweep_after = ?
     WHERE output_key = ? AND EXISTS (
       SELECT 1 FROM render_jobs j
       WHERE j.id = render_upload_attempts.job_id
         AND j.output_key IS NOT render_upload_attempts.output_key
         AND (j.status = 'failed' OR (j.status = 'completed' AND j.output_key IS NOT NULL)))`,
  ).bind(after(24 * HOUR_MS), outputKey).run();
  if (fenced.meta?.changes !== 1) return false;

  const row = await env.LEADS_DB.prepare(
    'SELECT upload_id FROM render_upload_attempts WHERE output_key = ?',
  ).bind(outputKey).first<{ upload_id: string | null }>();
  if (row?.upload_id) {
    try {
      await env.EXPORTS_BUCKET.resumeMultipartUpload(outputKey, row.upload_id).abort();
    } catch (error) {
      // Already completed, aborted or expired. Any other error is retried.
      if (!/10024|does not exist/i.test(String(error))) throw error;
    }
  }
  await env.EXPORTS_BUCKET.delete(outputKey);
  await env.LEADS_DB.prepare(
    'UPDATE render_upload_attempts SET cleaned_at = COALESCE(cleaned_at, ?) WHERE output_key = ?',
  ).bind(after(0), outputKey).run();
  return true;
}

/**
 * Scheduled pass. A discarded upload is visited once more a day later, for a
 * writer which was still sending bytes the first time. Only then is its record
 * dropped.
 */
export async function sweepUploads(env: UploadEnv): Promise<void> {
  const { results } = await env.LEADS_DB.prepare(
    `SELECT output_key, cleaned_at FROM render_upload_attempts
     WHERE sweep_after <= ? ORDER BY sweep_after LIMIT ${SWEEP_LIMIT}`,
  ).bind(after(0)).all<{ output_key: string; cleaned_at: string | null }>();
  let discarded = 0;
  let kept = 0;
  for (const { output_key: outputKey, cleaned_at: cleanedAt } of results ?? []) {
    try {
      const published = await env.LEADS_DB.prepare(
        `DELETE FROM render_upload_attempts WHERE output_key = ? AND state = 'open' AND EXISTS (
           SELECT 1 FROM render_jobs j
           WHERE j.id = render_upload_attempts.job_id AND j.output_key = render_upload_attempts.output_key)`,
      ).bind(outputKey).run();
      if (published.meta?.changes) continue;
      if (await discardUpload(env, outputKey)) {
        discarded += 1;
        if (cleanedAt && cleanedAt <= after(-23 * HOUR_MS)) {
          await env.LEADS_DB.prepare('DELETE FROM render_upload_attempts WHERE output_key = ?').bind(outputKey).run();
        }
        continue;
      }
    } catch (error) {
      console.warn('Upload cleanup will retry:', outputKey, error);
    }
    // Still rendering, cleanup off, job row gone or a failed attempt. Move it
    // back so it cannot hold up the others.
    kept += 1;
    await env.LEADS_DB.prepare('UPDATE render_upload_attempts SET sweep_after = ? WHERE output_key = ?')
      .bind(after(HOUR_MS), outputKey).run();
  }
  if (discarded || kept) {
    console.log(`Upload cleanup ${env.UPLOAD_CLEANUP === 'on' ? 'on' : 'off'}: ${discarded} discarded, ${kept} kept`);
  }
}
