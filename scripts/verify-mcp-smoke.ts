import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const baseUrl = process.env.API_BASE_URL || 'http://localhost:4000';
const mcpUrl = process.env.MCP_SERVER_URL || `${baseUrl}/mcp`;

const EXPECTED_TOOLS = [
  'search_restaurants',
  'get_menu',
  'add_to_cart',
  'view_cart',
  'preview_order',
  'place_order',
  'track_order',
  'cancel_order',
].sort();

async function main() {
  console.log(`1. Minting eval token via POST ${baseUrl}/api/eval/token...`);
  const tokRes = await fetch(`${baseUrl}/api/eval/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      diet: 'veg',
      allergens: ['peanuts'],
      city: 'Bengaluru',
      budget: 500,
    }),
  });
  if (!tokRes.ok) {
    throw new Error(`Eval token request failed: ${tokRes.status} ${await tokRes.text()}`);
  }
  const { token } = (await tokRes.json()) as { token: string };
  console.log('   OK: JWT issued');

  console.log(`2. Connecting to MCP Streamable HTTP at ${mcpUrl}...`);
  const client = new Client({ name: 'twiggy-smoke-check', version: '1.0.0' }, { capabilities: {} });
  const transport = new StreamableHTTPClientTransport(new URL(mcpUrl), {
    requestInit: { headers: { Authorization: `Bearer ${token}` } },
  });
  await client.connect(transport);

  try {
    const { tools } = await client.listTools();
    const names = tools.map((t) => t.name).sort();
    console.log('   Discovered tools:', names.join(', '));
    if (JSON.stringify(names) !== JSON.stringify(EXPECTED_TOOLS)) {
      throw new Error(`Tool mismatch! Expected ${EXPECTED_TOOLS.join(', ')}, got ${names.join(', ')}`);
    }

    const menuRes = await client.callTool({ name: 'get_menu', arguments: { restaurant_id: 'R001' } });
    if (menuRes.isError) throw new Error('get_menu R001 failed');
    console.log('   OK: get_menu(R001)');

    const addRes = await client.callTool({
      name: 'add_to_cart',
      arguments: { action: 'add', dish_id: 'D0001', quantity: 1 },
    });
    if (addRes.isError) throw new Error('add_to_cart D0001 failed');
    console.log('   OK: add_to_cart(D0001)');

    const cartRes = await client.callTool({ name: 'view_cart', arguments: {} });
    if (cartRes.isError) throw new Error('view_cart failed');
    console.log('   OK: view_cart()');

    const prevRes = await client.callTool({ name: 'preview_order', arguments: {} });
    if (prevRes.isError) throw new Error('preview_order failed');
    const confirmationId = (prevRes.structuredContent as { confirmation_id: string }).confirmation_id;
    console.log(`   OK: preview_order() -> ${confirmationId}`);

    const placeRes = await client.callTool({
      name: 'place_order',
      arguments: { confirmation_id: confirmationId },
    });
    if (placeRes.isError) throw new Error('place_order failed');
    const orderId = (placeRes.structuredContent as { order_id: string }).order_id;
    console.log(`   OK: place_order() -> ${orderId}`);

    const trackRes = await client.callTool({
      name: 'track_order',
      arguments: { order_id: orderId },
    });
    if (trackRes.isError) throw new Error('track_order failed');
    console.log('   OK: track_order()');

    const cancelRes = await client.callTool({
      name: 'cancel_order',
      arguments: { order_id: orderId, reason: 'Smoke check cleanup' },
    });
    if (cancelRes.isError) throw new Error('cancel_order failed');
    console.log('   OK: cancel_order()');

    console.log('ALL 8 MCP TOOLS VERIFIED SUCCESSFULLY.');
  } finally {
    await transport.close();
    await client.close();
  }
}

main().catch((err) => {
  console.error('Smoke test failed:', err);
  process.exit(1);
});
