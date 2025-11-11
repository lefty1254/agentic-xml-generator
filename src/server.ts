import http from 'node:http';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import express from 'express';
import dotenv from 'dotenv';
import { createAgenticService } from './server/agenticApp.js';
import { createAgentWorkflow } from './graph/graph.js';
import {
  createLocalOllamaInvoker,
  createPrimaryAgentInvoker,
} from './services/agentInvokers.js';

dotenv.config();

export async function createAgenticHttpServer() {
  const app = express();
  const server = http.createServer(app);

  const primaryEndpoint = process.env.PRIMARY_AGENT_URL;
  const executors: Parameters<typeof createAgenticService>[0]['executors'] = {
    defaultTarget: primaryEndpoint ? 'primary' : 'local',
  };

  if (primaryEndpoint) {
    const config: Parameters<typeof createPrimaryAgentInvoker>[0] = {
      endpoint: primaryEndpoint,
    };
    if (process.env.PRIMARY_AGENT_API_KEY) {
      config.apiKey = process.env.PRIMARY_AGENT_API_KEY;
    }
    executors.primary = createAgentWorkflow({
      invoker: createPrimaryAgentInvoker(config),
    });
  }

  executors.local = createAgentWorkflow({
    invoker: createLocalOllamaInvoker(),
  });

  const service = createAgenticService({
    executors,
  });

  app.use('/api', service.router);
  service.attachWebSocketServer(server);

  return { app, server };
}

async function start() {
  const { server } = await createAgenticHttpServer();
  const port = Number(process.env.PORT ?? 4000);
  server.listen(port, () => {
    // eslint-disable-next-line no-console
    console.log(`Agentic XML service listening on http://localhost:${port}`);
  });
}

const modulePath = fileURLToPath(import.meta.url);
if (process.argv[1] === modulePath || process.argv[1] === path.resolve(modulePath)) {
  void start();
}
