import { createContextEngine } from '../../scripts/context-engine.mjs';
import { readActiveConversation, readConversationAppData } from '../../scripts/runtime-paths.mjs';

export { parseContext } from '../../scripts/context-engine.mjs';

export function createContextSource({
  activeConversationFile, clock = Date.now, pollMs = 1500, ...options
} = {}) {
  const engine = createContextEngine({ ...options, clock, pollMs });
  function select(conversationId, hook, appDataDir) {
    const id = conversationId === undefined
      ? readActiveConversation(activeConversationFile, hook, clock())
      : conversationId;
    const activity = hook?.eventId ?? hook?.updatedAt;
    return engine.select(id, appDataDir ?? readConversationAppData(activeConversationFile), activity);
  }
  return { select, read: engine.read };
}

export function createContextReader(options) {
  const source = createContextSource(options);
  return (conversationId, hook, appDataDir) =>
    source.read(source.select(conversationId, hook, appDataDir), hook?.eventId ?? hook?.updatedAt);
}
