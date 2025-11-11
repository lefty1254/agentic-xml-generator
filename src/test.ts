import 'dotenv/config';
import readline from 'node:readline/promises';
import { stdin as input, stdout as output } from 'node:process';
import { createAgentWorkflow } from './graph/graph.js';
import { createLocalOllamaInvoker } from './services/agentInvokers.js';
import { warmGlobalContext } from './context/contextLoader.js';

async function main() {
  await warmGlobalContext().catch(() => undefined);
  const workflow = createAgentWorkflow({
    invoker: createLocalOllamaInvoker(),
  });

  const rl = readline.createInterface({ input, output });
  const prompt =
    process.argv.slice(2).join(' ') ||
    (await rl.question('Enter XML generation request: '));
  rl.close();

  const result = await workflow.invoke({
    messages: [{ role: 'user', content: prompt }],
  });

  // eslint-disable-next-line no-console
  console.log('\n----- Agent Result -----\n');
  // eslint-disable-next-line no-console
  console.log(result.output);
  if (result.validation) {
    // eslint-disable-next-line no-console
    console.log('\nValidation:', result.validation);
  }
}

void main();
