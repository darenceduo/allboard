// Chats brought in from an account export, such as ChatGPT's. A snapshot: it does not update by itself.
import { loadImported } from '../store.mjs';

export default {
  name: 'Imported chats', prefix: 'import:',
  chats: async () => loadImported().map((c) => ({ ...c, imported: true, project: { key: 'one-off', name: 'One-off chats' }, status: 'recent', label: 'Imported', can: { url: c.url } })),
  read: async (id) => {
    const chat = loadImported().find((c) => c.id === id);
    if (!chat) throw new Error('That chat is no longer listed.');
    return { messages: chat.messages };
  },
  logs: () => [],
};
