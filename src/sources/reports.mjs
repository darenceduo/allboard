// Any AI tool that reports to the board itself, through the MCP server or "allboard report".
import { reportChat } from '../logic.mjs';
import { findReport, loadReports, readReports, waitingNotes } from '../store.mjs';

const plainId = (id) => id.slice('report:'.length);
export default {
  name: 'Reports', prefix: 'report:',
  chats: async (now) => loadReports().map((r) => reportChat(r, now)),
  problems: () => readReports().problems,
  read: async (id) => {
    const report = findReport(plainId(id));
    if (!report) throw new Error('That report is gone.');
    return { messages: [...report.log, ...waitingNotes(report.id).map((n) => ({ who: 'You', text: n.text, waiting: true }))].map(({ who, text, waiting }) => ({ who, text, waiting })) };
  },
  logs: () => [],
};
