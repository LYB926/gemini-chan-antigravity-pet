import { readFileSync } from 'node:fs';
import { hookStatePath, readJson, writeJson } from './runtime-paths.mjs';

const active = new Set(['thinking', 'coding', 'reading', 'running']);
const errorMs = 3200;
const doneMs = 6000;

function toolState(tool) {
  if (/^(?:(?:write|edit|replace|create|delete)_files?$|(?:fast_)?apply_(?:edits?|patch)$|multi_edit$)/.test(tool)) return 'coding';
  if (/^(?:read_|view_|search_|find_|list_|grep|batch_search|quick_outline)/.test(tool)) return 'reading';
  if (/^(?:run_|exec_|command_|invoke_subagent|browser|spawn_agent|generate_image)/.test(tool)) return 'running';
  return 'thinking';
}

function failed(payload) {
  const exitCode = payload.exitCode ?? payload.exitStatus ?? payload.toolResult?.exitCode;
  return Boolean(payload.error || payload.toolResult?.error ||
    payload.canceled === true || payload.cancelled === true ||
    (exitCode != null && exitCode !== '' && Number.isFinite(Number(exitCode)) && Number(exitCode) !== 0));
}

function nextState(payload, previous, now) {
  const event = payload.hookEventName;
  const conversationId = typeof payload.conversationId === 'string'
    ? payload.conversationId.slice(0, 128) : null;
  const old = previous?.conversationId === conversationId ? previous : null;
  const rawTool = payload.toolCall?.name;
  const tool = typeof rawTool === 'string' && /^[\w.-]{1,120}$/.test(rawTool)
    ? rawTool.toLowerCase().replace(/^cortex_step_type_/, '') : null;
  const relevantTool = tool || old?.tool || null;
  const previousWork = old?.resumeState || old?.state;
  const work = tool ? toolState(tool) : active.has(previousWork) ? previousWork : toolState(relevantTool || '');
  const stopReason = String(payload.terminationReason || '').toUpperCase()
    .replace(/^EXECUTOR_TERMINATION_REASON_/, '');
  const state = {
    conversationId, event, state: 'idle', tool: null, updatedAt: now,
    until: null, errorUntil: old?.errorUntil > now ? old.errorUntil : null,
    errorTool: old?.errorUntil > now ? old.errorTool : null, welcome: false
  };

  switch (event) {
    case 'SessionStart':
      return { ...state, welcome: true, errorUntil: null, errorTool: null };
    case 'PreInvocation':
      return { ...state, state: 'thinking' };
    case 'PreToolUse':
      return { ...state, state: toolState(tool || ''), tool };
    case 'PostToolUse':
    case 'PostInvocation':
      return {
        ...state, state: work, tool: relevantTool,
        ...(failed(payload) && {
          state: 'error', resumeState: work, errorUntil: now + errorMs, errorTool: relevantTool
        })
      };
    case 'Stop':
      if (failed(payload) || /ERROR|CANCEL|FAIL|^MAX_|TERMINAL_CUSTOM_HOOK/.test(stopReason)) {
        return { ...state, state: 'error', resumeState: 'idle', errorUntil: now + errorMs, errorTool: relevantTool };
      }
      return { ...state, state: 'done', until: now + doneMs };
    default:
      return null;
  }
}

// Observer only. Stdin is consumed but prompt text, tool args and results
// are never persisted, and every execution exits without stdout.
try {
  const payload = JSON.parse(readFileSync(0, 'utf8'));
  const next = nextState(payload, readJson(hookStatePath), Date.now());
  if (next) writeJson(hookStatePath, next);
} catch {
  // Hooks remain silent even when input is invalid or storage is unavailable.
}
