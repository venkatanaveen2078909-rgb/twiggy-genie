import 'dotenv/config';
import { loadConfig } from '@twiggy/config';
import { prisma } from '@twiggy/database';
import { createApp } from './app.js';
import { logJson } from './observability/logger.js';
import { OrderSimulatorWorker } from './workers/order-simulator.js';

const config = loadConfig();
const { app, mcpRouter } = createApp();
const worker = new OrderSimulatorWorker();
const port = Number(process.env.PORT) || config.API_PORT;

const server = app.listen(port, '0.0.0.0', () => {
  logJson('info', 'Twiggy Genie API & MCP server listening', {
    port,
    mcpPath: '/mcp',
    openHoursMode: config.openHoursMode,
  });
  worker.start();
});

async function shutdown(signal: string): Promise<void> {
  logJson('info', 'Graceful shutdown initiated', { signal });
  worker.stop();
  await mcpRouter.closeAll();
  server.close(async () => {
    await prisma.$disconnect();
    process.exit(0);
  });
}

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));
