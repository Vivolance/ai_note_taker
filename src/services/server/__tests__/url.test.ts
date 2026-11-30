import { connectionWarnings, joinUrl, parseServerUrl, type ParsedServerUrl } from '../url';

const parse = (input: string): ParsedServerUrl => {
  const result = parseServerUrl(input);
  if (!result.ok) throw new Error(result.error);
  return result.value;
};

describe('parseServerUrl', () => {
  it('adds http:// when the scheme is missing and strips trailing slashes', () => {
    expect(parse('192.168.1.20:8038/').url).toBe('http://192.168.1.20:8038');
    expect(parse('  HTTPS://Api.Example.com/v1// ').url).toBe('https://api.example.com/v1');
  });

  it('classifies loopback, LAN, VPN and public hosts', () => {
    expect(parse('localhost:8038')).toMatchObject({ isLoopback: true, isLocalNetwork: false, port: 8038 });
    expect(parse('127.0.0.1:8038').isLoopback).toBe(true);
    expect(parse('http://[::1]:8038').isLoopback).toBe(true);
    for (const host of ['192.168.114.185', '10.0.2.2', '172.20.1.5', '100.101.102.103', 'my-pc.local', 'mypc']) {
      expect(parse(`${host}:8038`).isLocalNetwork).toBe(true);
    }
    expect(parse('172.32.0.1:8038').isLocalNetwork).toBe(false);
    expect(parse('https://example.com').isLocalNetwork).toBe(false);
  });

  it('rejects invalid input with a helpful message', () => {
    expect(parseServerUrl('')).toEqual({ ok: false, error: 'Enter the server address.' });
    expect(parseServerUrl('ftp://host')).toEqual({ ok: false, error: 'Only http:// and https:// addresses are supported.' });
    expect(parseServerUrl('http://host:70000')).toEqual({ ok: false, error: 'The port must be between 1 and 65535.' });
    for (const bad of ['http://', 'my host:80', 'http://a..b', 'http://host:80?x=1']) {
      expect(parseServerUrl(bad).ok).toBe(false);
    }
  });
});

describe('connectionWarnings', () => {
  it('explains that localhost on a phone is the phone itself', () => {
    const [warning] = connectionWarnings(parse('localhost:8038'));
    expect(warning).toMatch(/means the phone itself/);
    expect(warning).toContain('adb reverse tcp:8038 tcp:8038');
  });

  it('warns about plain http to public hosts only', () => {
    expect(connectionWarnings(parse('http://example.com'))).toHaveLength(1);
    expect(connectionWarnings(parse('https://example.com'))).toEqual([]);
    expect(connectionWarnings(parse('http://192.168.1.20:8038'))).toEqual([]);
  });
});

describe('joinUrl', () => {
  it('joins with exactly one slash', () => {
    expect(joinUrl('http://h:1', '')).toBe('http://h:1');
    expect(joinUrl('http://h:1/api', '/meetings')).toBe('http://h:1/api/meetings');
    expect(joinUrl('http://h:1/', 'health')).toBe('http://h:1/health');
  });
});
