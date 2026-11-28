import { describe, expect, it } from 'vitest';
import { normalizeBaseUrl, isPublicAddress, validatePublicUrl, boundedJson, maskSecret } from '../server/security';
import { endpoint } from '../server/provider';

describe('outbound API boundary', () => {
  it.each(['http://example.com','https://localhost','https://127.0.0.1','https://2130706433','https://0x7f000001','https://[::1]','https://x.local','https://x.internal','https://user:password@example.com','https://example.com:8080','https://example.com/?key=secret','https://example.com/#secret'])('rejects unsafe endpoint %s', value => {
    expect(() => normalizeBaseUrl(value)).toThrow();
  });
  it('normalizes public endpoints and preserves an explicit API prefix', () => {
    expect(normalizeBaseUrl('https://API.Example.com/v1/')).toBe('https://api.example.com/v1');
    expect(endpoint('https://api.example.com/v1', 'models')).toBe('https://api.example.com/v1/models');
    expect(endpoint('https://api.example.com/custom', 'models')).toBe('https://api.example.com/custom/v1/models');
  });
  it.each(['127.0.0.1','10.1.2.3','172.16.0.1','172.31.255.255','192.168.1.1','169.254.169.254','100.64.0.1','198.18.0.1','203.0.113.1','::1','fc00::1','fe80::1','::ffff:8.8.8.8','2001:db8::1','2002:7f00:1::','2001:100::1','3fff::1'])('rejects non-public DNS result %s', value => expect(isPublicAddress(value)).toBe(false));
  it.each(['8.8.8.8','1.1.1.1','172.32.0.1','2606:4700:4700::1111'])('allows global address %s', value => expect(isPublicAddress(value)).toBe(true));
  it('rejects a public name with any private DNS answer', async () => {
    const lookup = (async () => new Response(JSON.stringify({Status:0,Answer:[{type:1,data:'8.8.8.8'},{type:1,data:'10.0.0.1'}]}))) as typeof fetch;
    await expect(validatePublicUrl('https://relay.example', lookup)).rejects.toThrow('公网地址');
  });
  it('fails closed if DNS is unavailable or empty', async () => {
    await expect(validatePublicUrl('https://relay.example', (async () => {throw new Error('offline');}) as typeof fetch)).rejects.toThrow('解析');
    await expect(validatePublicUrl('https://relay.example', (async () => new Response('{"Status":0}')) as typeof fetch)).rejects.toThrow('公网地址');
  });
  it('enforces the streamed response limit even without content-length', async () => {
    await expect(boundedJson(new Response('"' + 'x'.repeat(1000) + '"'),100)).rejects.toThrow('大小限制');
  });
  it('redacts repeated literal API keys from evidence', () => {
    expect(maskSecret('key=a.*+ key=a.*+', 'a.*+')).toBe('key=[REDACTED] key=[REDACTED]');
  });
});
