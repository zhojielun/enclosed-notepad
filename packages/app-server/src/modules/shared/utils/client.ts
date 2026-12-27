import type { Context } from '../../app/server.types';
import { get } from 'lodash-es';
import { getIpBucket, isPrivateIp, normalizeIp } from '../../ip-access/ip.models';

export { getClientId, getClientIp };

function getClientIp({ context }: { context: Context }): string | undefined {
  const socketIp = normalizeIp({ text: get(context.env, 'incoming.socket.remoteAddress', '') as string }) ?? undefined;

  // The header can be forged by clients reaching the server directly: only believe a proxy of the local network
  if (!socketIp || !isPrivateIp({ ip: socketIp })) {
    return socketIp;
  }

  // Each proxy appends to X-Forwarded-For, the last value is the only one not controlled by the client
  const headerIp = context.req.header('X-Forwarded-For')?.split(',').pop();

  return (headerIp && normalizeIp({ text: headerIp })) || socketIp;
}

// To limit the attempts of a client
function getClientId({ context }: { context: Context }): string {
  const ip = getClientIp({ context });

  return ip ? getIpBucket({ ip, ipv4PrefixLength: 32, ipv6PrefixLength: 64 }) : 'unknown';
}
