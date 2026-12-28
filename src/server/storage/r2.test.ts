import { describe, expect, it, vi } from 'vitest';
import { headObject, presignUrl, type R2Config } from './r2.ts';

// Expected signatures were produced by aws4fetch 1.0.20 (an independent SigV4 signer) for the
// same request, key and time; the query order differs, the signature must not.
const config: R2Config = { accountId: 'acct123', accessKeyId: 'AKIDEXAMPLE', secretAccessKey: 'wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY', bucket: 'worklog-media' };
const now = new Date('2026-12-28T09:30:00Z');
const key = 'reports/2026/abc-def.png';

const params = (url: string): URLSearchParams => new URL(url).searchParams;

describe('R2 presigned URLs', () => {
  it('BR-63: signs an upload with its Content-Type as aws4fetch does', () => {
    const url = presignUrl(config, { method: 'PUT', key, contentType: 'image/png', expiresSeconds: 600, now });

    expect(url.startsWith('https://acct123.r2.cloudflarestorage.com/worklog-media/reports/2026/abc-def.png?')).toBe(true);
    expect(params(url).get('X-Amz-SignedHeaders')).toBe('content-type;host');
    expect(params(url).get('X-Amz-Credential')).toBe('AKIDEXAMPLE/20261228/auto/s3/aws4_request');
    expect(params(url).get('X-Amz-Signature')).toBe('8ac7f922dfc1ae622359b581b285fbc81abda088ba898a43ec9513e6ba665b61');
  });

  it('BR-63: signs a download as aws4fetch does', () => {
    const url = presignUrl(config, { method: 'GET', key, expiresSeconds: 600, now });

    expect(params(url).get('X-Amz-SignedHeaders')).toBe('host');
    expect(params(url).get('X-Amz-Signature')).toBe('7f602abf18602526a0921430da8cb9ba661860e3ae147cc28f83a8bfbf451ff5');
  });

  it('BR-63: reads an object’s size and type, and null when it is missing', async () => {
    const found = vi.fn(() => Promise.resolve(new Response(null, { status: 200, headers: { 'content-length': '2048', 'content-type': 'image/png' } })));
    const missing = vi.fn(() => Promise.resolve(new Response(null, { status: 404 })));

    expect(await headObject(config, key, { fetch: found, now })).toEqual({ size: 2048, contentType: 'image/png' });
    expect(await headObject(config, key, { fetch: missing, now })).toBeNull();
  });
});
