import { shape, str } from '../../../agent/core/schema';
import type { PeerPolicy } from '../../../agent/mcp/peer';
import { bedrockDomain } from './domain';

export const bedrockPeer: PeerPolicy = Object.freeze({
  domain: bedrockDomain,
  allow: Object.freeze(['item_read', 'resource_list']),
  pins: Object.freeze([Object.freeze({
    name: 'external_item',
    remote: 'item_read',
    description: 'Read one item from the explicitly connected MCP peer.',
    input: shape({ resource: str(220, 'Exact authorized BP/items/ item path from the resource index.') }),
  })]),
});
