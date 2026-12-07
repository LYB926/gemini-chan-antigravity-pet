import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { isConversationId, updateHookState } from './runtime-paths.mjs';
import { isWorkPhase } from './pose-scheduler.mjs';

const errorMs = 3200;
const doneMs = 6000;

function toolState(tool) {
  if (/write|edit|patch|^(?:replace_file_content|multi_replace_file_content|create_file|delete_files?)$/.test(tool)) return 'coding';
  if (/^(?:exec|run_|command_|shell|terminal|send_command_input$)/.test(tool)) return 'wrench';
  if (/^(?:view_file$|read_|list_|view_code_item$|lookup_skills$|get_skill_resources$|quick_outline$|open_(?:url|page))|browse|webfetch/.test(tool)) return 'reading';
  if (/search|grep|find|glob|query|^call_mcp_tool$/.test(tool)) return 'searching';
  return 'thinking';
}

function failed(payload) {
  const exitCode = payload.exitCode ?? payload.exitStatus ?? payload.toolResult?.exitCode;
  return Boolean(payload.error || payload.toolResult?.error ||
    payload.canceled === true || payload.cancelled === true ||
    (exitCode != null && exitCode !== '' && Number.isFinite(Number(exitCode)) && Number(exitCode) !== 0));
}

const contextEvents = new Set(['SessionStart', 'PreInvocation', 'PreToolUse', 'PostToolUse', 'PostInvocation', 'Stop']);

function nextState(payload, previous, now) {
  const event = payload.hookEventName;
  const id = payload.conversationId ?? payload.conversation_id;
  const conversationId = isConversationId(id) ? id : null;
  const eventId = randomUUID();
  const contextActivity = conversationId && contextEvents.has(event)
    ? { conversationId, updatedAt: now, eventId } : previous?.contextActivity;
  const old = previous?.conversationId === conversationId ? previous : null;
  const rawTool = payload.toolCall?.name;
  const tool = typeof rawTool === 'string' && /^[\w.:/-]{1,160}$/.test(rawTool)
    ? rawTool.toLowerCase().replace(/^(?:client:|mcp:[^:]+:|default_api:|cortex_step_type_)+/, '') : null;
  const relevantTool = tool || (event === 'PreToolUse' ? null : old?.tool) || null;
  const previousWork = old?.resumeState || old?.state;
  const work = relevantTool ? toolState(relevantTool)
    : event !== 'PreToolUse' && isWorkPhase(previousWork) ? previousWork : 'thinking';
  const stopReason = String(payload.terminationReason || '').toUpperCase()
    .replace(/^EXECUTOR_TERMINATION_REASON_/, '');
  const state = {
    conversationId, contextActivity, event, state: 'idle', tool: null, updatedAt: now, eventId,
    turnId: old?.turnId ?? null,
    turnStartedAt: old?.turnStartedAt ?? null,
    turnToolCount: old?.turnToolCount ?? 0,
    turnHadError: old?.turnId ? old.turnHadError === true : false,
    bubbleEvents: (old?.bubbleEvents ?? []).filter(item => item.until > now).slice(-7),
    until: null, errorUntil: old?.errorUntil > now ? old.errorUntil : null,
    errorTool: old?.errorUntil > now ? old.errorTool : null, welcome: false
  };

  const turnId = state.turnId ?? state.eventId;
  const record = (id, start = false) => {
    const eventId = start ? state.eventId + ':start' : state.eventId;
    state.bubbleEvents.push({ id, eventId, until: now + doneMs, ...(start && { turnId }) });
  };
  const start = id => {
    if (!old?.turnId) {
      record(id, true);
      state.turnStartedAt = now;
      state.turnToolCount = 0;
      state.errorUntil = state.errorTool = null;
    }
  };
  const recoveringWork = state.turnHadError ? 'sweat' : work;

  switch (event) {
    case 'SessionStart':
      return { ...state, turnId: null, turnStartedAt: null, turnToolCount: 0, turnHadError: false, bubbleEvents: [], welcome: true, state: 'wave', until: now + doneMs, errorUntil: null, errorTool: null };
    case 'PreInvocation':
      start('thinking');
      return { ...state, turnId, state: state.turnHadError ? 'sweat' : 'thinking' };
    case 'PreToolUse':
      start(work);
      return { ...state, turnId, state: recoveringWork, tool, turnToolCount: state.turnToolCount + 1 };
    case 'PostToolUse':
    case 'PostInvocation': {
      start(work);
      const error = failed(payload);
      if (error) record('error');
      return {
        ...state, turnId, state: recoveringWork, tool: relevantTool,
        ...(error && {
          state: 'error', turnHadError: true, resumeState: recoveringWork, errorUntil: now + errorMs, errorTool: relevantTool
        })
      };
    }
    case 'Stop': {
      if (old?.event === 'Stop' && now - old.updatedAt < doneMs) return null;
      if (failed(payload) || /ERROR|CANCEL|FAIL|^MAX_|TERMINAL_CUSTOM_HOOK/.test(stopReason)) {
        record('error');
        return { ...state, turnId: null, state: 'error', resumeState: 'idle', errorUntil: now + errorMs, errorTool: relevantTool };
      }
      const reward = old?.turnId && state.turnToolCount >= 4 ? 'spin'
        : old?.turnId && state.turnStartedAt !== null && now - state.turnStartedAt >= 20_000 ? 'proud' : 'done';
      record(reward);
      return { ...state, turnId: null, completedTurnId: state.errorUntil ? undefined : old?.turnId,
        state: reward, until: now + doneMs };
    }
    default:
      return null;
  }
}

// Observer only. Stdin is consumed but prompt text, tool args and results
// are never persisted, and every execution exits without stdout.
try {
  const payload = JSON.parse(readFileSync(0, 'utf8'));
  if (contextEvents.has(payload.hookEventName)) {
    const now = Date.now();
    updateHookState(payload.conversationId ?? payload.conversation_id, previous => nextState(payload, previous, now), now);
  }
} catch {
  // Hooks remain silent even when input is invalid or storage is unavailable.
}
