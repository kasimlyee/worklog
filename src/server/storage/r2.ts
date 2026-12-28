import 'server-only';
import { createHash, createHmac } from 'node:crypto';

/*
 * BR-63: images and videos of reported issues live in a private Cloudflare R2 bucket. The
 * browser uploads and views them through short-lived presigned URLs (AWS Signature V4 in the
 * query string, region "auto", service "s3"), so no file passes through a Netlify function.
 * Signed with node:crypto: the platform is enough, no SDK.
 */

export type R2Config = {
  readonly accountId: string;
  readonly accessKeyId: string;
  readonly secretAccessKey: string;
  readonly bucket: string;
};

const region = 'auto';
const service = 's3';

const sha256Hex = (data: string): string => createHash('sha256').update(data, 'utf8').digest('hex');
const hmac = (key: Buffer | string, data: string): Buffer => createHmac('sha256', key).update(data, 'utf8').digest();

/** RFC 3986 encoding as SigV4 wants it: also !'()*, and "/" kept in paths. */
function encode(value: string, keepSlash = false): string {
  const encoded = encodeURIComponent(value).replace(/[!'()*]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);
  return keepSlash ? encoded.replace(/%2F/g, '/') : encoded;
}

/** `20261228T093000Z` */
function amzDate(now: Date): string {
  return now.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
}

export function objectUrl(config: R2Config, key: string): URL {
  return new URL(`https://${config.accountId}.r2.cloudflarestorage.com/${encode(config.bucket)}/${encode(key, true)}`);
}

/**
 * A URL that allows one method on one object until it expires. A Content-Type, when given,
 * is signed too: a PUT with any other type is refused by R2 (403 SignatureDoesNotMatch).
 */
export function presignUrl(
  config: R2Config,
  request: { readonly method: 'GET' | 'PUT' | 'HEAD'; readonly key: string; readonly contentType?: string; readonly expiresSeconds: number; readonly now: Date },
): string {
  const url = objectUrl(config, request.key);
  const datetime = amzDate(request.now);
  const scope = `${datetime.slice(0, 8)}/${region}/${service}/aws4_request`;
  const headers = new Map<string, string>([['host', url.host]]);
  if (request.contentType !== undefined) {
    headers.set('content-type', request.contentType.trim());
  }
  const signedHeaders = [...headers.keys()].sort().join(';');
  const query = new Map<string, string>([
    ['X-Amz-Algorithm', 'AWS4-HMAC-SHA256'],
    ['X-Amz-Credential', `${config.accessKeyId}/${scope}`],
    ['X-Amz-Date', datetime],
    ['X-Amz-Expires', String(request.expiresSeconds)],
    ['X-Amz-SignedHeaders', signedHeaders],
  ]);
  const canonicalQuery = [...query.entries()]
    .map(([name, value]) => [encode(name), encode(value)] as const)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([name, value]) => `${name}=${value}`)
    .join('&');
  const canonicalHeaders = [...headers.entries()]
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([name, value]) => `${name}:${value}\n`)
    .join('');
  const canonicalRequest = [request.method, url.pathname, canonicalQuery, canonicalHeaders, signedHeaders, 'UNSIGNED-PAYLOAD'].join('\n');
  const stringToSign = ['AWS4-HMAC-SHA256', datetime, scope, sha256Hex(canonicalRequest)].join('\n');
  const signingKey = hmac(hmac(hmac(hmac(`AWS4${config.secretAccessKey}`, datetime.slice(0, 8)), region), service), 'aws4_request');
  const signature = createHmac('sha256', signingKey).update(stringToSign, 'utf8').digest('hex');
  return `${url.origin}${url.pathname}?${canonicalQuery}&X-Amz-Signature=${signature}`;
}

export type StoredObject = { readonly size: number; readonly contentType: string };

/** The object's size and type, or null when it is not there. */
export async function headObject(config: R2Config, key: string, deps: { readonly fetch: typeof fetch; readonly now: Date }): Promise<StoredObject | null> {
  const response = await deps.fetch(presignUrl(config, { method: 'HEAD', key, expiresSeconds: 60, now: deps.now }), {
    method: 'HEAD',
    signal: AbortSignal.timeout(10_000),
    cache: 'no-store',
  });
  if (response.status === 404) {
    return null;
  }
  if (!response.ok) {
    throw new Error(`R2 HEAD failed with ${String(response.status)}`);
  }
  return { size: Number(response.headers.get('content-length') ?? '-1'), contentType: response.headers.get('content-type') ?? '' };
}
