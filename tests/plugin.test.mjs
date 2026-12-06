import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { countRunning, emptyQuota, parseQuota, quotaSignals } from '../sidecars/gemini_chan/quota.mjs';
import { formatCountdown, formatPercent } from '../sidecars/gemini_chan/quota-format.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const read = file => JSON.parse(readFileSync(join(root, file), 'utf8'));

test('plugin metadata and sidecar entry point match the native schemas', () => {
  const plugin = read('plugin.json');
  assert.equal(plugin.$schema, 'https://antigravity.google/schemas/v1/plugin.json');
  assert.equal(plugin.name, 'gemini-chan');
  assert.equal(plugin.displayName, 'Gemini-chan');
  assert.equal(plugin.version, '1.0.0');
  assert.equal(plugin.logo, 'assets/logo.png');
  assert.deepEqual(plugin.author, { name: 'OrangeOrcaDraws', url: 'https://x.com/OrangeOrcaDraws' });
  assert.match(plugin.repository, /^https:\/\/github.com\//);
  assert.equal(plugin.suggestedPrompts.length, 3);
  assert.ok(plugin.suggestedPrompts.every(prompt => typeof prompt === 'string' && prompt.trim()));

  const sidecar = read('sidecars/gemini_chan/sidecar.json');
  assert.equal(sidecar.command, 'node');
  assert.deepEqual(sidecar.args, ['main.mjs']);
  assert.equal(sidecar.has_web_ui, true);
  assert.equal(sidecar.agent_permissions.allows_user_interactions, false);
  assert.deepEqual(sidecar.ui_config.views, [
    { path: '/', entrypoint: 'SIDECAR_UI_ENTRYPOINT_AUX_PANE', title: 'Gemini-chan' }
  ]);
});

test('all six lifecycle handlers use the documented flat and matcher formats', () => {
  const hooks = read('hooks.json')['gemini-chan'];
  assert.deepEqual(Object.keys(hooks).sort(),
    ['PostInvocation', 'PostToolUse', 'PreInvocation', 'PreToolUse', 'SessionStart', 'Stop']);
  for (const [event, handlers] of Object.entries(hooks)) {
    assert.equal(handlers.length, 1);
    const toolHook = event.endsWith('ToolUse');
    if (toolHook) assert.equal(handlers[0].matcher, '*');
    const [handler] = toolHook ? handlers[0].hooks : handlers;
    assert.equal(handler.type, 'command');
    assert.equal(handler.command, 'node ./scripts/hook-bridge.mjs');
    assert.ok(Number.isInteger(handler.timeout));
  }
});

test('actions declare the ten built-in IDs, unique frames and short quotes', () => {
  const actions = read('sidecars/gemini_chan/actions.json');
  assert.deepEqual(actions.map(action => action.id), [
    'idle', 'thinking', 'coding', 'reading', 'running', 'done',
    'error', 'low_quota', 'petting', 'reset_hype'
  ]);
  for (const [index, action] of actions.entries()) {
    assert.equal(action.group, index < 6 ? 'work' : 'reaction');
    assert.ok(action.label && action.icon);
    assert.equal(action.frameMs, 450);
    assert.deepEqual(action.frames, [action.id + '_01.png', action.id + '_02.png']);
    assert.ok(action.quotes.length >= 3 && action.quotes.length <= 5);
    assert.ok(action.quotes.every(quote => typeof quote === 'string' && quote.length <= 80));
  }
});

function bridge(t) {
  const runtime = mkdtempSync(join(tmpdir(), 'gemini-chan-hook-'));
  t.after(() => rmSync(runtime, { recursive: true, force: true }));
  const path = join(runtime, 'state.json');

  return (event, fields = {}, invalidInput) => {
    const result = spawnSync(process.execPath, [join(root, 'scripts/hook-bridge.mjs')], {
      input: invalidInput ?? JSON.stringify({ conversationId: 'test-session', hookEventName: event, ...fields }),
      env: { ...process.env, GEMINI_CHAN_DATA_DIR: runtime },
      encoding: 'utf8',
      timeout: 2000
    });
    assert.ifError(result.error);
    assert.equal(result.status, 0);
    assert.equal(result.stdout, '');
    assert.equal(result.stderr, '');
    return JSON.parse(readFileSync(path, 'utf8'));
  };
}

test('hook lifecycle preserves work through the invocation and ends with six seconds of Done', t => {
  const hook = bridge(t);
  const welcome = hook('SessionStart');
  assert.equal(welcome.state, 'idle');
  assert.equal(welcome.welcome, true);
  assert.equal(hook('PreInvocation').state, 'thinking');
  const call = { toolCall: { id: 'edit', name: 'edit_file', args: { text: 'private-file-content' } } };
  const editing = hook('PreToolUse', call);
  assert.equal(editing.state, 'coding');
  assert.equal(editing.tool, 'edit_file');
  assert.doesNotMatch(JSON.stringify(editing), /private-file-content/);
  assert.equal(hook('PostToolUse', call).state, 'coding');
  assert.equal(hook('PostInvocation').state, 'coding');
  const done = hook('Stop', { terminationReason: 'NO_TOOL_CALL' });
  assert.equal(done.state, 'done');
  assert.equal(done.until - done.updatedAt, 6000);
  assert.deepEqual(hook('UnknownEvent'), done);
  assert.deepEqual(hook('PreToolUse', {}, '{invalid'), done);
});

test('tool groups include edits, reads, searches, shell, browser and subagents', t => {
  const hook = bridge(t);
  const examples = {
    coding: ['write_file', 'edit_file', 'apply_edits', 'fast_apply_edits', 'CORTEX_STEP_TYPE_APPLY_PATCH'],
    reading: ['read_file', 'view_file', 'search_web', 'batch_search', 'quick_outline', 'read_slices', 'list_dir', 'grep_search'],
    running: ['run_command', 'run_checks', 'invoke_subagent', 'browser_open'],
    thinking: ['set_task_status']
  };
  for (const [state, tools] of Object.entries(examples)) {
    for (const name of tools) assert.equal(hook('PreToolUse', { toolCall: { name } }).state, state, name);
  }
});

test('failed tools and canceled turns publish a bounded error reaction', t => {
  const hook = bridge(t);
  const toolCall = { name: 'run_command' };
  const failed = hook('PostToolUse', { toolCall, error: 'exit status 1 with private data' });
  assert.equal(failed.state, 'error');
  assert.equal(failed.resumeState, 'running');
  assert.equal(failed.errorTool, 'run_command');
  assert.equal(failed.errorUntil - failed.updatedAt, 3200);
  assert.doesNotMatch(JSON.stringify(failed), /private data/);
  assert.equal(hook('PreInvocation').errorUntil, failed.errorUntil);
  assert.equal(hook('PostToolUse', { toolCall, exitCode: 2 }).state, 'error');
  assert.equal(hook('PostToolUse', { toolCall, exitCode: 0 }).state, 'running');
  for (const terminationReason of ['USER_CANCELED', 'ERROR', 'MAX_INVOCATIONS']) {
    const stopped = hook('Stop', { terminationReason });
    assert.equal(stopped.state, 'error');
    assert.equal(stopped.resumeState, 'idle');
  }
});

const early = '2026-12-06T14:21:30.000Z';
const late = '2026-12-06T18:21:30.000Z';
const quotaRow = (label, remainingFraction, resetTime = early) => ({ label, quotaInfo: { remainingFraction, resetTime } });
const payload = (...clientModelConfigs) => ({
  userStatus: {
    planStatus: { planInfo: { planName: 'Ultra' } },
    cascadeModelConfigData: { clientModelConfigs }
  }
});

test('quota folds repeated models into families and keeps the limiting model reset time', () => {
  const quota = parseQuota(payload(
    quotaRow('Gemini Pro', 0.81), quotaRow('Gemini Flash', 0.24, late), quotaRow('Gemini Low', 0.5),
    quotaRow('Claude Opus', 0.98, late), quotaRow('Claude Sonnet', 0.98),
    quotaRow('GPT OSS', 0.65), quotaRow('Other model A', 0.9), quotaRow('Other model B', 0.6)
  ));
  assert.equal(quota.available, true);
  assert.equal(quota.plan, 'Ultra');
  assert.deepEqual(quota.pools, [
    { name: 'Gemini', fraction: 0.24, resetTime: late },
    { name: 'Claude', fraction: 0.98, resetTime: early },
    { name: 'OpenAI', fraction: 0.65, resetTime: early },
    { name: 'Other', fraction: 0.6, resetTime: early }
  ]);
});

test('quota handles zero, unavailable data and malformed fields', () => {
  assert.deepEqual(parseQuota(null), emptyQuota);
  assert.equal(parseQuota(payload(null, quotaRow('Gemini', 1.2), { label: 'Claude' })).available, false);
  const quota = parseQuota(payload(quotaRow('Gemini', undefined), quotaRow('Claude', 0, 'invalid')));
  assert.deepEqual(quota.pools, [
    { name: 'Gemini', fraction: 0, resetTime: early },
    { name: 'Claude', fraction: 0, resetTime: null }
  ]);
});

test('quota alarms fire below 25% and only matching pools can trigger a refill', () => {
  const below = parseQuota(payload(quotaRow('Gemini', 0.249)));
  const edge = parseQuota(payload(quotaRow('Gemini', 0.25)));
  const almostReset = parseQuota(payload(quotaRow('Gemini', 0.899)));
  const reset = parseQuota(payload(quotaRow('Gemini', 0.9)));
  const otherPool = parseQuota(payload(quotaRow('Claude', 1)));
  assert.deepEqual(quotaSignals(emptyQuota, below), { low: true, reset: false });
  assert.deepEqual(quotaSignals(below, almostReset), { low: false, reset: false });
  assert.deepEqual(quotaSignals(below, reset), { low: false, reset: true });
  for (const [previous, current] of [[edge, reset], [below, otherPool], [reset, reset]]) {
    assert.deepEqual(quotaSignals(previous, current), { low: false, reset: false });
  }
});

test('countdown and percentage render readable thresholds', () => {
  const now = Date.parse('2026-12-06T10:00:00.000Z');
  assert.equal(formatCountdown(early, now), 'Resets in 4h 21m');
  assert.equal(formatCountdown('2026-12-06T10:00:01.000Z', now), 'Resets in <1m');
  assert.equal(formatCountdown('2026-12-06T10:00:00.000Z', now), 'Reset due');
  assert.equal(formatCountdown(null, now), 'Reset time unavailable');
  assert.equal(formatPercent(0.988), '98.8%');
  assert.equal(formatPercent(1), '100%');
});

test('only running conversations count toward the active fallback', () => {
  assert.equal(countRunning({ conversations: [
    { runState: 'RUN_STATE_RUNNING' }, { runState: 'RUN_STATE_IDLE' },
    null, { runState: 'RUN_STATE_RUNNING' }
  ] }), 2);
  assert.equal(countRunning({ conversations: [] }), 0);
  assert.equal(countRunning(null), null);
});
