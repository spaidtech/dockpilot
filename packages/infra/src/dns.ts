import dns from 'node:dns/promises';

export interface DnsVerificationResult {
  verified: boolean;
  resolvedIps: string[];
  resolvedCnames: string[];
  detail: string;
}

export async function verifyDomainDns(
  hostname: string,
  expectedServerIp?: string,
  expectedCnameTarget?: string,
): Promise<DnsVerificationResult> {
  if (hostname.endsWith('.local')) {
    return {
      verified: false,
      resolvedIps: [],
      resolvedCnames: [],
      detail: 'Local development domains (.local) cannot receive public Let’s Encrypt certificates.',
    };
  }

  const resolvedIps: string[] = [];
  const resolvedCnames: string[] = [];

  try {
    const ipv4 = await dns.resolve4(hostname);
    resolvedIps.push(...ipv4);
  } catch {
    // ignore NXDOMAIN/NODATA
  }

  try {
    const ipv6 = await dns.resolve6(hostname);
    resolvedIps.push(...ipv6);
  } catch {
    // ignore
  }

  try {
    const cnames = await dns.resolveCname(hostname);
    resolvedCnames.push(...cnames);
  } catch {
    // ignore
  }

  if (resolvedIps.length === 0 && resolvedCnames.length === 0) {
    return {
      verified: false,
      resolvedIps,
      resolvedCnames,
      detail: `No A, AAAA, or CNAME DNS records found for ${hostname}.`,
    };
  }

  if (expectedServerIp && !resolvedIps.includes(expectedServerIp)) {
    if (!expectedCnameTarget || !resolvedCnames.some((c) => c.toLowerCase() === expectedCnameTarget.toLowerCase())) {
      return {
        verified: false,
        resolvedIps,
        resolvedCnames,
        detail: `DNS resolves to ${resolvedIps.join(', ') || resolvedCnames.join(', ')}, expected ${expectedServerIp}.`,
      };
    }
  }

  return {
    verified: true,
    resolvedIps,
    resolvedCnames,
    detail: `Verified DNS records: ${[...resolvedIps, ...resolvedCnames].join(', ')}`,
  };
}
